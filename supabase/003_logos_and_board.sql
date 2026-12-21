-- LiveLine 003: team logos (admin-managed) + stable board price (preferred book, no vendor hopping)
create table if not exists public.team_logos (
  sport text not null,
  abbr  text not null,
  url   text not null check (url ~ '^https://'),
  updated_at timestamptz not null default now(),
  primary key (sport, abbr)
);
alter table public.team_logos enable row level security;
drop policy if exists "read logos" on public.team_logos;
create policy "read logos" on public.team_logos for select using (true);
drop policy if exists "admin logos" on public.team_logos;
create policy "admin logos" on public.team_logos for all using (public.my_role() = 'admin') with check (public.my_role() = 'admin');
grant select on public.team_logos to anon, authenticated;
grant insert, update, delete on public.team_logos to authenticated;

create or replace view public.board_odds as
select distinct on (game_id, market, side)
  game_id, market, side, line, price, vendor, seen_at
from public.odds
order by game_id, market, side,
  case lower(vendor) when 'draftkings' then 0 when 'fanduel' then 1 when 'caesars' then 2 when 'betmgm' then 3 when 'fanatics' then 4 when 'betrivers' then 5 when 'espnbet' then 6 when 'bet365' then 7 when 'ballybet' then 8 when 'betparx' then 9 when 'rebet' then 10 when 'betway' then 11 else 99 end,
  seen_at desc;
