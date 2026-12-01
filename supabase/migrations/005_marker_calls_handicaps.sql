-- Board caller markers + handicap-aware rankings. Run after 004. Safe to run more than once.

-- the player the board caller asked to mark a match
alter table public.matches add column if not exists marker_player_id uuid references public.players(id);

-- results feed now says which matches were played with a handicap (left out of ratings)
create or replace function public.results_feed()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'tournaments', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'status', t.status, 'winner_id', t.winner_id, 'created_at', t.created_at)) from tournaments t), '[]'::jsonb),
    'matches', coalesce((select jsonb_agg(jsonb_build_object(
        'id', m.id, 'tournament_id', m.tournament_id, 'stage', m.stage, 'round', m.round, 'round_index', m.round_index, 'slot', m.slot,
        'player1_id', m.player1_id, 'player2_id', m.player2_id, 'winner_id', m.winner_id, 'p1_legs', m.p1_legs, 'p2_legs', m.p2_legs,
        'status', m.status, 'completed_at', m.completed_at, 'best_of', m.best_of, 'order_no', m.order_no,
        'handicap', coalesce((t.config->'handicaps') ? m.player1_id::text or (t.config->'handicaps') ? m.player2_id::text, false)))
      from matches m join tournaments t on t.id = m.tournament_id
      where m.status = 'complete' and m.player1_id is not null and m.player2_id is not null), '[]'::jsonb),
    'players', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name)) from players p), '[]'::jsonb)
  );
$$;
revoke execute on function public.results_feed() from public, anon;
grant execute on function public.results_feed() to authenticated;
