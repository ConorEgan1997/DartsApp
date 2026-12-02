-- Collision-proof board calls, call times, walkovers and voids. Run after 006. Safe to run more than once.

alter table public.matches add column if not exists called_at timestamptz;
alter table public.matches add column if not exists result_type text not null default 'played';
do $$ begin
  alter table public.matches add constraint matches_result_type_check check (result_type in ('played', 'walkover', 'void'));
exception when duplicate_object then null; end $$;

-- Put a match on a board. Every device calls through here, one at a time per tournament, so two
-- devices finishing at the same moment can't call the same match, double-book a board or a player.
-- p_force (a person choosing the match by hand) skips the "board / players busy" checks.
-- Returns 'ok', or why not: 'gone' | 'taken' | 'board_busy' | 'player_busy'.
create or replace function public.call_match(p_match uuid, p_board text, p_marker uuid default null, p_force boolean default false)
returns text language plpgsql security definer set search_path = public as $$
declare mm matches; tid uuid; mk uuid := p_marker;
begin
  select tournament_id into tid from matches where id = p_match;
  if tid is null then return 'gone'; end if;
  if not is_member(tid) then raise exception 'Join the tournament first'; end if;
  perform 1 from tournaments where id = tid for update; -- one call at a time per tournament
  select * into mm from matches where id = p_match for update;
  if mm.status <> 'pending' or mm.bull_up_winner_id is not null or mm.bull_up_skipped
     or mm.player1_id is null or mm.player2_id is null then return 'taken'; end if;
  if not p_force then
    if mm.board is not null then return 'taken'; end if;
    if exists (select 1 from matches x where x.tournament_id = mm.tournament_id and x.id <> mm.id and x.board = p_board
               and x.player1_id is not null and x.player2_id is not null and (x.status = 'live' or (x.status = 'pending' and x.board is not null))) then
      return 'board_busy'; end if;
    if exists (select 1 from matches x where x.tournament_id = mm.tournament_id and x.id <> mm.id
               and x.player1_id is not null and x.player2_id is not null and (x.status = 'live' or (x.status = 'pending' and x.board is not null))
               and (x.player1_id in (mm.player1_id, mm.player2_id) or x.player2_id in (mm.player1_id, mm.player2_id)
                    or x.marker_player_id in (mm.player1_id, mm.player2_id))) then
      return 'player_busy'; end if;
    if mk is not null and exists (select 1 from matches x where x.tournament_id = mm.tournament_id and x.id <> mm.id
               and x.player1_id is not null and x.player2_id is not null and (x.status = 'live' or (x.status = 'pending' and x.board is not null))
               and (x.player1_id = mk or x.player2_id = mk or x.marker_player_id = mk)) then
      mk := null; -- marker got busy elsewhere: call the match anyway, nobody asked to mark
    end if;
  end if;
  update matches set board = p_board, marker_player_id = mk, called_at = now() where id = p_match;
  return 'ok';
end $$;
revoke execute on function public.call_match(uuid, text, uuid, boolean) from public, anon;
grant execute on function public.call_match(uuid, text, uuid, boolean) to authenticated;

-- walkovers and voids are admin decisions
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
    if new.result_type is distinct from old.result_type and not is_admin(old.tournament_id) then
      raise exception 'Only an admin can award a walkover or void a match';
    end if;
  end if;
  return new;
end $$;

-- rankings feed: say how each result came about (walkovers and voids don't move ratings)
create or replace function public.results_feed()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'tournaments', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'status', t.status, 'winner_id', t.winner_id, 'created_at', t.created_at)) from tournaments t), '[]'::jsonb),
    'matches', coalesce((select jsonb_agg(jsonb_build_object(
        'id', m.id, 'tournament_id', m.tournament_id, 'stage', m.stage, 'round', m.round, 'round_index', m.round_index, 'slot', m.slot,
        'player1_id', m.player1_id, 'player2_id', m.player2_id, 'winner_id', m.winner_id, 'p1_legs', m.p1_legs, 'p2_legs', m.p2_legs,
        'status', m.status, 'completed_at', m.completed_at, 'best_of', m.best_of, 'order_no', m.order_no, 'result_type', m.result_type,
        'handicap', coalesce((t.config->'handicaps') ? m.player1_id::text or (t.config->'handicaps') ? m.player2_id::text, false)))
      from matches m join tournaments t on t.id = m.tournament_id
      where m.status = 'complete' and m.player1_id is not null and m.player2_id is not null), '[]'::jsonb),
    'players', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name)) from players p), '[]'::jsonb)
  );
$$;
revoke execute on function public.results_feed() from public, anon;
grant execute on function public.results_feed() to authenticated;
