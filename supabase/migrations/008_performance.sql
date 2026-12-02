-- Performance and database size. Run after 007. Safe to run more than once. Same rules as before,
-- just cheaper to check:
--  1. Reading a tournament checks membership once per request instead of once per row
--     (a 2,500-visit download ran the check 2,500 times, plus the write checks below).
--  2. Write rules are split per action, so plain reads don't also run the marker/admin checks.
--  3. The darts table was a second copy of visits.darts (filled by a trigger, never read by the app).
--     It's emptied and no longer filled – the darts are still in every visit, nothing is lost.
--  4. Live updates don't need the old version of each row, so the database logs less per change.

create or replace function public.my_tournaments() returns setof uuid
language sql stable security definer set search_path = public as $$
  select tournament_id from members where user_id = auth.uid();
$$;
revoke execute on function public.my_tournaments() from public, anon;
grant execute on function public.my_tournaments() to authenticated;

do $$
declare tbl text;
begin
  -- reads
  drop policy if exists t_read on public.tournaments;
  create policy t_read on public.tournaments for select to authenticated using (id in (select my_tournaments()));
  foreach tbl in array array['groups','tournament_players','matches','legs','visits'] loop
    execute format('drop policy if exists %1$s_read on public.%1$s', tbl);
    execute format('create policy %1$s_read on public.%1$s for select to authenticated using (tournament_id in (select my_tournaments()))', tbl);
  end loop;

  -- groups, entrants: admins change them (was one "for all" rule)
  foreach tbl in array array['groups','tournament_players'] loop
    execute format('drop policy if exists %1$s_write on public.%1$s', tbl);
    execute format('drop policy if exists %1$s_ins on public.%1$s', tbl);
    execute format('drop policy if exists %1$s_upd on public.%1$s', tbl);
    execute format('drop policy if exists %1$s_del on public.%1$s', tbl);
    execute format('create policy %1$s_ins on public.%1$s for insert to authenticated with check (is_admin(tournament_id))', tbl);
    execute format('create policy %1$s_upd on public.%1$s for update to authenticated using (is_admin(tournament_id)) with check (is_admin(tournament_id))', tbl);
    execute format('create policy %1$s_del on public.%1$s for delete to authenticated using (is_admin(tournament_id))', tbl);
  end loop;

  -- visits, leg starters: the match's marker or an admin
  foreach tbl in array array['legs','visits'] loop
    execute format('drop policy if exists %1$s_write on public.%1$s', tbl);
    execute format('drop policy if exists %1$s_ins on public.%1$s', tbl);
    execute format('drop policy if exists %1$s_upd on public.%1$s', tbl);
    execute format('drop policy if exists %1$s_del on public.%1$s', tbl);
    execute format('create policy %1$s_ins on public.%1$s for insert to authenticated with check (is_marker(match_id) or is_admin(tournament_id))', tbl);
    execute format('create policy %1$s_upd on public.%1$s for update to authenticated using (is_marker(match_id) or is_admin(tournament_id)) with check (is_marker(match_id) or is_admin(tournament_id))', tbl);
    execute format('create policy %1$s_del on public.%1$s for delete to authenticated using (is_marker(match_id) or is_admin(tournament_id))', tbl);
  end loop;
end $$;

-- the duplicate darts table: stop filling it and free the space (visits.darts keeps every dart)
drop trigger if exists visits_sync_darts on public.visits;
truncate table public.darts;

-- live updates only need the new row
alter table public.tournaments replica identity default;
alter table public.groups replica identity default;
alter table public.tournament_players replica identity default;
alter table public.matches replica identity default;
alter table public.legs replica identity default;
alter table public.visits replica identity default;

-- the visits download is ordered by id within a tournament
create index if not exists visits_tournament_id on public.visits(tournament_id, id);
drop index if exists public.visits_tournament; -- covered by the index above

-- indexes for the lookups the app makes on every request
create index if not exists members_user on public.members(user_id);            -- "which tournaments am I in" (every read)
create index if not exists groups_tournament on public.groups(tournament_id);    -- loading a tournament
create index if not exists legs_tournament on public.legs(tournament_id);        -- loading a tournament
create index if not exists matches_group on public.matches(group_id);            -- removing a group
create index if not exists tp_group on public.tournament_players(group_id);      -- removing a group
