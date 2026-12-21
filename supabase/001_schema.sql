-- LiveLine database schema (Supabase / Postgres)
-- Play-money sportsbook: balances are set by admins/agents, no deposits or withdrawals.

-- ===== Sports data (written only by the worker with the service key) =====
create table if not exists public.games (
  id            text primary key,            -- e.g. 'nba:18447123'
  sport         text not null,               -- nba, nfl, nhl, epl, ...
  bdl_id        bigint not null,
  start_time    timestamptz,
  status        text,                        -- scheduled | in_progress | final | ...
  status_text   text,
  period        int,
  clock         text,
  home_name     text, home_abbr text, home_score int,
  away_name     text, away_abbr text, away_score int,
  suspended_until timestamptz,               -- markets locked until this time (set on score change)
  updated_at    timestamptz not null default now()
);
create index if not exists games_sport_status on public.games (sport, status);
create index if not exists games_start on public.games (start_time);

create table if not exists public.odds (
  game_id     text not null references public.games(id) on delete cascade,
  vendor      text not null,                 -- draftkings, fanduel, ...
  market      text not null,                 -- ml | spread | total
  side        text not null,                 -- home | away | over | under
  line        numeric,                       -- spread/total value, null for ml
  price       int  not null,                 -- American odds
  api_updated_at timestamptz,
  seen_at     timestamptz not null default now(),
  primary key (game_id, vendor, market, side)
);

create table if not exists public.odds_history (
  id bigint generated always as identity primary key,
  game_id text not null, vendor text not null, market text not null, side text not null,
  line numeric, price int not null, seen_at timestamptz not null default now()
);
create index if not exists odds_history_game on public.odds_history (game_id, seen_at desc);

create table if not exists public.props (
  game_id   text not null references public.games(id) on delete cascade,
  vendor    text not null,
  player    text not null,
  prop_type text not null,                   -- points, rebounds, ...
  line      numeric not null,
  over_price  int,
  under_price int,
  api_updated_at timestamptz,
  seen_at   timestamptz not null default now(),
  primary key (game_id, vendor, player, prop_type, line)
);

-- The price LiveLine offers: best (or house-chosen) line per market/side across books
create or replace view public.board_odds as
select distinct on (game_id, market, side)
  game_id, market, side, line, price, vendor, seen_at
from public.odds
order by game_id, market, side, seen_at desc;

-- ===== Players, balances, bets =====
create table if not exists public.profiles (
  id         uuid primary key references auth.users(id) on delete cascade,
  username   text unique,
  role       text not null default 'player' check (role in ('player','agent','admin')),
  agent_id   uuid references public.profiles(id),
  balance    numeric(12,2) not null default 0,
  bet_limit  numeric(12,2) not null default 500,
  created_at timestamptz not null default now()
);

create table if not exists public.balance_adjustments (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id),
  by_user uuid references public.profiles(id),
  amount numeric(12,2) not null,
  note text,
  created_at timestamptz not null default now()
);

create table if not exists public.bets (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references public.profiles(id),
  stake       numeric(12,2) not null check (stake > 0),
  price       int not null,                  -- combined American odds at acceptance
  to_win      numeric(12,2) not null,
  status      text not null default 'pending' check (status in ('pending','accepted','rejected','won','lost','push','void')),
  reject_reason text,
  accept_moves text not null default 'better' check (accept_moves in ('none','better','any')),
  placed_at   timestamptz not null default now(),
  decided_at  timestamptz,
  settled_at  timestamptz
);

create table if not exists public.bet_legs (
  id        bigint generated always as identity primary key,
  bet_id    bigint not null references public.bets(id) on delete cascade,
  game_id   text not null references public.games(id),
  market    text not null,
  side      text not null,
  line      numeric,
  price_requested int not null,
  price_accepted  int,
  result    text check (result in ('won','lost','push','void'))
);

-- New sign-ups get a profile
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, username) values (new.id, coalesce(new.raw_user_meta_data->>'username', split_part(new.email,'@',1)));
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

create or replace function public.is_staff() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role in ('agent','admin'));
$$;

-- Place a bet: holds the stake and queues it as 'pending'.
-- The worker decides it after the live delay by re-checking current prices.
create or replace function public.place_bet(legs jsonb, stake numeric, accept_moves text default 'better')
returns bigint language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid(); p public.profiles; bet_id bigint; leg jsonb; dec numeric := 1; pr int; amer int;
begin
  if uid is null then raise exception 'not signed in'; end if;
  select * into p from public.profiles where id = uid for update;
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

-- Staff set balances (no deposits/withdrawals exist)
create or replace function public.adjust_balance(target uuid, amount numeric, note text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'staff only'; end if;
  if exists (select 1 from public.profiles me where me.id = auth.uid() and me.role = 'agent')
     and not exists (select 1 from public.profiles t where t.id = target and t.agent_id = auth.uid()) then
    raise exception 'not your player';
  end if;
  update public.profiles set balance = balance + amount where id = target;
  insert into public.balance_adjustments (user_id, by_user, amount, note) values (target, auth.uid(), amount, note);
end $$;

-- Worker only: accept or reject a pending bet after the live delay
create or replace function public.decide_bet(p_bet bigint, p_accept boolean, p_reason text, p_prices jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare b public.bets; dec numeric := 1; r record;
begin
  select * into b from public.bets where id = p_bet and status = 'pending' for update;
  if not found then return; end if;
  if not p_accept then
    update public.bets set status = 'rejected', reject_reason = p_reason, decided_at = now() where id = p_bet;
    update public.profiles set balance = balance + b.stake where id = b.user_id;
    return;
  end if;
  update public.bet_legs l set price_accepted = coalesce((p_prices->>(l.id::text))::int, l.price_requested) where l.bet_id = p_bet;
  for r in select price_accepted p from public.bet_legs where bet_id = p_bet loop
    dec := dec * case when r.p > 0 then 1 + r.p/100.0 else 1 + 100.0/(-r.p) end;
  end loop;
  update public.bets set status = 'accepted', decided_at = now(),
    price = case when dec >= 2 then round((dec-1)*100) else round(-100/(dec-1)) end,
    to_win = round(stake*(dec-1),2)
  where id = p_bet;
end $$;

-- Worker only: grade legs and pay out. p_results = {"<leg id>":"won|lost|push|void"}
create or replace function public.settle_bet(p_bet bigint, p_results jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare b public.bets; dec numeric := 1; r record; lost boolean := false; live_legs int := 0; payout numeric;
begin
  select * into b from public.bets where id = p_bet and status = 'accepted' for update;
  if not found then return; end if;
  update public.bet_legs l set result = p_results->>(l.id::text) where l.bet_id = p_bet and p_results ? (l.id::text);
  if exists (select 1 from public.bet_legs where bet_id = p_bet and result is null) then return; end if;
  for r in select price_accepted p, result from public.bet_legs where bet_id = p_bet loop
    if r.result = 'lost' then lost := true; end if;
    if r.result = 'won' then live_legs := live_legs + 1; dec := dec * case when r.p > 0 then 1 + r.p/100.0 else 1 + 100.0/(-r.p) end; end if;
  end loop;
  if lost then
    update public.bets set status = 'lost', settled_at = now() where id = p_bet;
  elsif live_legs = 0 then
    update public.bets set status = 'push', settled_at = now() where id = p_bet;
    update public.profiles set balance = balance + b.stake where id = b.user_id;
  else
    payout := round(b.stake * dec, 2);
    update public.bets set status = 'won', settled_at = now(), to_win = payout - b.stake where id = p_bet;
    update public.profiles set balance = balance + payout where id = b.user_id;
  end if;
end $$;
revoke execute on function public.decide_bet(bigint, boolean, text, jsonb) from public, anon, authenticated;
revoke execute on function public.settle_bet(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.decide_bet(bigint, boolean, text, jsonb) to service_role;
grant execute on function public.settle_bet(bigint, jsonb) to service_role;

-- ===== Row level security =====
alter table public.games enable row level security;
alter table public.odds enable row level security;
alter table public.odds_history enable row level security;
alter table public.props enable row level security;
alter table public.profiles enable row level security;
alter table public.balance_adjustments enable row level security;
alter table public.bets enable row level security;
alter table public.bet_legs enable row level security;

drop policy if exists "read games" on public.games;       create policy "read games" on public.games for select using (true);
drop policy if exists "read odds" on public.odds;         create policy "read odds" on public.odds for select using (true);
drop policy if exists "read props" on public.props;       create policy "read props" on public.props for select using (true);
drop policy if exists "read history" on public.odds_history; create policy "read history" on public.odds_history for select using (true);
drop policy if exists "own profile" on public.profiles;   create policy "own profile" on public.profiles for select using (id = auth.uid() or public.is_staff());
drop policy if exists "own adjustments" on public.balance_adjustments; create policy "own adjustments" on public.balance_adjustments for select using (user_id = auth.uid() or public.is_staff());
drop policy if exists "own bets" on public.bets;          create policy "own bets" on public.bets for select using (user_id = auth.uid() or public.is_staff());
drop policy if exists "own legs" on public.bet_legs;      create policy "own legs" on public.bet_legs for select using (exists (select 1 from public.bets b where b.id = bet_id and (b.user_id = auth.uid() or public.is_staff())));
-- No insert/update policies: players change data only through place_bet; staff through adjust_balance; the worker uses the service key.

grant usage on schema public to anon, authenticated;
grant select on public.games, public.odds, public.odds_history, public.props, public.board_odds to anon, authenticated;
grant select on public.profiles, public.balance_adjustments, public.bets, public.bet_legs to authenticated;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
revoke execute on function public.place_bet(jsonb, numeric, text) from public, anon;
revoke execute on function public.adjust_balance(uuid, numeric, text) from public, anon;
grant execute on function public.place_bet(jsonb, numeric, text) to authenticated;
grant execute on function public.adjust_balance(uuid, numeric, text) to authenticated;

-- ===== Realtime: push score/odds/bet changes to browsers =====
do $$ begin
  begin alter publication supabase_realtime add table public.games; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.odds; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.props; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.bets; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.profiles; exception when duplicate_object then null; end;
end $$;
