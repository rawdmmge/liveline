import { h } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import htm from 'htm';
import { S, sb, staff, rpc, toast, loadLogos } from './store.js';
import { money } from './lib.js';

const html = htm.bind(h);
const initials = (n) => String(n || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();

export function ConsolePage() {
  const me = S.profile; const isAdmin = me.role === 'admin';
  const [data, setData] = useState({ clubs: [], people: [], open: {} });
  const [club, setClub] = useState(null); const [agent, setAgent] = useState(null);
  const [drawer, setDrawer] = useState(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({}); const [secret, setSecret] = useState(null);

  const load = async () => {
    const [{ data: clubs }, { data: people }, { data: openBets }] = await Promise.all([
      sb.from('clubs').select('*').order('created_at'),
      sb.from('profiles').select('*').order('created_at'),
      sb.from('bets').select('user_id').in('status', ['pending', 'accepted']).limit(5000),
    ]);
    const open = {}; (openBets || []).forEach((b) => { open[b.user_id] = (open[b.user_id] || 0) + 1; });
    setData({ clubs: clubs || [], people: people || [], open });
  };
  useEffect(() => { load(); const c = sb.channel('console').on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, load).subscribe(); return () => sb.removeChannel(c); }, []);

  const clubs = isAdmin ? data.clubs : data.clubs.filter((c) => c.id === me.club_id);
  const curClub = clubs.find((c) => c.id === club) || clubs[0] || null;
  const agents = isAdmin ? data.people.filter((p) => p.role === 'agent' && p.club_id === curClub?.id) : [me];
  const curAgent = agents.find((a) => a.id === agent) || agents[0] || null;
  const players = data.people.filter((p) => p.role === 'player' && p.agent_id === curAgent?.id);
  const count = (c) => { const ag = data.people.filter((p) => p.role === 'agent' && p.club_id === c.id); const pl = data.people.filter((p) => p.role === 'player' && p.club_id === c.id); return { ag: ag.length, pl: pl.length, open: pl.reduce((a, p) => a + (data.open[p.id] || 0), 0) }; };

  const open = (kind, extra = {}) => { setErr(''); setSecret(null); setForm({ role: 'player', balance: '1000', bet_limit: '250', ...extra }); setDrawer(kind); };
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const run = async (fn) => { setErr(''); setBusy(true); try { await fn(); } catch (e) { setErr(e.message); } setBusy(false); };

  const submit = (e) => { e.preventDefault(); run(async () => {
    if (drawer === 'club') { await rpc('create_club', { p_name: String(form.name || '').trim() }); toast('Club created'); setDrawer(null); }
    if (drawer === 'create') {
      const role = isAdmin ? form.role : 'player';
      const res = await staff({ action: 'create', role, username: form.username, display_name: form.display_name, balance: form.balance, bet_limit: form.bet_limit, club_id: curClub?.id, agent_id: role === 'player' ? curAgent?.id : null });
      setSecret({ username: res.username, password: res.password, title: 'Account created' });
    }
    if (drawer === 'balance') {
      const amt = parseFloat(String(form.amount || '').replace('−', '-'));
      if (amt) await rpc('adjust_balance', { target: form.id, amount: amt, note: form.note || null });
      if (form.bet_limit && Number(form.bet_limit) !== Number(form.prevLimit)) await rpc('set_player', { target: form.id, p_disabled: null, p_limit: Number(form.bet_limit) });
      toast('Saved'); setDrawer(null);
    }
    await load();
  }); };
  const toggleLock = (p) => run(async () => { await rpc('set_player', { target: p.id, p_disabled: !p.disabled, p_limit: null }); toast(p.disabled ? 'Account unlocked' : 'Account locked'); await load(); });
  const reset = (p) => run(async () => { const r = await staff({ action: 'reset_password', user_id: p.id }); setSecret({ username: p.username, password: r.password, title: 'Password reset' }); setDrawer('secret'); });

  return html`<div class="console">
    <aside class="side" aria-label="Console">
      <div class="label" style="padding:6px 12px 10px">${isAdmin ? 'Admin' : 'Agent'} console</div>
      ${clubs.map((c) => html`<button class=${curClub?.id === c.id ? 'on' : ''} onClick=${() => { setClub(c.id); setAgent(null); }}>${c.name}</button>`)}
      ${isAdmin && html`<button onClick=${() => open('club')} style="color:#C8F560">+ New club</button>`}
    </aside>
    <main class="cmain">
      <div style="display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:16px">
        <div><div class="label">${isAdmin ? 'Club' : 'Your club'}</div><h1 class="disp" style="margin:6px 0 0;font-size:42px;line-height:1">${curClub?.name || (isAdmin ? 'Create your first club' : 'No club assigned')}</h1></div>
        <div style="display:flex;gap:10px">${isAdmin && html`<button class="btn" onClick=${() => open('club')}>New club</button>`}${curClub && html`<button class="btn primary" onClick=${() => open('create', { role: isAdmin && !agents.length ? 'agent' : 'player' })}>Create account</button>`}</div>
      </div>
      ${err && !drawer && html`<div class="err" role="alert">${err}</div>`}
      ${isAdmin && clubs.length > 0 && html`<section class="cards">${clubs.map((c) => { const n = count(c); return html`<button class=${'ccard' + (curClub?.id === c.id ? ' on' : '')} onClick=${() => { setClub(c.id); setAgent(null); }}>
        <span class="disp" style="font-weight:700;font-size:20px">${c.name}</span>
        <span style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;width:100%">${[['Agents', n.ag], ['Players', n.pl], ['Open bets', n.open]].map(([l, v]) => html`<span><span class="muted" style="display:block;font-size:11px">${l}</span><span class="mono" style="display:block;font-weight:700;font-size:18px">${v}</span></span>`)}</span></button>`; })}</section>`}
      ${curClub && html`<section style="display:flex;flex-wrap:wrap;gap:20px;align-items:flex-start">
        ${isAdmin && html`<div class="panel" style="flex:1 1 240px;max-width:320px"><div class="label" style="padding:16px 18px;border-bottom:1px solid rgba(255,255,255,.06)">Agents in ${curClub.name}</div>
          ${agents.length ? agents.map((a) => html`<button class=${'agent' + (curAgent?.id === a.id ? ' on' : '')} onClick=${() => setAgent(a.id)}><span class="ini">${initials(a.display_name || a.username)}</span><span style="flex:1;min-width:0"><b style="display:block">${a.display_name || a.username}</b><span class="muted" style="font-size:12px">@${a.username} · ${data.people.filter((p) => p.agent_id === a.id).length} players</span></span></button>`) : html`<div class="empty" style="padding:20px">No agents yet. Use “Create account” and choose Agent.</div>`}</div>`}
        <div class="panel" style="flex:3 1 480px;min-width:0">
          <div class="prow bhead"><span>Players · ${curAgent ? curAgent.display_name || curAgent.username : '—'}</span><span style="text-align:right">Balance</span><span class="hide-sm" style="text-align:right">Limit</span><span class="hide-sm" style="text-align:center">Status</span><span style="text-align:right">Actions</span></div>
          ${players.length ? players.map((p) => html`<div class="prow">
            <div style="min-width:0"><div style="font-weight:600">${p.display_name || p.username}</div><div class="mono muted" style="font-size:12px">@${p.username} · ${data.open[p.id] || 0} open</div></div>
            <span class="mono" style="text-align:right;font-weight:700">${money(p.balance)}</span>
            <span class="mono hide-sm" style="text-align:right;color:#B9C2D3">${money(p.bet_limit)}</span>
            <span class=${'tag hide-sm ' + (p.disabled ? 'bad' : 'good')} style="justify-self:center">${p.disabled ? 'Locked' : 'Active'}</span>
            <div style="display:flex;justify-content:flex-end;gap:6px;flex-wrap:wrap">
              <button class="btn sm" onClick=${() => open('balance', { id: p.id, name: p.display_name || p.username, balanceNow: p.balance, bet_limit: String(p.bet_limit), prevLimit: p.bet_limit, amount: '' })}>Balance</button>
              <button class="btn sm" onClick=${() => toggleLock(p)}>${p.disabled ? 'Unlock' : 'Lock'}</button>
              <button class="btn sm" onClick=${() => reset(p)} aria-label=${'Reset password for ' + p.username}>Reset</button>
            </div></div>`) : html`<div class="empty">${curAgent ? 'No players yet.' : 'Add an agent first.'}</div>`}
        </div></section>`}
      ${isAdmin && html`<${Logos} />`}
    </main>

    ${drawer && html`<div class="drawerbg" onClick=${(e) => { if (e.target === e.currentTarget) setDrawer(null); }}><form class="drawer" onSubmit=${submit}>
      <div style="display:flex;align-items:center;justify-content:space-between"><h2 class="disp" style="margin:0;font-size:26px">${secret ? secret.title : { club: 'New club', create: 'Create account', balance: 'Balance & limit', secret: '' }[drawer]}</h2><button type="button" class="btn sm" onClick=${() => setDrawer(null)}>Close</button></div>
      ${secret ? html`<div class="secret"><div class="label">Share these with them privately</div><div>Username: <b class="mono">${secret.username}</b></div><div>Temporary password: <b class="mono">${secret.password}</b></div><div class="muted" style="font-size:12px">Shown once. They can change it from the account menu after signing in.</div></div>
        <button type="button" class="cta" onClick=${() => { navigator.clipboard?.writeText(`LiveLine login\nUsername: ${secret.username}\nPassword: ${secret.password}\n${location.origin}`); toast('Copied'); }}>Copy login</button>`
      : drawer === 'club' ? html`<label class="field">Club name<input value=${form.name || ''} onInput=${set('name')} required maxlength="40" /></label>`
      : drawer === 'create' ? html`
        ${isAdmin && html`<div class="mode" style="width:100%">${[['agent', 'Agent'], ['player', 'Player']].map(([v, l]) => html`<button type="button" style="flex:1" class=${form.role === v ? 'on' : ''} onClick=${() => setForm({ ...form, role: v })}>${l}</button>`)}</div>`}
        <div class="muted" style="font-size:13px">${form.role === 'agent' && isAdmin ? `New agent in ${curClub?.name}` : `New player for ${curAgent ? curAgent.display_name || curAgent.username : '—'} · ${curClub?.name}`}</div>
        <label class="field">Display name<input value=${form.display_name || ''} onInput=${set('display_name')} required maxlength="40" /></label>
        <label class="field">Username<input class="mono" value=${form.username || ''} onInput=${(e) => setForm({ ...form, username: e.target.value.toLowerCase().replace(/[^a-z0-9_.-]/g, '') })} required minlength="3" maxlength="24" autocomplete="off" /></label>
        ${form.role === 'player' && html`<label class="field">Starting balance<input inputmode="decimal" value=${form.balance} onInput=${set('balance')} /></label><label class="field">Max bet<input inputmode="decimal" value=${form.bet_limit} onInput=${set('bet_limit')} /></label>`}
        <p class="muted" style="margin:0;font-size:12px">LiveLine makes a temporary password you hand over once.</p>`
      : html`<div class="secret" style="background:rgba(255,255,255,.04);border-color:rgba(255,255,255,.08)"><div class="muted" style="font-size:12px">Current balance · ${form.name}</div><div class="disp" style="font-weight:700;font-size:32px">${money(form.balanceNow)}</div></div>
        <label class="field">Add or remove (use - to remove)<input class="mono" inputmode="decimal" value=${form.amount} onInput=${set('amount')} placeholder="e.g. 500 or -200" /></label>
        <label class="field">Note<input value=${form.note || ''} onInput=${set('note')} maxlength="80" /></label>
        <label class="field">Max bet<input class="mono" inputmode="decimal" value=${form.bet_limit} onInput=${set('bet_limit')} /></label>`}
      ${err && html`<div class="err" role="alert">${err}</div>`}
      ${!secret && html`<button class="cta" style="margin-top:auto" disabled=${busy}>${busy ? 'Saving…' : drawer === 'create' ? 'Create account' : drawer === 'club' ? 'Create club' : 'Save'}</button>`}
    </form></div>`}
  </div>`;
}

function Logos() {
  const teams = [...new Map([...S.games.values()].flatMap((g) => [[`${g.sport}|${g.away_abbr}`, { sport: g.sport, abbr: g.away_abbr, name: g.away_name }], [`${g.sport}|${g.home_abbr}`, { sport: g.sport, abbr: g.home_abbr, name: g.home_name }]])).values()].sort((a, b) => (a.sport + a.name).localeCompare(b.sport + b.name));
  const [edits, setEdits] = useState({}); const [msg, setMsg] = useState('');
  const save = async (t) => {
    const url = (edits[`${t.sport}|${t.abbr}`] ?? '').trim();
    if (url && !/^https:\/\//.test(url)) return setMsg('Logo links must start with https://');
    const { error } = url ? await sb.from('team_logos').upsert({ sport: t.sport, abbr: t.abbr, url }) : await sb.from('team_logos').delete().match({ sport: t.sport, abbr: t.abbr });
    if (error) return setMsg(error.message); setMsg(''); toast(`${t.abbr} logo saved`); loadLogos();
  };
  return html`<section class="panel"><div class="secthead" style="padding:16px 20px;border-bottom:1px solid rgba(255,255,255,.06)"><h2 class="h2" style="font-size:22px">Team logos</h2><span class="muted" style="font-size:13px">Paste an https image link for each team. Teams without one show their colour badge.</span></div>
    ${msg && html`<div class="err" style="margin:12px 20px 0">${msg}</div>`}
    ${teams.length ? teams.map((t) => { const k = `${t.sport}|${t.abbr}`, cur = S.logos.get(k) || ''; return html`<div class="prow" style="grid-template-columns:44px minmax(0,1fr) minmax(0,2fr) 90px">
      <span class="mini" style="width:36px;height:36px">${cur ? html`<img src=${cur} alt="" referrerpolicy="no-referrer" />` : html`<b style="color:#0A0F02;font-size:11px">${t.abbr}</b>`}</span>
      <div style="min-width:0"><div style="font-weight:600">${t.name}</div><div class="muted mono" style="font-size:12px">${t.sport.toUpperCase()} · ${t.abbr}</div></div>
      <label class="field" style="margin:0"><span class="sr">Logo link for ${t.name}</span><input value=${edits[k] ?? cur} onInput=${(e) => setEdits({ ...edits, [k]: e.target.value })} placeholder="https://…" style="height:40px" /></label>
      <button class="btn sm" onClick=${() => save(t)}>Save</button></div>`; }) : html`<div class="empty">Teams appear here once games are on the board.</div>`}
  </section>`;
}
