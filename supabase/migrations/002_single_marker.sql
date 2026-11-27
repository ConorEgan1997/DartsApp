-- One marker per match.
-- The device that claims a match is the only one that can enter or change its scores.
-- Admins can take over. Anyone can take over a match whose marker has been silent for 2 minutes
-- (phone died, browser closed). Run after 001_init.sql.

alter table public.matches add column if not exists marker_id uuid;
alter table public.matches add column if not exists marker_name text;
alter table public.matches add column if not exists marker_seen_at timestamptz;

create or replace function public.is_marker(m uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from matches where id = m and marker_id = auth.uid());
$$;

-- claim (or keep alive) the marking of a match
create or replace function public.claim_match(p_match uuid, p_name text default null, p_force boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare mm matches;
begin
  select * into mm from matches where id = p_match for update;
  if mm.id is null then raise exception 'Match not found'; end if;
  if not is_member(mm.tournament_id) then raise exception 'Join the tournament first'; end if;
  if mm.marker_id is not null and mm.marker_id <> auth.uid()
     and coalesce(mm.marker_seen_at, 'epoch') > now() - interval '2 minutes'
     and not (p_force and is_admin(mm.tournament_id)) then
    raise exception 'This match is already being marked by %', coalesce(mm.marker_name, 'another device');
  end if;
  update matches set marker_id = auth.uid(), marker_name = coalesce(nullif(trim(p_name), ''), marker_name, 'Marker'), marker_seen_at = now()
   where id = p_match returning * into mm;
  return jsonb_build_object('marker_id', mm.marker_id, 'marker_name', mm.marker_name, 'marker_seen_at', mm.marker_seen_at);
end $$;

create or replace function public.release_match(p_match uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update matches set marker_id = null, marker_name = null, marker_seen_at = null
   where id = p_match and (marker_id = auth.uid() or is_admin(tournament_id));
end $$;

grant execute on function public.claim_match(uuid, text, boolean) to authenticated;
grant execute on function public.release_match(uuid) to authenticated;

-- visits and leg starters: only the match's marker (or an admin) may write
do $$
declare tbl text;
begin
  foreach tbl in array array['legs','visits'] loop
    execute format('drop policy if exists %1$s_write on public.%1$s', tbl);
    execute format('create policy %1$s_write on public.%1$s for all to authenticated using (is_marker(match_id) or is_admin(tournament_id)) with check (is_marker(match_id) or is_admin(tournament_id))', tbl);
  end loop;
end $$;

-- marker columns only change through the RPCs; bull-up only by the marker or an admin
-- not SECURITY DEFINER: current_user must be the caller's role ('authenticated' for app users,
-- the function owner when the change comes from claim_match / release_match)
create or replace function public.guard_match_update() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user in ('authenticated', 'anon') then
    if (new.marker_id, new.marker_name, new.marker_seen_at) is distinct from (old.marker_id, old.marker_name, old.marker_seen_at) then
      raise exception 'Use claim_match to change the marker';
    end if;
    if (new.bull_up_winner_id, new.bull_up_skipped) is distinct from (old.bull_up_winner_id, old.bull_up_skipped)
       and old.marker_id is distinct from auth.uid() and not is_admin(old.tournament_id) then
      raise exception 'Only the marker can record the bull-up';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists matches_guard on public.matches;
create trigger matches_guard before update on public.matches for each row execute function public.guard_match_update();
