import { h, render } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import htm from 'htm';
import { S, useStore, init, configured, signIn, signOut, setPassword, toggleLeg, slipMath, acceptMoves, placeSlip, board, legKey, toast, emit, loadBets, loadProfile } from './store.js';
import { fmt, fmtLine, money, prob, teamColor, nick, city, clock, isLive, isFinal, isLocked, legLabel, gameLabel, legState, marketName, vendorName } from './lib.js';
import { ConsolePage } from './console.js';

const html = htm.bind(h);
export { html };

// ---------- routing ----------
function useRoute() {
  const get = () => (location.hash.replace(/^#\/?/, '') || 'live').split('/');
  const [r, setR] = useState(get());
  useEffect(() => { const f = () => { setR(get()); window.scrollTo(0, 0); }; addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  return r;
}
const go = (p) => { location.hash = '#/' + p; };

// ---------- small pieces ----------
export const Logo = ({ size = 32 }) => html`<svg width=${size} height=${size} viewBox="0 0 36 36" aria-hidden="true"><rect width="36" height="36" rx="9" fill="#C8F560"/><path d="M9 8v18h8l3-7 4 10 3-6h3" fill="none" stroke="#0A0F02" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
export function TeamBadge({ sport, abbr, cls = 'badge', style = '' }) {
  const url = S.logos.get(`${sport}|${abbr}`);
  if (url) return html`<span class=${cls + ' logo'} style=${style}><img src=${url} alt=${abbr + ' logo'} loading="lazy" referrerpolicy="no-referrer" /></span>`;
  return cls === 'mini' ? html`<span class="bar4" style=${'background:' + teamColor(abbr)}></span>` : html`<span class=${cls} style=${'background:' + teamColor(abbr) + ';' + style}>${abbr}</span>`;
}
const XIcon = () => html`<svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;

function OddBtn({ g, market, side, big, label }) {
  const b = board(g.id, market, side); const k = legKey(g.id, market, side);
  const sel = S.slip.some((l) => l.key === k); const fl = S.flashes.get(k);
  const locked = isLocked(g) || !b;
  const line = label ?? (b ? (market === 'ml' ? (side === 'home' ? g.home_abbr : g.away_abbr) : market === 'total' ? `${side === 'over' ? 'O' : 'U'} ${Number(b.line)}` : fmtLine(b.line)) : '');
  return html`<button key=${k + (fl ? fl.n : '')} class=${'odd' + (big ? ' big' : '') + (sel ? ' sel' : '') + (fl ? ' ' + fl.dir : '')} disabled=${locked && !sel} onClick=${() => toggleLeg(g, market, side)} aria-pressed=${sel} aria-label=${b ? `${legLabel(g, market, side, b.line)} at ${fmt(b.price)}` : 'Not available'}>
    <small>${b ? line : 'Off'}</small>
    <b>${b ? (isLocked(g) && !isFinal(g) ? '🔒︎' : fmt(b.price)) : '—'}${fl ? html`<span class=${'arr ' + (fl.dir === 'up' ? 'u' : 'd')}>${fl.dir === 'up' ? '▲' : '▼'}</span>` : ''}</b>
  </button>`;
}
const SIDES = { spread: ['away', 'home'], ml: ['away', 'home'], total: ['over', 'under'] };

// ---------- header ----------
function Header({ route, q, setQ }) {
  const [open, setOpen] = useState(false);
  const p = S.profile || {}; const staff = p.role === 'admin' || p.role === 'agent';
  const openBets = S.bets.filter((b) => b.status === 'pending' || b.status === 'accepted').length;
  const init = (p.display_name || p.username || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  return html`<header class="top">
    <a class="brand" href="#/live" aria-label="LiveLine home"><${Logo} /><span class="word">Live<b>Line</b></span></a>
    <nav class="seg hide-sm" aria-label="Pages">
      <a class=${route === 'live' ? 'on' : ''} href="#/live">Live</a>
      <a class=${route === 'bets' ? 'on' : ''} href="#/bets">My bets${openBets ? html`<span class="pill">${openBets}</span>` : ''}</a>
      ${staff && html`<a class=${route === 'console' ? 'on' : ''} href="#/console">${p.role === 'admin' ? 'Admin' : 'Agent'}</a>`}
    </nav>
    ${setQ ? html`<label class="search hide-sm"><svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="5.2" fill="none" stroke="#8A94A8" stroke-width="1.6"/><path d="M11 11l3.5 3.5" stroke="#8A94A8" stroke-width="1.6" stroke-linecap="round"/></svg><span class="sr">Search</span><input value=${q} onInput=${(e) => setQ(e.target.value)} placeholder="Search teams or leagues" /></label>` : html`<div style="flex:1"></div>`}
    <div class="bal"><span class="label hide-sm" style="color:#B9C2D3">Balance</span><span class="mono">${money(p.balance)}</span></div>
    <div style="position:relative"><button class="avatar" aria-label="Account menu" aria-expanded=${open} onClick=${() => setOpen(!open)}>${init}</button>
      ${open && html`<div class="menu" onClick=${() => setOpen(false)} style="right:0;top:54px">
        <div style="padding:10px 12px 8px"><div style="font-weight:700">${p.display_name || p.username}</div><div class="muted mono" style="font-size:12px">@${p.username} · ${p.role}</div></div>
        <button onClick=${() => { S.authEvent = 'set_password'; emit(); }}>Change password</button>
        <button onClick=${signOut}>Sign out</button></div>`}
    </div>
  </header>`;
}

function TabBar({ route }) {
  const p = S.profile || {}; const staff = p.role === 'admin' || p.role === 'agent';
  const openBets = S.bets.filter((b) => b.status === 'pending' || b.status === 'accepted').length;
  const I = { live: 'M3 12h4l3-8 4 16 3-8h4', bets: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6', staff: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21a8 8 0 0116 0' };
  const item = (r, href, label, d, badge) => html`<a href=${href} class=${route === r ? 'on' : ''} aria-current=${route === r ? 'page' : null}><svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d=${d} fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg><span>${label}</span>${badge ? html`<i>${badge}</i>` : ''}</a>`;
  return html`<nav class="tabbar" aria-label="Main">${item('live', '#/live', 'Live', I.live)}${item('bets', '#/bets', 'My bets', I.bets, openBets)}${staff && item('console', '#/console', p.role === 'admin' ? 'Admin' : 'Agent', I.staff)}</nav>`;
}
function Ticker() {
  const live = [...S.games.values()].filter(isLive);
  if (!live.length) return null;
  const items = [...live, ...live];
  return html`<div class="ticker" aria-hidden="true"><div>${items.map((g) => html`<span><span style="color:#C8F560">● </span><span class="muted">${g.sport.toUpperCase()} </span>${g.away_abbr} ${g.away_score ?? 0} – ${g.home_score ?? 0} ${g.home_abbr}  ${clock(g)}</span>`)}</div></div>`;
}

// ---------- live page ----------
function WpChart({ g }) {
  const arr = S.wp.get(g.id) || [];
  const pts = (arr.length > 1 ? arr : [arr[0] ?? 50, arr[0] ?? 50]).map((v, i, a) => [(i / (a.length - 1)) * 800, 110 - ((100 - v) / 100) * 110]);
  const line = 'M' + pts.map((p) => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' L');
  return html`<svg viewBox="0 0 800 110" preserveAspectRatio="none" role="img" aria-label="Win probability trend">
    <defs><linearGradient id="wpg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#C8F560" stop-opacity=".35"/><stop offset="1" stop-color="#C8F560" stop-opacity="0"/></linearGradient></defs>
    <line x1="0" y1="55" x2="800" y2="55" stroke="rgba(255,255,255,.12)" stroke-dasharray="3 7"/>
    <path d=${line + ' L800 110 L0 110 Z'} fill="url(#wpg)"/><path d=${line} fill="none" stroke="#C8F560" stroke-width="2.5" vector-effect="non-scaling-stroke"/>
  </svg>`;
}
function Hero({ g }) {
  const ca = teamColor(g.away_abbr), ch = teamColor(g.home_abbr);
  const a = board(g.id, 'ml', 'away'), hm = board(g.id, 'ml', 'home');
  let pa = 50; if (a && hm) { const x = prob(a.price), y = prob(hm.price); pa = Math.round((100 * x) / (x + y)); }
  const pop = g._pop;
  return html`<section class="hero" style=${`background:linear-gradient(115deg, ${ca}55 0%, rgba(10,12,18,.96) 38%, rgba(10,12,18,.96) 62%, ${ch}55 100%)`}>
    <div class="hero-top"><div style="display:flex;align-items:center;gap:12px"><span class="live">${isLive(g) ? html`<span class="dot"></span>${clock(g) === 'Live' ? 'Live' : 'Live · ' + clock(g)}` : clock(g)}</span><span class="label">Featured · ${g.sport.toUpperCase()}</span></div><a href=${'#/game/' + encodeURIComponent(g.id)} style="font-weight:600;font-size:14px">Open game →</a></div>
    <div class="matchup">
      <div class="team"><${TeamBadge} sport=${g.sport} abbr=${g.away_abbr} /><div style="min-width:0;max-width:100%"><div class="tname">${nick(g.away_name)}</div><div class="muted sub" style="font-size:13px">${city(g.away_name)} · Away</div></div></div>
      <div class="score"><span key=${'a' + (pop?.a ? pop.n : '')} class=${pop?.a ? 'pop' : ''}>${g.away_score ?? 0}</span><i></i><span key=${'h' + (pop?.h ? pop.n : '')} class=${pop?.h ? 'pop' : ''}>${g.home_score ?? 0}</span></div>
      <div class="team r"><div style="min-width:0;max-width:100%"><div class="tname">${nick(g.home_name)}</div><div class="muted sub" style="font-size:13px">${city(g.home_name)} · Home</div></div><${TeamBadge} sport=${g.sport} abbr=${g.home_abbr} /></div>
    </div>
    <div class="wp"><div class="mono" style="display:flex;justify-content:space-between;font-size:12px;color:#B9C2D3"><span>${g.away_abbr} ${pa}%</span><span class="label">Win probability</span><span>${g.home_abbr} ${100 - pa}%</span></div><${WpChart} g=${g} /></div>
    <div class="mkts">${['spread', 'ml', 'total'].map((m) => html`<div><span class="label">${marketName[m]}</span><div class="pair">${SIDES[m].map((s) => html`<${OddBtn} g=${g} market=${m} side=${s} big />`)}</div></div>`)}</div>
  </section>`;
}
function BoardRow({ g }) {
  return html`<div class="brow">
    <div style="display:flex;flex-direction:column;gap:6px;min-width:0">
      <div class="meta"><b>${g.sport.toUpperCase()}</b><span>${isLive(g) ? html`<span class="dot" style="display:inline-block;width:6px;height:6px;margin-right:6px;vertical-align:middle"></span>` : ''}${clock(g)}</span>${g.suspended_until && new Date(g.suspended_until) > Date.now() ? html`<span style="color:#FFB48C">Suspended</span>` : ''}</div>
      ${[['away', g.away_name, g.away_abbr, g.away_score], ['home', g.home_name, g.home_abbr, g.home_score]].map(([k, n, ab, sc]) => html`<div class="trow"><span><${TeamBadge} sport=${g.sport} abbr=${ab} cls="mini" /><em>${n}</em></span>${(isLive(g) || isFinal(g)) && html`<span class="mono" style="font-weight:700;font-size:17px">${sc ?? 0}</span>`}</div>`)}
    </div>
    ${['spread', 'ml', 'total'].map((m) => html`<div class="stack">${SIDES[m].map((s) => html`<${OddBtn} g=${g} market=${m} side=${s} />`)}</div>`)}
  </div>`;
}
function LivePage() {
  const [q, setQ] = useState(''); const [sport, setSport] = useState('All');
  const all = [...S.games.values()].filter((g) => !isFinal(g) || Date.now() - new Date(g.updated_at).getTime() < 3 * 3600e3);
  const sports = ['All', ...[...new Set(all.map((g) => g.sport.toUpperCase()))].sort()];
  const ql = q.trim().toLowerCase();
  const list = all.filter((g) => (sport === 'All' || g.sport.toUpperCase() === sport) && (!ql || [g.home_name, g.away_name, g.home_abbr, g.away_abbr, g.sport].join(' ').toLowerCase().includes(ql)))
    .sort((a, b) => (isLive(b) - isLive(a)) || (isFinal(a) - isFinal(b)) || new Date(a.start_time) - new Date(b.start_time));
  const hero = [...list.filter(isLive)].sort((x, y) => new Date(y.start_time) - new Date(x.start_time))[0] || list.find((g) => !isFinal(g));
  const rest = list.filter((g) => g !== hero);
  const liveN = list.filter(isLive).length;
  return html`<${Header} route="live" q=${q} setQ=${setQ} /><${Ticker} />
  <div class="wrap"><div class="col">
    <label class="search show-sm"><svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="5.2" fill="none" stroke="#8A94A8" stroke-width="1.6"/><path d="M11 11l3.5 3.5" stroke="#8A94A8" stroke-width="1.6" stroke-linecap="round"/></svg><span class="sr">Search</span><input value=${q} onInput=${(e) => setQ(e.target.value)} placeholder="Search teams or leagues" /></label>
    <nav class="chips" aria-label="Sports">${sports.map((s) => html`<button class=${'chip' + (sport === s ? ' on' : '')} onClick=${() => setSport(s)}>${s}<small>${s === 'All' ? all.length : all.filter((g) => g.sport.toUpperCase() === s).length}</small></button>`)}</nav>
    ${hero ? html`<${Hero} g=${hero} />` : html`<div class="board empty">${S.games.size ? 'No games match your search.' : 'No games on the board yet. Once the data worker is running, games appear here automatically.'}</div>`}
    ${rest.length > 0 && html`<section style="display:flex;flex-direction:column;gap:12px">
      <div class="secthead"><h2 class="h2">${liveN ? 'Live & upcoming' : 'Upcoming'}</h2><span class="muted" style="font-size:13px;display:flex;align-items:center;gap:8px">${liveN ? html`<span class="dot"></span>${liveN} in play · prices update live` : 'Prices update live'}</span></div>
      <div class="board"><div class="brow bhead"><span>Matchup</span><span>Spread</span><span>Money</span><span>Total</span></div>${rest.map((g) => html`<${BoardRow} key=${g.id} g=${g} />`)}</div>
    </section>`}
  </div><${Slip} /></div><${SlipBar} /><${TabBar} route="live" />`;
}
function SlipBar() {
  const m = slipMath(); if (!m.legs.length) return null;
  return html`<button class="slipbar" onClick=${() => { S.sheet = true; emit(); }}><span>${m.parlay ? `${m.legs.length}-leg parlay` : m.legs.length > 1 ? `${m.legs.length} bets` : '1 pick'} · View slip</span><b>${fmt(m.odds)}</b></button>`;
}

// ---------- slip ----------
function Slip() {
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const m = slipMath(); const bal = Number(S.profile?.balance || 0);
  const over = m.total > bal; const can = m.legs.length && m.stake > 0 && !m.blocked && !over && !S.profile?.disabled;
  const place = async () => { setErr(''); if (m.pending) return acceptMoves(); setBusy(true); try { await placeSlip(); S.sheet = false; } catch (e) { setErr(e.message); } setBusy(false); };
  return html`${S.sheet && html`<div class="scrim" onClick=${() => { S.sheet = false; emit(); }}></div>`}<aside class=${'slip' + (S.sheet ? ' open' : '')} id="slip" aria-label="Bet slip">
    <div class="grab show-sm"></div>
    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px"><h2 class="disp" style="margin:0;font-size:22px">Bet slip</h2><button class="x show-sm" style="width:40px;height:40px;margin-left:auto;order:3" aria-label="Close slip" onClick=${() => { S.sheet = false; emit(); }}><${XIcon} /></button>
      <div class="mode">${[['parlay', 'Parlay'], ['singles', 'Singles']].map(([v, l]) => html`<button class=${S.mode === v ? 'on' : ''} onClick=${() => { S.mode = v; emit(); }}>${l}</button>`)}</div></div>
    ${!m.legs.length && html`<div style="padding:28px 18px;text-align:center;border-radius:18px;border:1px dashed rgba(255,255,255,.12);color:#8A94A8;font-size:14px;line-height:1.6">Tap any price to build a bet.<br/>Add more picks to make a parlay.</div>`}
    <div>${m.legs.map((l, i) => html`<div class="leg" key=${l.key}>
      <div class="rail"><span></span><i style=${'background:' + (m.parlay && i < m.legs.length - 1 ? 'rgba(200,245,96,.5)' : 'transparent')}></i></div>
      <div class=${'legcard' + (l.moved ? ' moved' : '')}>
        <div style="display:flex;justify-content:space-between;gap:10px"><div style="min-width:0"><div style="font-weight:700;font-size:14px">${legLabel(l.g, l.market, l.side, l.use.line)}</div><div class="muted" style="font-size:12px;margin-top:2px">${marketName[l.market]} · ${gameLabel(l.g)}</div></div>
          <div style="display:flex;align-items:flex-start;gap:6px"><span class="mono" style="font-weight:700;font-size:15px">${fmt(l.use.price)}</span><button class="x" aria-label="Remove" onClick=${() => { S.slip = S.slip.filter((x) => x.key !== l.key); emit(); }}><${XIcon} /></button></div></div>
        ${l.gone ? html`<div class="movebox">This market is no longer offered</div>` : l.locked ? html`<div class="movebox">Betting paused on this game</div>` : l.moved && html`<div class="movebox"><span>Now ${l.market !== 'ml' && Number(l.cur.line) !== Number(l.line) ? fmtLine(l.cur.line) + ' ' : ''}${fmt(l.cur.price)} (was ${fmt(l.price)})</span><button onClick=${acceptMoves}>Accept</button></div>`}
      </div></div>`)}</div>
    ${m.parlay && html`<div class="parlaybox"><div><div class="label" style="color:#B9C2D3">${m.legs.length}-leg parlay</div><div class="disp">${fmt(m.odds)}</div></div><svg width="60" height="34" viewBox="0 0 60 34" aria-hidden="true"><path d="M2 30 L14 24 L24 26 L34 14 L44 16 L58 4" fill="none" stroke="#C8F560" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg></div>`}
    <div style="display:flex;flex-direction:column;gap:8px"><label for="stake" class="label">${m.parlay || m.legs.length < 2 ? 'Stake' : 'Stake per bet'}</label>
      <div class="stake"><span class="mono muted" style="font-size:18px">$</span><input id="stake" inputmode="decimal" value=${S.stake} onInput=${(e) => { S.stake = e.target.value.replace(/[^0-9.]/g, ''); emit(); }} /></div>
      <div class="quick">${[10, 25, 50, 100].map((v) => html`<button onClick=${() => { S.stake = String(v); emit(); }}>$${v}</button>`)}</div></div>
    <div class="towin"><span style="font-size:14px;color:#B9C2D3">To win</span><span class="disp">${m.legs.length && m.stake ? money(m.win) : '$0.00'}</span></div>
    <label class="check"><input type="checkbox" checked=${S.acceptBetter} onChange=${() => { S.acceptBetter = !S.acceptBetter; emit(); }} />Auto-accept better odds</label>
    ${err && html`<div class="err" role="alert">${err}</div>`}
    ${over && m.legs.length > 0 && html`<div class="err">Total stake is more than your balance.</div>`}
    ${S.profile?.disabled && html`<div class="err">Your account is locked. Contact your agent.</div>`}
    <button class=${'cta' + (m.pending ? ' warn' : '')} disabled=${busy || (!m.pending && !can)} onClick=${place}>${busy ? 'Placing…' : m.pending ? 'Accept odds changes' : m.legs.length ? `Place ${m.parlay ? 'parlay' : m.legs.length > 1 ? m.legs.length + ' bets' : 'bet'} · ${money(m.total)}` : 'Add a selection'}</button>
    <div class="muted" style="font-size:12px;text-align:center">Live bets are confirmed after a short delay at the current price.</div>
  </aside>`;
}

// ---------- game page ----------
function GamePage({ id }) {
  const g = S.games.get(id);
  if (!g) return html`<${Header} route="game" /><div class="wrap"><div class="col"><div class="board empty">Game not found. <a href="#/live">Back to the board</a></div></div></div>`;
  const vendors = [...new Set(['ml', 'spread', 'total'].flatMap((m) => SIDES[m].flatMap((s) => S.vendorsFor(g.id, m, s).map((r) => r.vendor))))].sort();
  const cell = (v, m, s) => { const r = S.vendorsFor(g.id, m, s).find((x) => x.vendor === v); return r ? (m === 'ml' ? fmt(r.price) : `${m === 'total' ? (s === 'over' ? 'O' : 'U') + ' ' + Number(r.line) : fmtLine(r.line)} ${fmt(r.price)}`) : '—'; };
  return html`<${Header} route="game" />
  <div class="wrap"><div class="col">
    <a href="#/live" style="font-weight:600">← Live board</a>
    <${Hero} g=${g} />
    <section style="display:flex;flex-direction:column;gap:12px"><div class="secthead"><h2 class="h2">Prices across books</h2><span class="muted" style="font-size:13px">You bet at the LiveLine price above</span></div>
      <div class="board" style="overflow-x:auto"><table class="vtable"><thead><tr><th>Book</th><th>${g.away_abbr} ML</th><th>${g.home_abbr} ML</th><th>${g.away_abbr} spread</th><th>${g.home_abbr} spread</th><th>Over</th><th>Under</th></tr></thead>
        <tbody>${vendors.length ? vendors.map((v) => html`<tr><td style="font-family:Inter,sans-serif;font-weight:600">${vendorName(v)}</td>${[['ml', 'away'], ['ml', 'home'], ['spread', 'away'], ['spread', 'home'], ['total', 'over'], ['total', 'under']].map(([m, s]) => html`<td class=${board(g.id, m, s)?.vendor === v ? 'best' : ''}>${cell(v, m, s)}</td>`)}</tr>`) : html`<tr><td colspan="7" class="muted" style="text-align:center;font-family:Inter">No prices yet</td></tr>`}</tbody></table></div>
    </section>
  </div><${Slip} /></div><${SlipBar} /><${TabBar} route="live" />`;
}

// ---------- my bets ----------
function Ring({ hit, total }) {
  const off = Math.round(302 * (1 - (total ? hit / total : 0)));
  return html`<svg width="88" height="88" viewBox="0 0 110 110" role="img" aria-label=${`${hit} of ${total} legs hitting`} style="flex:none">
    <circle cx="55" cy="55" r="48" fill="none" stroke="rgba(255,255,255,.08)" stroke-width="9"/>
    <circle cx="55" cy="55" r="48" fill="none" stroke="#C8F560" stroke-width="9" stroke-linecap="round" stroke-dasharray="302" stroke-dashoffset=${off} transform="rotate(-90 55 55)" style="transition:stroke-dashoffset .9s;animation:ring 1.2s ease-out both"/>
    <text x="55" y="53" text-anchor="middle" fill="#EEF2F8" font-family="Space Grotesk, sans-serif" font-weight="700" font-size="26">${hit}/${total}</text>
    <text x="55" y="72" text-anchor="middle" fill="#8A94A8" font-family="Inter, sans-serif" font-size="11">hitting</text></svg>`;
}
function BetCard({ b }) {
  const legs = b.bet_legs.map((l) => ({ l, g: S.games.get(l.game_id), st: legState(l, S.games.get(l.game_id)) }));
  const hit = legs.filter((x) => x.st.good).length, anyLive = legs.some((x) => isLive(x.g));
  return html`<article class="betcard">
    <div class="bethead"><${Ring} hit=${hit} total=${legs.length} />
      <div style="flex:1;min-width:0"><div class="label" style="display:flex;gap:10px">${b.status === 'pending' ? html`<span style="color:#A9BEFF">Confirming…</span>` : anyLive ? html`<span style="color:#C8F560;display:flex;align-items:center;gap:6px"><span class="dot" style="width:7px;height:7px"></span>Live</span>` : html`<span>Open</span>`}<span>${legs.length > 1 ? 'Parlay' : 'Single'}</span></div>
        <div class="disp" style="margin-top:6px;font-weight:700;font-size:24px">${legs.length > 1 ? `${legs.length}-leg parlay` : legLabel(legs[0].g, legs[0].l.market, legs[0].l.side, legs[0].l.line)}</div>
        <div class="muted" style="font-size:13px;margin-top:2px">${money(b.stake)} stake · ${new Date(b.placed_at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</div></div>
      <div style="text-align:right"><div class="label">To win</div><div class="disp" style="font-weight:700;font-size:32px;color:#C8F560">${money(b.to_win)}</div><div class="mono" style="font-size:13px;color:#B9C2D3">${fmt(b.price)}</div></div></div>
    <div style="padding:6px 24px 16px">${legs.map(({ l, g, st }) => html`<div class="lrow">
      <span class="ldot" style=${`border-color:${st.tag === 'bad' ? '#FF7A3D' : st.good ? '#C8F560' : '#7FA0FF'};background:${st.tag === 'won' ? '#C8F560' : 'transparent'}`}>${st.tag === 'won' && html`<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 5.2l2 2 4-4.4" fill="none" stroke="#0A0F02" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`}</span>
      <div style="min-width:0;display:flex;flex-direction:column;gap:6px"><div style="display:flex;gap:10px;align-items:baseline;flex-wrap:wrap"><b style="font-size:15px">${legLabel(g, l.market, l.side, l.line)}</b><span class="mono muted" style="font-size:12px">${fmt(l.price_accepted ?? l.price_requested)}</span></div>
        <div style="display:flex;align-items:center;gap:10px"><span class="muted" style="font-size:12px;white-space:nowrap">${g ? `${g.away_abbr} ${g.away_score ?? ''}${isLive(g) || isFinal(g) ? ' – ' : ' @ '}${g.home_score ?? ''} ${g.home_abbr} · ${clock(g)}` : ''}</span>
          <div class="prog"><i style=${`width:${st.pct}%;background:${st.tag === 'bad' ? '#FF7A3D' : st.good ? '#C8F560' : '#7FA0FF'}`}></i></div><span class="mono" style="font-size:12px;color:#B9C2D3;white-space:nowrap">${st.progress}</span></div></div>
      <span class=${'tag ' + st.tag}>${st.text}</span></div>`)}</div>
  </article>`;
}
function BetsPage() {
  const [tab, setTab] = useState('All'); const [f, setF] = useState('All');
  useEffect(() => { loadBets(); }, []);
  const open = S.bets.filter((b) => b.status === 'pending' || b.status === 'accepted');
  const settled = S.bets.filter((b) => !['pending', 'accepted'].includes(b.status));
  const won = settled.filter((b) => b.status === 'won'), lost = settled.filter((b) => b.status === 'lost');
  const profit = won.reduce((a, b) => a + Number(b.to_win), 0) - lost.reduce((a, b) => a + Number(b.stake), 0);
  const hist = settled.filter((b) => f === 'All' || (f === 'Won' && b.status === 'won') || (f === 'Lost' && b.status === 'lost') || (f === 'Parlays' && b.bet_legs.length > 1) || (f === 'Singles' && b.bet_legs.length === 1));
  const tagFor = (s) => ({ won: 'won', lost: 'bad', rejected: 'bad', push: 'flat', void: 'flat' }[s] || 'flat');
  return html`<${Header} route="bets" />
  <main style="max-width:1280px;margin:0 auto;padding:30px 28px 90px;display:flex;flex-direction:column;gap:26px">
    <section style="display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:20px">
      <div><div class="label">Your sweat</div><h1 class="disp" style="margin:6px 0 0;font-size:52px;line-height:1">My bets</h1></div>
      <div class="stats">${[['In play', money(open.reduce((a, b) => a + Number(b.stake), 0)), '#EEF2F8'], ['Potential', money(open.reduce((a, b) => a + Number(b.to_win), 0)), '#C8F560'], ['Record', `${won.length}–${lost.length}`, '#EEF2F8'], ['Profit', (profit >= 0 ? '+' : '') + money(profit), profit >= 0 ? '#C8F560' : '#FF7A3D']].map(([l, v, c]) => html`<div><div class="label">${l}</div><div class="disp" style=${'color:' + c}>${v}</div></div>`)}</div>
    </section>
    <nav class="tabs" aria-label="Bet filters">${[['All', S.bets.length], ['Open', open.length], ['Settled', settled.length]].map(([t, c]) => html`<button class=${tab === t ? 'on' : ''} onClick=${() => setTab(t)}>${t} <span class="mono" style="font-size:12px;opacity:.7">${c}</span></button>`)}</nav>
    ${tab !== 'Settled' && (open.length ? html`<section class="betgrid">${open.map((b) => html`<${BetCard} key=${b.id} b=${b} />`)}</section>` : html`<div class="board empty">No open bets. <a href="#/live">Find a game →</a></div>`)}
    ${tab !== 'Open' && html`<section style="display:flex;flex-direction:column;gap:14px">
      <div class="secthead"><h2 class="h2">History</h2><div style="display:flex;gap:6px;flex-wrap:wrap">${['All', 'Won', 'Lost', 'Parlays', 'Singles'].map((x) => html`<button class=${'fbtn' + (f === x ? ' on' : '')} onClick=${() => setF(x)}>${x}</button>`)}</div></div>
      <div class="board"><div class="hrow bhead"><span>Result</span><span style="text-align:left">Bet</span><span style="text-align:right">Odds</span><span class="hide-sm" style="text-align:right">Stake</span><span class="hide-sm" style="text-align:right">Return</span></div>
        ${hist.length ? hist.map((b) => { const ret = b.status === 'won' ? Number(b.stake) + Number(b.to_win) : ['push', 'rejected', 'void'].includes(b.status) ? Number(b.stake) : 0; return html`<div class="hrow">
          <span class=${'tag ' + tagFor(b.status)} style="justify-self:start">${b.status[0].toUpperCase() + b.status.slice(1)}</span>
          <div style="min-width:0"><div style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${b.bet_legs.length > 1 ? `${b.bet_legs.length}-leg parlay · ` : ''}${b.bet_legs.map((l) => legLabel(S.games.get(l.game_id), l.market, l.side, l.line)).join(', ')}</div><div class="muted" style="font-size:12px;margin-top:2px">${b.reject_reason || new Date(b.placed_at).toLocaleDateString([], { month: 'short', day: 'numeric' })}</div></div>
          <span class="mono" style="text-align:right">${fmt(b.price)}</span><span class="mono hide-sm" style="text-align:right;color:#B9C2D3">${money(b.stake)}</span><span class="mono hide-sm" style=${'text-align:right;font-weight:700;color:' + (b.status === 'won' ? '#C8F560' : '#B9C2D3')}>${ret ? money(ret) : '—'}</span></div>`; }) : html`<div class="empty">Nothing here yet.</div>`}
      </div></section>`}
  </main><${TabBar} route="bets" />`;
}

// ---------- auth screens ----------
function Login() {
  const [u, setU] = useState(''); const [p, setP] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const submit = async (e) => { e.preventDefault(); setErr(''); setBusy(true); try { await signIn(u, p); } catch (x) { setErr(x.message); } setBusy(false); };
  return html`<div class="login"><form class="loginbox" onSubmit=${submit}>
    <div class="brand" style="font-size:26px"><${Logo} size=${40} />Live<b>Line</b></div>
    <div><h1 class="disp" style="margin:0;font-size:32px">Sign in</h1><p class="muted" style="margin:6px 0 0;font-size:14px">Accounts are invite-only. Ask your agent for your login.</p></div>
    <label class="field">Username<input autocomplete="username" value=${u} onInput=${(e) => setU(e.target.value)} required /></label>
    <label class="field">Password<input type="password" autocomplete="current-password" value=${p} onInput=${(e) => setP(e.target.value)} required /></label>
    ${err && html`<div class="err" role="alert">${err}</div>`}
    <button class="cta" disabled=${busy}>${busy ? 'Signing in…' : 'Sign in'}</button>
  </form></div>`;
}
function SetPassword() {
  const [p, setP] = useState(''); const [p2, setP2] = useState(''); const [err, setErr] = useState('');
  const submit = async (e) => { e.preventDefault(); if (p.length < 8) return setErr('Use at least 8 characters.'); if (p !== p2) return setErr('Passwords don’t match.'); try { await setPassword(p); toast('Password updated'); } catch (x) { setErr(x.message); } };
  return html`<div class="login"><form class="loginbox" onSubmit=${submit}>
    <div class="brand" style="font-size:26px"><${Logo} size=${40} />Live<b>Line</b></div>
    <h1 class="disp" style="margin:0;font-size:30px">Choose a new password</h1>
    <label class="field">New password<input type="password" autocomplete="new-password" value=${p} onInput=${(e) => setP(e.target.value)} required /></label>
    <label class="field">Confirm password<input type="password" autocomplete="new-password" value=${p2} onInput=${(e) => setP2(e.target.value)} required /></label>
    ${err && html`<div class="err" role="alert">${err}</div>`}
    <button class="cta">Save password</button>
    ${S.session && S.profile && html`<button type="button" class="btn" onClick=${() => { S.authEvent = null; emit(); }}>Cancel</button>`}
  </form></div>`;
}

// ---------- root ----------
function App() {
  useStore(); const r = useRoute();
  if (!configured) return html`<div class="login"><div class="loginbox"><div class="brand"><${Logo} />Live<b>Line</b></div><p>Set <span class="mono">SUPABASE_URL</span> and <span class="mono">SUPABASE_ANON_KEY</span> on the web service to finish setup.</p></div></div>`;
  if (!S.ready) return html`<div class="login"><div class="brand" style="font-size:26px"><${Logo} size=${40} />Live<b>Line</b></div></div>`;
  let page;
  if (S.session && S.authEvent === 'set_password') page = html`<${SetPassword} />`;
  else if (!S.session) page = html`<${Login} />`;
  else if (!S.profile) page = html`<div class="login"><div class="loginbox"><p>Your account isn’t set up yet. Ask your agent.</p><button class="btn" onClick=${signOut}>Sign out</button></div></div>`;
  else if (r[0] === 'bets') page = html`<${BetsPage} />`;
  else if (r[0] === 'game') page = html`<${GamePage} id=${decodeURIComponent(r[1] || '')} />`;
  else if (r[0] === 'console' && ['admin', 'agent'].includes(S.profile.role)) page = html`<${Header} route="console" /><${ConsolePage} /><${TabBar} route="console" />`;
  else page = html`<${LivePage} />`;
  return html`${page}${S.toast && html`<div class=${'toast' + (S.toast.bad ? ' bad' : '')} role="status" key=${S.toast.id}><svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true"><circle cx="14" cy="14" r="13" fill="#0A0F02"/><path d=${S.toast.bad ? 'M9 9l10 10M19 9L9 19' : 'M8 14.5l4 4 8-9'} fill="none" stroke=${S.toast.bad ? '#FF7A3D' : '#C8F560'} stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg><div style="font-weight:600;font-size:14px">${S.toast.text}</div></div>`}`;
}

if (typeof document !== 'undefined' && document.getElementById('app')) { render(html`<${App} />`, document.getElementById('app')); init(); }
export { App, LivePage, BetsPage, GamePage, Login, Slip };
