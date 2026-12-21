// Small pure helpers shared by the app.
export const USER_DOMAIN = 'users.liveline.app';
export const toEmail = (u) => { const s = String(u || '').trim().toLowerCase(); return s.includes('@') ? s : `${s}@${USER_DOMAIN}`; };

export const fmt = (o) => (o == null || Number.isNaN(o) ? '—' : o > 0 ? `+${o}` : String(o));
export const dec = (o) => (o > 0 ? 1 + o / 100 : 1 + 100 / -o);
export const toAm = (d) => (d >= 2 ? Math.round((d - 1) * 100) : Math.round(-100 / (d - 1)));
export const prob = (o) => (o > 0 ? 100 / (o + 100) : -o / (-o + 100));
export const money = (v) => (Number(v) < 0 ? '-' : '') + '$' + Math.abs(Number(v) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const fmtLine = (l) => (l == null ? '' : Number(l) > 0 ? `+${Number(l)}` : String(Number(l)));

// Board price preference: one consistent book so prices don't hop between vendors.
export const VENDOR_ORDER = ['draftkings', 'fanduel', 'caesars', 'betmgm', 'fanatics', 'betrivers', 'espnbet', 'bet365', 'ballybet', 'betparx', 'rebet', 'betway'];
export const vendorRank = (v) => { const i = VENDOR_ORDER.indexOf(String(v || '').toLowerCase()); return i < 0 ? 99 : i; };
export const vendorName = (v) => ({ draftkings: 'DraftKings', fanduel: 'FanDuel', betmgm: 'BetMGM', betrivers: 'BetRivers', espnbet: 'ESPN BET', ballybet: 'Bally Bet', betparx: 'betPARX' }[v] || (v ? v[0].toUpperCase() + v.slice(1) : ''));

// Deterministic team colour from the abbreviation (no logos needed).
const PALETTE = ['#C8102E', '#007A33', '#1D428A', '#00471B', '#00205B', '#0038A8', '#9E1B32', '#00338D', '#5A2D81', '#E56020', '#006BB6', '#CE1141', '#0C2340', '#007AC1', '#862633', '#00788C', '#4B2E83', '#B4975A'];
export const teamColor = (abbr) => { let h = 0; for (const c of String(abbr || '?')) h = (h * 31 + c.charCodeAt(0)) >>> 0; return PALETTE[h % PALETTE.length]; };
export const nick = (name) => { const p = String(name || '').trim().split(/\s+/); return p.length > 1 ? p[p.length - 1] : p[0] || ''; };
export const city = (name) => { const p = String(name || '').trim().split(/\s+/); return p.slice(0, -1).join(' '); };

export const isLive = (g) => g?.status === 'in_progress';
export const isFinal = (g) => g?.status === 'final';
export const isLocked = (g, now = Date.now()) => !g || ['final', 'canceled', 'postponed', 'abandoned'].includes(g.status) || (g.suspended_until && new Date(g.suspended_until).getTime() > now);
export const clock = (g) => {
  if (!g) return '';
  if (isLive(g)) {
    const per = g.period ? (g.sport === 'nhl' ? `P${g.period}` : g.period > 4 && g.sport !== 'nfl' ? 'OT' : `Q${g.period}`) : '';
    return [per, g.clock].filter(Boolean).join(' · ') || (g.status_text && !/_/.test(g.status_text) ? g.status_text : 'Live');
  }
  if (isFinal(g)) return 'Final';
  if (g.start_time) return new Date(g.start_time).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  return g.status_text || '';
};

export const marketName = { ml: 'Moneyline', spread: 'Spread', total: 'Total' };
export function legLabel(g, market, side, line) {
  const team = side === 'home' ? g?.home_abbr : g?.away_abbr;
  if (market === 'ml') return `${team || side} ML`;
  if (market === 'spread') return `${team || side} ${fmtLine(line)}`;
  return `${side === 'over' ? 'Over' : 'Under'} ${Number(line)}`;
}
export const gameLabel = (g) => (g ? `${g.away_abbr || g.away_name} @ ${g.home_abbr || g.home_name}` : '');

// Live status of one bet leg, from the current score.
export function legState(leg, g) {
  if (leg.result) return { tag: leg.result === 'won' ? 'won' : leg.result === 'lost' ? 'bad' : 'flat', text: leg.result[0].toUpperCase() + leg.result.slice(1), pct: 100, good: leg.result !== 'lost', progress: 'Final' };
  if (!g || !isLive(g) && !isFinal(g)) return { tag: 'wait', text: g?.start_time ? 'Starts ' + new Date(g.start_time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : 'Pending', pct: 0, good: false, progress: 'Not started' };
  const hs = g.home_score ?? 0, as = g.away_score ?? 0, line = Number(leg.line);
  if (leg.market === 'ml') {
    const m = leg.side === 'home' ? hs - as : as - hs;
    return m > 0 ? { tag: 'good', text: 'Winning', pct: 80, good: true, progress: `Up ${m}` } : m === 0 ? { tag: 'wait', text: 'Tied', pct: 50, good: false, progress: 'Even' } : { tag: 'bad', text: 'Losing', pct: 30, good: false, progress: `Down ${-m}` };
  }
  if (leg.market === 'spread') {
    const m = (leg.side === 'home' ? hs - as : as - hs) + line;
    return m > 0 ? { tag: 'good', text: 'Covering', pct: 80, good: true, progress: `By ${m}` } : { tag: 'bad', text: m === 0 ? 'Push line' : 'Not covering', pct: 35, good: false, progress: `Needs ${Math.floor(-m) + 1}` };
  }
  const t = hs + as;
  if (leg.side === 'over') return t > line ? { tag: 'good', text: 'Hit', pct: 100, good: true, progress: `${t} / ${line}` } : { tag: 'wait', text: `Needs ${Math.ceil(line - t)}`, pct: Math.min(99, Math.round((100 * t) / line)), good: false, progress: `${t} / ${line}` };
  return t < line ? { tag: 'good', text: `Under by ${(line - t).toFixed(1).replace('.0', '')}`, pct: Math.min(99, Math.round((100 * t) / line)), good: true, progress: `${t} / ${line}` } : { tag: 'bad', text: 'Over the line', pct: 100, good: false, progress: `${t} / ${line}` };
}
