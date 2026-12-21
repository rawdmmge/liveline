// LiveLine staff-accounts: admins/agents create logins and reset passwords. Invite-only; no public sign-up.
import { createClient } from 'npm:@supabase/supabase-js@2';

const DOMAIN = 'users.liveline.app';
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });
function firstKey(raw?: string) {
  if (!raw) return '';
  try { const v = JSON.parse(raw); return typeof v === 'string' ? v : (Object.values(v)[0] as string) || ''; } catch { return raw; }
}
function tempPassword() {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const b = new Uint32Array(14); crypto.getRandomValues(b);
  return Array.from(b, (x) => a[x % a.length]).join('');
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || firstKey(Deno.env.get('SUPABASE_SECRET_KEYS'));
    if (!service) return json({ error: 'Server key missing' }, 500);
    const admin = createClient(url, service, { auth: { persistSession: false } });
    const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    const { data: { user } } = await admin.auth.getUser(jwt);
    if (!user) return json({ error: 'Not signed in' }, 401);
    const { data: me } = await admin.from('profiles').select('id, role, club_id, disabled').eq('id', user.id).single();
    if (!me || me.disabled || !['admin', 'agent'].includes(me.role)) return json({ error: 'Staff only' }, 403);
    const body = await req.json();

    if (body.action === 'create') {
      const username = String(body.username || '').trim().toLowerCase();
      if (!/^[a-z0-9_.-]{3,24}$/.test(username)) return json({ error: 'Username must be 3–24 letters, numbers, dots, dashes or underscores' }, 400);
      const role = body.role === 'agent' ? 'agent' : 'player';
      let club_id: string | null = body.club_id || null, agent_id: string | null = body.agent_id || null;
      if (me.role === 'agent') {
        if (role !== 'player') return json({ error: 'Agents can only create players' }, 403);
        club_id = me.club_id; agent_id = me.id;
      } else {
        if (!club_id) return json({ error: 'Pick a club first' }, 400);
        const { data: club } = await admin.from('clubs').select('id').eq('id', club_id).single();
        if (!club) return json({ error: 'Club not found' }, 400);
        if (role === 'agent') agent_id = null;
        else {
          if (!agent_id) return json({ error: 'Add an agent to this club first' }, 400);
          const { data: ag } = await admin.from('profiles').select('id, club_id, role').eq('id', agent_id).single();
          if (!ag || ag.role !== 'agent' || ag.club_id !== club_id) return json({ error: 'That agent is not in this club' }, 400);
        }
      }
      const balance = role === 'player' ? Math.max(0, Number(body.balance) || 0) : 0;
      const limit = Math.max(1, Number(body.bet_limit) || 250);
      const password = tempPassword();
      const { data: created, error } = await admin.auth.admin.createUser({
        email: `${username}@${DOMAIN}`, password, email_confirm: true,
        app_metadata: { role, club_id, agent_id, username, display_name: String(body.display_name || username).slice(0, 40), balance },
      });
      if (error) return json({ error: /already/i.test(error.message) ? 'That username is taken' : error.message }, 400);
      await admin.from('profiles').update({ bet_limit: limit }).eq('id', created.user.id);
      if (balance > 0) await admin.from('balance_adjustments').insert({ user_id: created.user.id, by_user: me.id, amount: balance, note: 'Starting balance' });
      return json({ ok: true, username, password });
    }

    if (body.action === 'reset_password') {
      const { data: t } = await admin.from('profiles').select('id, role, agent_id').eq('id', body.user_id).single();
      if (!t) return json({ error: 'Account not found' }, 404);
      if (me.role === 'agent' && t.agent_id !== me.id) return json({ error: 'Not your player' }, 403);
      if (t.role === 'admin' && t.id !== me.id) return json({ error: 'Not allowed' }, 403);
      const password = tempPassword();
      const { error } = await admin.auth.admin.updateUserById(t.id, { password });
      if (error) return json({ error: error.message }, 400);
      return json({ ok: true, password });
    }
    return json({ error: 'Unknown action' }, 400);
  } catch (e) {
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});
