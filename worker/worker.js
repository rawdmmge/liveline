// LiveLine worker: pulls BALLDONTLIE scores + odds into Supabase, decides pending bets, settles finished games.
// Env: BDL_API_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
// Optional: SPORTS=nba,nfl,nhl  RPM=550  LIVE_POLL_MS=3000  BET_DELAY_MS=5000  SUSPEND_MS=15000
import { createClient } from '@supabase/supabase-js';

const env = (k, d) => process.env[k] ?? d;
const BDL_KEY = env('BDL_API_KEY');
const sb = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
const SPORTS = env('SPORTS', 'nba,nfl,nhl').split(',').map(s => s.trim()).filter(Boolean);
const RPM = Number(env('RPM', 550));
const LIVE_POLL_MS = Number(env('LIVE_POLL_MS', 3000));
const BET_DELAY_MS = Number(env('BET_DELAY_MS', 5000));
const SUSPEND_MS = Number(env('SUSPEND_MS', 15000));
if (!BDL_KEY || !env('SUPABASE_URL') || !env('SUPABASE_SERVICE_ROLE_KEY')) { console.error('Missing env vars'); process.exit(1); }

// ---- Per-sport field mapping (BALLDONTLIE shapes differ by league) ----
const team = t => ({ name: t?.full_name || t?.name || t?.display_name || '', abbr: t?.abbreviation || t?.tricode || '' });
const SPORT = {
  nba: { games: '/v1/games', odds: '/v2/odds', map: g => ({ start: g.datetime || g.date, home: team(g.home_team), away: team(g.visitor_team), hs: g.home_team_score, as: g.visitor_team_score, period: g.period, clock: g.time || null }) },
  nfl: { games: '/nfl/v1/games', odds: '/nfl/v1/odds', map: g => ({ start: g.date, home: team(g.home_team), away: team(g.visitor_team), hs: g.home_team_score, as: g.visitor_team_score, period: null, clock: null }) },
  nhl: { games: '/nhl/v1/games', odds: '/nhl/v1/odds', map: g => ({ start: g.start_time_utc || g.game_date, home: team(g.home_team), away: team(g.away_team), hs: g.home_score, as: g.away_score, period: g.period, clock: g.in_intermission ? 'INT' : g.time_remaining }) },
};

// ---- Rate-limited BALLDONTLIE client ----
let lastCall = 0; const gap = 60000 / RPM;
async function bdl(path, params) {
  const wait = lastCall + gap - Date.now(); if (wait > 0) await sleep(wait);
  lastCall = Date.now();
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) (Array.isArray(v) ? v : [v]).forEach(x => qs.append(Array.isArray(v) ? `${k}[]` : k, x));
  const r = await fetch(`https://api.balldontlie.io${path}?${qs}`, { headers: { Authorization: BDL_KEY } });
  if (r.status === 429) { console.warn('rate limited, backing off'); await sleep(10000); return null; }
  if (!r.ok) { console.warn(path, r.status); return null; }
  return r.json();
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ymd = d => d.toISOString().slice(0, 10);

// ---- Games ----
const known = new Map(); // id -> {status, hs, as}
async function syncGames(sport, dates) {
  const cfg = SPORT[sport]; const j = await bdl(cfg.games, { dates, per_page: 100 }); if (!j) return [];
  const rows = j.data.map(g => {
    const m = cfg.map(g), id = `${sport}:${g.id}`, prev = known.get(id);
    const row = { id, sport, bdl_id: g.id, start_time: m.start, status: g.status_state, status_text: g.status, period: m.period, clock: m.clock,
      home_name: m.home.name, home_abbr: m.home.abbr, home_score: m.hs, away_name: m.away.name, away_abbr: m.away.abbr, away_score: m.as, updated_at: new Date().toISOString() };
    if (prev && g.status_state === 'in_progress' && (prev.hs !== m.hs || prev.as !== m.as)) row.suspended_until = new Date(Date.now() + SUSPEND_MS).toISOString();
    known.set(id, { status: g.status_state, hs: m.hs, as: m.as });
    return row;
  });
  if (rows.length) { const { error } = await sb.from('games').upsert(rows); if (error) console.error('games', error.message); }
  return rows;
}

// ---- Odds ----
const lastPrice = new Map();
async function syncOdds(sport, gameIds) {
  if (!gameIds.length) return;
  for (let i = 0; i < gameIds.length; i += 50) {
    const j = await bdl(SPORT[sport].odds, { game_ids: gameIds.slice(i, i + 50), per_page: 100 }); if (!j) continue;
    const rows = [], hist = [], now = new Date().toISOString();
    for (const o of j.data) {
      const gid = `${sport}:${o.game_id}`, base = { game_id: gid, vendor: o.vendor, api_updated_at: o.updated_at, seen_at: now };
      const add = (market, side, line, price) => { if (price == null) return;
        const r = { ...base, market, side, line, price }; rows.push(r);
        const k = `${gid}|${o.vendor}|${market}|${side}`, v = `${line}|${price}`;
        if (lastPrice.get(k) !== v) { lastPrice.set(k, v); hist.push({ game_id: gid, vendor: o.vendor, market, side, line, price, seen_at: now }); } };
      add('ml', 'home', null, o.moneyline_home_odds); add('ml', 'away', null, o.moneyline_away_odds);
      add('spread', 'home', o.spread_home_value, o.spread_home_odds); add('spread', 'away', o.spread_away_value, o.spread_away_odds);
      add('total', 'over', o.total_value, o.total_over_odds); add('total', 'under', o.total_value, o.total_under_odds);
    }
    if (rows.length) { const { error } = await sb.from('odds').upsert(rows); if (error) console.error('odds', error.message); }
    if (hist.length) await sb.from('odds_history').insert(hist);
  }
}

// ---- Pending bets: live delay + fresh price check ----
const dec = p => p > 0 ? 1 + p / 100 : 1 + 100 / -p;
async function decideBets() {
  const cutoff = new Date(Date.now() - BET_DELAY_MS).toISOString();
  const { data: bets } = await sb.from('bets').select('id, accept_moves, placed_at, bet_legs(id, game_id, market, side, line, price_requested)').eq('status', 'pending').lte('placed_at', cutoff).limit(100);
  for (const b of bets || []) {
    let ok = true, reason = null; const prices = {};
    for (const l of b.bet_legs) {
      const { data: g } = await sb.from('games').select('status, suspended_until').eq('id', l.game_id).single();
      if (!g || ['final', 'canceled', 'postponed', 'abandoned'].includes(g.status)) { ok = false; reason = 'Game not open for betting'; break; }
      if (g.suspended_until && new Date(g.suspended_until) > new Date()) { ok = false; reason = 'Market suspended'; break; }
      const { data: cur } = await sb.from('board_odds').select('line, price').eq('game_id', l.game_id).eq('market', l.market).eq('side', l.side).maybeSingle();
      if (!cur) { ok = false; reason = 'Line no longer offered'; break; }
      if (l.line != null && Number(cur.line) !== Number(l.line)) { ok = false; reason = 'Line moved'; break; }
      const better = dec(cur.price) >= dec(l.price_requested), same = cur.price === l.price_requested;
      if (!(same || b.accept_moves === 'any' || (b.accept_moves === 'better' && better))) { ok = false; reason = `Odds moved to ${cur.price > 0 ? '+' : ''}${cur.price}`; break; }
      prices[l.id] = cur.price;
    }
    const { error } = await sb.rpc('decide_bet', { p_bet: b.id, p_accept: ok, p_reason: reason, p_prices: prices });
    if (error) console.error('decide_bet', error.message);
  }
}

// ---- Settlement of finished games ----
function grade(l, g) {
  const home = g.home_score, away = g.away_score;
  if (l.market === 'ml') return home === away ? 'push' : ((l.side === 'home') === (home > away) ? 'won' : 'lost');
  if (l.market === 'spread') { const m = (l.side === 'home' ? home - away : away - home) + Number(l.line); return m === 0 ? 'push' : m > 0 ? 'won' : 'lost'; }
  if (l.market === 'total') { const t = home + away - Number(l.line); return t === 0 ? 'push' : ((t > 0) === (l.side === 'over') ? 'won' : 'lost'); }
  return 'void';
}
async function settle() {
  const { data: legs } = await sb.from('bet_legs').select('id, bet_id, game_id, market, side, line, bets!inner(status), games!inner(status, home_score, away_score)').is('result', null).eq('bets.status', 'accepted').eq('games.status', 'final').limit(500);
  const byBet = {};
  for (const l of legs || []) (byBet[l.bet_id] ||= {})[l.id] = grade(l, l.games);
  for (const [bet, results] of Object.entries(byBet)) { const { error } = await sb.rpc('settle_bet', { p_bet: Number(bet), p_results: results }); if (error) console.error('settle_bet', error.message); }
}

// ---- Main loops ----
const live = new Map(); // sport -> [bdl ids in progress]
const upcoming = new Map();
async function scheduleLoop() {
  for (;;) {
    const today = new Date(), dates = [ymd(new Date(today - 864e5)), ymd(today), ymd(new Date(+today + 864e5))];
    for (const s of SPORTS) {
      const rows = await syncGames(s, dates);
      live.set(s, rows.filter(r => r.status === 'in_progress').map(r => r.bdl_id));
      upcoming.set(s, rows.filter(r => r.status === 'scheduled').map(r => r.bdl_id));
      await syncOdds(s, upcoming.get(s));
    }
    await sleep(60000);
  }
}
async function liveLoop() {
  for (;;) {
    const t = Date.now();
    for (const s of SPORTS) {
      const ids = live.get(s) || []; if (!ids.length) continue;
      const rows = await syncGames(s, [ymd(new Date(Date.now() - 864e5)), ymd(new Date())]);
      live.set(s, rows.filter(r => r.status === 'in_progress').map(r => r.bdl_id));
      await syncOdds(s, live.get(s));
    }
    await sleep(Math.max(250, LIVE_POLL_MS - (Date.now() - t)));
  }
}
async function betLoop() { for (;;) { try { await decideBets(); } catch (e) { console.error(e); } await sleep(1000); } }
async function settleLoop() { for (;;) { try { await settle(); } catch (e) { console.error(e); } await sleep(30000); } }

const guard = (name, fn) => (async () => { for (;;) { try { await fn(); } catch (e) { console.error(name, e); await sleep(5000); } } })();
console.log(`LiveLine worker: ${SPORTS.join(', ')} | ${RPM} req/min | live poll ${LIVE_POLL_MS}ms | bet delay ${BET_DELAY_MS}ms`);
guard('schedule', scheduleLoop); guard('live', liveLoop); guard('bets', betLoop); guard('settle', settleLoop);
