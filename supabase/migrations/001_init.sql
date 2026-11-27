-- Oche darts: schema, row-level security and tournament-code access.
-- Run this once in the Supabase SQL editor (or `supabase db push`).
-- Access model:
--   * every visitor gets a Supabase anonymous session (no sign-up)
--   * entering a tournament code joins it as a SCORER (view + score matches)
--   * entering the admin PIN as well upgrades to ADMIN (setup, edits, resets)

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------- tables
create table if not exists public.players (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);

create table if not exists public.tournaments (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  code text not null unique,
  status text not null default 'setup' check (status in ('setup','groups','knockout','complete')),
  config jsonb not null,
  winner_id uuid references public.players(id),
  created_at timestamptz not null default now()
);

-- kept apart so the PIN hash is never readable through the API
create table if not exists public.tournament_secrets (
  tournament_id uuid primary key references public.tournaments(id) on delete cascade,
  admin_pin_hash text not null
);

create table if not exists public.members (
  tournament_id uuid not null references public.tournaments(id) on delete cascade,
  user_id uuid not null,
  role text not null check (role in ('scorer','admin')),
  joined_at timestamptz not null default now(),
  primary key (tournament_id, user_id)
);

create table if not exists public.groups (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournaments(id) on delete cascade,
  name text not null,
  position int not null default 0
);

create table if not exists public.tournament_players (
  tournament_id uuid not null references public.tournaments(id) on delete cascade,
  player_id uuid not null references public.players(id),
  seed int not null default 0,
  group_id uuid references public.groups(id) on delete set null,
  group_pos int not null default 0,
  primary key (tournament_id, player_id)   -- a player can only be in one group
);

create table if not exists public.matches (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournaments(id) on delete cascade,
  stage text not null check (stage in ('group','ko','plate')),
  round text not null,
  round_index int not null default 0,
  slot int not null default 0,
  group_id uuid references public.groups(id) on delete cascade,
  player1_id uuid references public.players(id),
  player2_id uuid references public.players(id),
  best_of int not null check (best_of > 0 and best_of % 2 = 1),
  status text not null default 'pending' check (status in ('pending','live','complete')),
  bull_up_winner_id uuid references public.players(id),
  bull_up_skipped boolean not null default false,
  winner_id uuid references public.players(id),
  p1_legs int not null default 0,
  p2_legs int not null default 0,
  board text,
  order_no int not null default 0,
  started_at timestamptz,
  completed_at timestamptz
);
create index if not exists matches_tournament on public.matches(tournament_id);
create index if not exists matches_p1 on public.matches(player1_id);
create index if not exists matches_p2 on public.matches(player2_id);

-- a leg row is only written when a deciding-leg bull-up sets the starter;
-- otherwise starters follow the match bull-up and the alternation rule
create table if not exists public.legs (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public.matches(id) on delete cascade,
  tournament_id uuid not null references public.tournaments(id) on delete cascade,
  leg_no int not null,
  starter_id uuid not null references public.players(id),
  unique (match_id, leg_no)
);

create table if not exists public.visits (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public.matches(id) on delete cascade,
  tournament_id uuid not null references public.tournaments(id) on delete cascade,
  leg_no int not null,
  seq int not null,
  player_id uuid not null references public.players(id),
  darts jsonb,                         -- [{s:20,m:3}, ...] when entered dart by dart
  total int not null default 0,        -- visit total when entered as a total
  darts_used int not null default 3,   -- darts used on a total-entry checkout
  dbl_attempts int not null default 0, -- darts at a double (total-entry)
  bust boolean not null default false, -- bust declared on total entry
  created_at timestamptz not null default now(),
  unique (match_id, leg_no, seq)
);
create index if not exists visits_tournament on public.visits(tournament_id);
create index if not exists visits_player on public.visits(player_id);

-- individual darts, maintained automatically from visits.darts
create table if not exists public.darts (
  id bigint generated always as identity primary key,
  visit_id uuid not null references public.visits(id) on delete cascade,
  tournament_id uuid not null,
  idx int not null,
  segment int not null,
  multiplier int not null,
  value int not null
);
create index if not exists darts_visit on public.darts(visit_id);

create or replace function public.sync_darts() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from darts where visit_id = new.id;
  if new.darts is not null then
    insert into darts (visit_id, tournament_id, idx, segment, multiplier, value)
    select new.id, new.tournament_id, (d.ord - 1)::int, (d.v->>'s')::int, (d.v->>'m')::int,
           case when (d.v->>'s')::int = 0 then 0 else (d.v->>'s')::int * (d.v->>'m')::int end
    from jsonb_array_elements(new.darts) with ordinality as d(v, ord);
  end if;
  return new;
end $$;
drop trigger if exists visits_sync_darts on public.visits;
create trigger visits_sync_darts after insert or update of darts on public.visits
  for each row execute function public.sync_darts();

-- ---------------------------------------------------------------- helpers
create or replace function public.is_member(t uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from members where tournament_id = t and user_id = auth.uid());
$$;

create or replace function public.is_admin(t uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from members where tournament_id = t and user_id = auth.uid() and role = 'admin');
$$;

create or replace function public.new_code() returns text
language plpgsql volatile set search_path = public as $$
declare alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; c text; i int;
begin
  loop
    c := '';
    for i in 1..6 loop c := c || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1); end loop;
    exit when not exists (select 1 from tournaments where code = c);
  end loop;
  return c;
end $$;

-- ---------------------------------------------------------------- RPCs
create or replace function public.create_tournament(p_name text, p_pin text, p_config jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare t tournaments;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if length(coalesce(p_pin, '')) < 4 then raise exception 'Admin PIN must be at least 4 characters'; end if;
  insert into tournaments (name, code, config) values (trim(p_name), new_code(), p_config) returning * into t;
  insert into tournament_secrets values (t.id, crypt(p_pin, gen_salt('bf')));
  insert into members (tournament_id, user_id, role) values (t.id, auth.uid(), 'admin');
  return jsonb_build_object('id', t.id, 'code', t.code, 'role', 'admin');
end $$;

create or replace function public.join_tournament(p_code text, p_pin text default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare t tournaments; r text := 'scorer'; ok boolean;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select * into t from tournaments where code = upper(trim(p_code));
  if t.id is null then raise exception 'No tournament with that code'; end if;
  if coalesce(p_pin, '') <> '' then
    select admin_pin_hash = crypt(p_pin, admin_pin_hash) into ok from tournament_secrets where tournament_id = t.id;
    if not coalesce(ok, false) then raise exception 'Wrong admin PIN'; end if;
    r := 'admin';
  end if;
  insert into members (tournament_id, user_id, role) values (t.id, auth.uid(), r)
  on conflict (tournament_id, user_id) do update
    set role = case when members.role = 'admin' then 'admin' else excluded.role end;
  return jsonb_build_object('id', t.id, 'code', t.code, 'role', (select role from members where tournament_id = t.id and user_id = auth.uid()));
end $$;

create or replace function public.set_admin_pin(p_tournament uuid, p_pin text)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if not is_admin(p_tournament) then raise exception 'admin only'; end if;
  if length(coalesce(p_pin, '')) < 4 then raise exception 'PIN too short'; end if;
  update tournament_secrets set admin_pin_hash = crypt(p_pin, gen_salt('bf')) where tournament_id = p_tournament;
end $$;

-- career data for one player across every tournament (for profiles); stats are computed client-side
create or replace function public.player_career(p_player uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  with ms as (select * from matches where player1_id = p_player or player2_id = p_player)
  select jsonb_build_object(
    'tournaments', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'status', t.status, 'config', t.config, 'winner_id', t.winner_id, 'created_at', t.created_at))
                     from tournaments t where t.id in (select tournament_id from tournament_players where player_id = p_player)), '[]'::jsonb),
    'matches', coalesce((select jsonb_agg(to_jsonb(ms)) from ms), '[]'::jsonb),
    'legs', coalesce((select jsonb_agg(to_jsonb(l)) from legs l where l.match_id in (select id from ms)), '[]'::jsonb),
    'visits', coalesce((select jsonb_agg(to_jsonb(v) - 'created_at') from visits v where v.match_id in (select id from ms)), '[]'::jsonb)
  );
$$;

grant execute on function public.create_tournament(text, text, jsonb) to authenticated;
grant execute on function public.join_tournament(text, text) to authenticated;
grant execute on function public.set_admin_pin(uuid, text) to authenticated;
grant execute on function public.player_career(uuid) to authenticated;
revoke execute on function public.new_code() from public;

-- ---------------------------------------------------------------- RLS
alter table public.players enable row level security;
alter table public.tournaments enable row level security;
alter table public.tournament_secrets enable row level security;
alter table public.members enable row level security;
alter table public.groups enable row level security;
alter table public.tournament_players enable row level security;
alter table public.matches enable row level security;
alter table public.legs enable row level security;
alter table public.visits enable row level security;
alter table public.darts enable row level security;

drop policy if exists players_read on public.players;
create policy players_read on public.players for select to authenticated using (true);
drop policy if exists players_insert on public.players;
create policy players_insert on public.players for insert to authenticated with check (true);
drop policy if exists players_update on public.players;
create policy players_update on public.players for update to authenticated using (
  created_by = auth.uid() or exists (select 1 from tournament_players tp where tp.player_id = players.id and is_admin(tp.tournament_id))
);

drop policy if exists t_read on public.tournaments;
create policy t_read on public.tournaments for select to authenticated using (is_member(id));
drop policy if exists t_update on public.tournaments;
create policy t_update on public.tournaments for update to authenticated using (is_member(id)) with check (is_member(id));
drop policy if exists t_delete on public.tournaments;
create policy t_delete on public.tournaments for delete to authenticated using (is_admin(id));
-- scorers may update the tournament row only to mark progress (status/winner) – enforced by trigger below

drop policy if exists m_read on public.members;
create policy m_read on public.members for select to authenticated using (user_id = auth.uid());

do $$
declare tbl text;
begin
  foreach tbl in array array['groups','tournament_players'] loop
    execute format('drop policy if exists %1$s_read on public.%1$s', tbl);
    execute format('create policy %1$s_read on public.%1$s for select to authenticated using (is_member(tournament_id))', tbl);
    execute format('drop policy if exists %1$s_write on public.%1$s', tbl);
    execute format('create policy %1$s_write on public.%1$s for all to authenticated using (is_admin(tournament_id)) with check (is_admin(tournament_id))', tbl);
  end loop;
  -- matches: admins create/delete; scorers update (bull-up, results, bracket progression)
  drop policy if exists matches_read on public.matches;
  create policy matches_read on public.matches for select to authenticated using (is_member(tournament_id));
  drop policy if exists matches_insert on public.matches;
  create policy matches_insert on public.matches for insert to authenticated with check (is_admin(tournament_id));
  drop policy if exists matches_update on public.matches;
  create policy matches_update on public.matches for update to authenticated using (is_member(tournament_id)) with check (is_member(tournament_id));
  drop policy if exists matches_delete on public.matches;
  create policy matches_delete on public.matches for delete to authenticated using (is_admin(tournament_id));
  foreach tbl in array array['legs','visits'] loop
    execute format('drop policy if exists %1$s_read on public.%1$s', tbl);
    execute format('create policy %1$s_read on public.%1$s for select to authenticated using (is_member(tournament_id))', tbl);
    execute format('drop policy if exists %1$s_write on public.%1$s', tbl);
    execute format('create policy %1$s_write on public.%1$s for all to authenticated using (is_member(tournament_id)) with check (is_member(tournament_id))', tbl);
  end loop;
  drop policy if exists darts_read on public.darts;
  create policy darts_read on public.darts for select to authenticated using (is_member(tournament_id));
end $$;

-- Scorers can only touch status / winner on the tournament row; everything else needs admin.
create or replace function public.guard_tournament_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin(old.id) and (new.name is distinct from old.name or new.config is distinct from old.config or new.code is distinct from old.code) then
    raise exception 'admin only';
  end if;
  new.code := old.code;
  return new;
end $$;
drop trigger if exists tournaments_guard on public.tournaments;
create trigger tournaments_guard before update on public.tournaments for each row execute function public.guard_tournament_update();

-- ---------------------------------------------------------------- realtime
alter table public.tournaments replica identity full;
alter table public.groups replica identity full;
alter table public.tournament_players replica identity full;
alter table public.matches replica identity full;
alter table public.legs replica identity full;
alter table public.visits replica identity full;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.tournaments, public.groups, public.tournament_players, public.matches, public.legs, public.visits;
    exception when duplicate_object then null; end;
  end if;
end $$;
