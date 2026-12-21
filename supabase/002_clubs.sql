-- LiveLine 002: invite-only accounts, clubs, agents
-- Hierarchy: admin -> clubs -> agents -> players. No public sign-up.
-- Accounts are created server-side (service key) by the admin/agent console; role, club and agent
-- come from app_metadata, which users cannot edit themselves.

create table if not exists public.clubs (
  id         uuid primary key default gen_random_uuid(),
  name       text not null unique,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

alter table public.profiles add column if not exists club_id uuid references public.clubs(id);
alter table public.profiles add column if not exists display_name text;
alter table public.profiles add column if not exists disabled boolean not null default false;

create or replace function public.my_role() returns text language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid();
$$;
create or replace function public.my_club() returns uuid language sql stable security definer set search_path = public as $$
  select club_id from public.profiles where id = auth.uid();
$$;

-- Profiles are created only for accounts made by staff; trust app_metadata only.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, username, display_name, role, club_id, agent_id, balance)
  values (
    new.id,
    coalesce(new.raw_app_meta_data->>'username', split_part(new.email,'@',1)),
    new.raw_app_meta_data->>'display_name',
    coalesce(new.raw_app_meta_data->>'role', 'player'),
    nullif(new.raw_app_meta_data->>'club_id','')::uuid,
    nullif(new.raw_app_meta_data->>'agent_id','')::uuid,
    coalesce((new.raw_app_meta_data->>'balance')::numeric, 0)
  );
  return new;
end $$;

-- Admin: create a club
create or replace function public.create_club(p_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare cid uuid;
begin
  if public.my_role() <> 'admin' then raise exception 'admin only'; end if;
  insert into public.clubs (name, created_by) values (p_name, auth.uid()) returning id into cid;
  return cid;
end $$;

-- Balances: admin can adjust anyone; agents only their own players
create or replace function public.adjust_balance(target uuid, amount numeric, note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare r text := public.my_role();
begin
  if r = 'admin' then null;
  elsif r = 'agent' and exists (select 1 from public.profiles t where t.id = target and t.agent_id = auth.uid() and t.role = 'player') then null;
  else raise exception 'not allowed';
  end if;
  update public.profiles set balance = balance + amount where id = target;
  insert into public.balance_adjustments (user_id, by_user, amount, note) values (target, auth.uid(), amount, note);
end $$;

-- Staff can lock/unlock accounts and set limits within their scope
create or replace function public.set_player(target uuid, p_disabled boolean, p_limit numeric)
returns void language plpgsql security definer set search_path = public as $$
declare r text := public.my_role();
begin
  if not (r = 'admin' or (r = 'agent' and exists (select 1 from public.profiles t where t.id = target and t.agent_id = auth.uid()))) then
    raise exception 'not allowed';
  end if;
  update public.profiles set disabled = coalesce(p_disabled, disabled), bet_limit = coalesce(p_limit, bet_limit) where id = target;
end $$;

-- Disabled accounts can't bet
create or replace function public.place_bet(legs jsonb, stake numeric, accept_moves text default 'better')
returns bigint language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid(); p public.profiles; bet_id bigint; leg jsonb; dec numeric := 1; pr int; amer int;
begin
  if uid is null then raise exception 'not signed in'; end if;
  select * into p from public.profiles where id = uid for update;
  if p.disabled then raise exception 'account locked'; end if;
  if stake <= 0 or stake > p.bet_limit then raise exception 'stake outside your limit'; end if;
  if p.balance < stake then raise exception 'insufficient balance'; end if;
  if jsonb_array_length(legs) < 1 or jsonb_array_length(legs) > 12 then raise exception 'bad number of legs'; end if;
  for leg in select * from jsonb_array_elements(legs) loop
    pr := (leg->>'price')::int;
    dec := dec * case when pr > 0 then 1 + pr/100.0 else 1 + 100.0/(-pr) end;
  end loop;
  amer := case when dec >= 2 then round((dec-1)*100) else round(-100/(dec-1)) end;
  update public.profiles set balance = balance - stake where id = uid;
  insert into public.bets (user_id, stake, price, to_win, accept_moves)
    values (uid, stake, amer, round(stake*(dec-1),2), accept_moves) returning id into bet_id;
  insert into public.bet_legs (bet_id, game_id, market, side, line, price_requested)
    select bet_id, l->>'game_id', l->>'market', l->>'side', nullif(l->>'line','')::numeric, (l->>'price')::int
    from jsonb_array_elements(legs) l;
  return bet_id;
end $$;

-- Who can see whom
alter table public.clubs enable row level security;
drop policy if exists "see clubs" on public.clubs;
create policy "see clubs" on public.clubs for select using (public.my_role() = 'admin' or id = public.my_club());

drop policy if exists "own profile" on public.profiles;
create policy "own profile" on public.profiles for select using (
  id = auth.uid() or public.my_role() = 'admin' or (public.my_role() = 'agent' and agent_id = auth.uid())
);
drop policy if exists "own bets" on public.bets;
create policy "own bets" on public.bets for select using (
  user_id = auth.uid() or public.my_role() = 'admin'
  or (public.my_role() = 'agent' and exists (select 1 from public.profiles t where t.id = user_id and t.agent_id = auth.uid()))
);
drop policy if exists "own adjustments" on public.balance_adjustments;
create policy "own adjustments" on public.balance_adjustments for select using (
  user_id = auth.uid() or public.my_role() = 'admin'
  or (public.my_role() = 'agent' and exists (select 1 from public.profiles t where t.id = user_id and t.agent_id = auth.uid()))
);
drop policy if exists "own legs" on public.bet_legs;
create policy "own legs" on public.bet_legs for select using (exists (select 1 from public.bets b where b.id = bet_id));

grant select on public.clubs to authenticated;
revoke execute on function public.create_club(text) from public, anon;
revoke execute on function public.set_player(uuid, boolean, numeric) from public, anon;
revoke execute on function public.place_bet(jsonb, numeric, text) from public, anon;
revoke execute on function public.adjust_balance(uuid, numeric, text) from public, anon;
grant execute on function public.create_club(text) to authenticated;
grant execute on function public.set_player(uuid, boolean, numeric) to authenticated;
grant execute on function public.place_bet(jsonb, numeric, text) to authenticated;
grant execute on function public.adjust_balance(uuid, numeric, text) to authenticated;
