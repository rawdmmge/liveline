// App state + Supabase data layer (live via Realtime).
import { createClient } from '@supabase/supabase-js';
import { useEffect, useState } from 'preact/hooks';
import { dec, toAm, vendorRank, prob, isLocked } from './lib.js';

const cfg = (typeof window !== 'undefined' && window.LL_CONFIG) || {};
export const configured = !!(cfg.url && cfg.anonKey);
export const sb = configured ? createClient(cfg.url, cfg.anonKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } }) : null;

const listeners = new Set();
export const S = {
  ready: false, session: null, profile: null, authEvent: null,
  games: new Map(),          // id -> game row
  odds: new Map(),           // game|market|side|vendor -> row
  flashes: new Map(),        // game|market|side -> { dir, n }
  wp: new Map(),
  logos: new Map(),          // sport|abbr -> image url             // game id -> [home win %]
  bets: [], betsLoaded: false,
  slip: [], mode: 'parlay', stake: '25', acceptBetter: true,
  toast: null, n: 0, sheet: false,
};
let ver = 0;
export function emit() { ver++; listeners.forEach((f) => f(ver)); }
export function useStore() { const [, set] = useState(0); useEffect(() => { listeners.add(set); set(ver); return () => listeners.delete(set); }, []); return S; }

let toastTimer;
export function toast(text, bad = false, ms = 3800) { S.toast = { text, bad, id: Date.now() }; emit(); clearTimeout(toastTimer); toastTimer = setTimeout(() => { S.toast = null; emit(); }, ms); }

// ---------- board helpers ----------
export function board(gameId, market, side) {
  let best = null;
  for (const v of S.vendorsFor(gameId, market, side)) if (!best || vendorRank(v.vendor) < vendorRank(best.vendor)) best = v;
  return best;
}
const byGM = new Map(); // game|market|side -> Set(keys)
S.vendorsFor = (g, m, s) => { const set = byGM.get(`${g}|${m}|${s}`); return set ? [...set].map((k) => S.odds.get(k)).filter(Boolean) : []; };
function putOdds(row) {
  const gk = `${row.game_id}|${row.market}|${row.side}`, k = `${gk}|${row.vendor}`;
  const before = board(row.game_id, row.market, row.side);
  S.odds.set(k, row);
  if (!byGM.has(gk)) byGM.set(gk, new Set());
  byGM.get(gk).add(k);
  const after = board(row.game_id, row.market, row.side);
  if (before && after && (before.price !== after.price || Number(before.line) !== Number(after.line))) {
    S.n++; S.flashes.set(gk, { dir: dec(after.price) > dec(before.price) ? 'up' : 'dn', n: S.n });
  }
  if (row.market === 'ml') trackWp(row.game_id);
}
function trackWp(gid) {
  const h = board(gid, 'ml', 'home'), a = board(gid, 'ml', 'away'); if (!h || !a) return;
  const ph = prob(h.price), pa = prob(a.price), v = Math.round((100 * ph) / (ph + pa));
  const arr = S.wp.get(gid) || []; if (arr[arr.length - 1] !== v) arr.push(v); while (arr.length > 40) arr.shift(); S.wp.set(gid, arr);
}

// ---------- auth ----------
export async function init() {
  if (!sb) { S.ready = true; emit(); return; }
  const { data } = await sb.auth.getSession();
  S.authEvent = typeof location !== 'undefined' && /type=(invite|recovery)/.test(location.hash + location.search) ? 'set_password' : null;
  await onSession(data.session);
  sb.auth.onAuthStateChange((ev, session) => { if (ev === 'PASSWORD_RECOVERY') S.authEvent = 'set_password'; if (ev === 'SIGNED_OUT' || session?.user?.id !== S.session?.user?.id) onSession(session); else { S.session = session; emit(); } });
}
let channels = [], tickTimer;
async function onSession(session) {
  S.session = session; S.profile = null; S.bets = []; S.betsLoaded = false;
  channels.forEach((c) => sb.removeChannel(c)); channels = []; clearInterval(tickTimer);
  if (session) {
    await loadProfile();
    await Promise.all([loadBoard(), loadBets(), loadLogos()]);
    subscribe();
  }
  S.ready = true; emit();
}
export async function loadProfile() {
  const { data } = await sb.from('profiles').select('*').eq('id', S.session.user.id).maybeSingle();
  S.profile = data; emit();
}
export async function signIn(username, password) {
  const { toEmail } = await import('./lib.js');
  const { error } = await sb.auth.signInWithPassword({ email: toEmail(username), password });
  if (error) throw new Error(error.message === 'Invalid login credentials' ? 'Wrong username or password' : error.message);
}
export async function signOut() { await sb.auth.signOut(); }
export async function setPassword(pw) { const { error } = await sb.auth.updateUser({ password: pw }); if (error) throw error; S.authEvent = null; history.replaceState(null, '', location.pathname + '#/live'); emit(); }

// ---------- data ----------
async function pageAll(q) { const out = []; for (let from = 0; ; from += 1000) { const { data, error } = await q().range(from, from + 999); if (error) throw error; out.push(...data); if (data.length < 1000) break; } return out; }
export async function loadBoard() {
  const now = Date.now(), lo = new Date(now - 30 * 3600e3).toISOString(), hi = new Date(now + 48 * 3600e3).toISOString();
  const games = await pageAll(() => sb.from('games').select('*').gte('start_time', lo).lte('start_time', hi).order('start_time'));
  S.games = new Map(games.map((g) => [g.id, g]));
  const ids = games.map((g) => g.id);
  for (let i = 0; i < ids.length; i += 80) {
    const chunk = ids.slice(i, i + 80);
    const rows = await pageAll(() => sb.from('odds').select('game_id, vendor, market, side, line, price, api_updated_at, seen_at').in('game_id', chunk));
    rows.forEach(putOdds);
  }
  S.flashes.clear(); emit();
}
export async function loadLogos() {
  const { data } = await sb.from('team_logos').select('sport, abbr, url');
  S.logos = new Map((data || []).filter((r) => /^https:\/\//.test(r.url)).map((r) => [`${r.sport}|${r.abbr}`, r.url])); emit();
}
export async function ensureGames(ids) {
  const missing = [...new Set(ids)].filter((id) => id && !S.games.has(id)); if (!missing.length) return;
  const { data } = await sb.from('games').select('*').in('id', missing); (data || []).forEach((g) => S.games.set(g.id, g));
}
export async function loadBets() {
  const { data, error } = await sb.from('bets').select('*, bet_legs(*)').eq('user_id', S.session.user.id).order('placed_at', { ascending: false }).limit(200);
  if (error) return;
  await ensureGames(data.flatMap((b) => b.bet_legs.map((l) => l.game_id)));
  S.bets = data; S.betsLoaded = true; emit();
}
function subscribe() {
  const uid = S.session.user.id;
  const live = sb.channel('live-board')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'games' }, ({ new: g, old }) => {
      if (!g?.id) return; const prev = S.games.get(g.id);
      if (prev && (prev.home_score !== g.home_score || prev.away_score !== g.away_score)) g._pop = { h: prev.home_score !== g.home_score, a: prev.away_score !== g.away_score, n: ++S.n };
      S.games.set(g.id, g); emit();
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'odds' }, ({ new: r }) => { if (r?.game_id) { putOdds(r); emit(); } })
    .subscribe();
  const mine = sb.channel('mine')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'bets', filter: `user_id=eq.${uid}` }, ({ new: b, old }) => {
      const before = S.bets.find((x) => x.id === b?.id);
      if (before && before.status === 'pending' && b.status === 'accepted') toast(`Bet confirmed · to win $${Number(b.to_win).toFixed(2)}`);
      if (before && before.status === 'pending' && b.status === 'rejected') toast(`Bet not accepted: ${b.reject_reason || 'odds changed'}. Stake returned.`, true, 5200);
      if (before && before.status === 'accepted' && b.status === 'won') toast(`Winner! +$${Number(b.to_win).toFixed(2)}`);
      loadBets();
    })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'profiles', filter: `id=eq.${uid}` }, ({ new: p }) => { S.profile = { ...S.profile, ...p }; emit(); })
    .subscribe();
  channels = [live, mine];
  // keep "suspended" locks and flashes honest even without new events
  tickTimer = setInterval(() => emit(), 5000);
}

// ---------- slip ----------
export function legKey(gid, market, side) { return `${gid}|${market}|${side}`; }
export function toggleLeg(g, market, side) {
  const k = legKey(g.id, market, side), b = board(g.id, market, side); if (!b || isLocked(g)) return;
  if (S.slip.some((l) => l.key === k)) S.slip = S.slip.filter((l) => l.key !== k);
  else S.slip = [...S.slip.filter((l) => !(l.game_id === g.id && l.market === market)), { key: k, game_id: g.id, market, side, line: b.line, price: b.price }];
  emit();
}
export function slipView() {
  return S.slip.map((l) => {
    const b = board(l.game_id, l.market, l.side), g = S.games.get(l.game_id);
    const cur = b ? { price: b.price, line: b.line } : null;
    const lineMoved = cur && l.line != null && Number(cur.line) !== Number(l.line);
    const priceMoved = cur && cur.price !== l.price;
    const better = cur && !lineMoved && dec(cur.price) > dec(l.price);
    const moved = !cur || lineMoved || (priceMoved && !(better && S.acceptBetter));
    const use = cur && !moved ? cur : { price: l.price, line: l.line };
    return { ...l, g, cur, moved, gone: !cur, locked: isLocked(g), use };
  });
}
export function slipMath() {
  const legs = slipView(), stake = parseFloat(S.stake) || 0, parlay = S.mode === 'parlay' && legs.length > 1;
  const d = legs.reduce((a, l) => a * dec(l.use.price), 1);
  const win = parlay ? stake * (d - 1) : legs.reduce((a, l) => a + stake * (dec(l.use.price) - 1), 0);
  const total = parlay ? stake : stake * legs.length;
  return { legs, stake, parlay, odds: legs.length ? toAm(d) : null, win, total, pending: legs.some((l) => l.moved && !l.gone), blocked: legs.some((l) => l.gone || l.locked) };
}
export function acceptMoves() { S.slip = S.slip.map((l) => { const b = board(l.game_id, l.market, l.side); return b ? { ...l, price: b.price, line: b.line } : l; }); emit(); }
export async function placeSlip() {
  const m = slipMath(); if (!m.legs.length || m.stake <= 0) return;
  const accept = S.acceptBetter ? 'better' : 'none';
  const leg = (l) => ({ game_id: l.game_id, market: l.market, side: l.side, line: l.use.line, price: l.use.price });
  const calls = m.parlay ? [m.legs.map(leg)] : m.legs.map((l) => [leg(l)]);
  for (const legs of calls) {
    const { error } = await sb.rpc('place_bet', { legs, stake: m.stake, accept_moves: accept });
    if (error) throw new Error(error.message.replace(/^.*?:\s*/, ''));
  }
  S.slip = []; emit();
  toast(`${m.parlay ? `${m.legs.length}-leg parlay` : m.legs.length > 1 ? `${m.legs.length} bets` : 'Bet'} submitted · confirming in a few seconds`);
  loadBets(); loadProfile();
}

// ---------- staff ----------
export async function staff(body) {
  const { data, error } = await sb.functions.invoke('staff-accounts', { body });
  if (error) { let msg = error.message; try { const j = await error.context.json(); msg = j.error || msg; } catch {} throw new Error(msg); }
  if (data?.error) throw new Error(data.error);
  return data;
}
export async function rpc(name, args) { const { data, error } = await sb.rpc(name, args); if (error) throw new Error(error.message); return data; }
