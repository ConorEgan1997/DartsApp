-- Table/function access for the app's signed-in (anonymous) users.
-- Newer Supabase projects don't grant this automatically. Row-level security still decides
-- which rows each person can see or change (tournament code, admin PIN, one marker per match).

grant usage on schema public to anon, authenticated;
grant usage on schema extensions to authenticated;

grant select, insert, update, delete on
  public.players, public.tournaments, public.members, public.groups, public.tournament_players,
  public.matches, public.legs, public.visits, public.darts
to authenticated;
-- the admin PIN hash stays unreachable
revoke all on public.tournament_secrets from anon, authenticated;

grant usage, select on all sequences in schema public to authenticated;

grant execute on function public.is_member(uuid), public.is_admin(uuid), public.is_marker(uuid) to authenticated;
grant execute on function public.create_tournament(text, text, jsonb), public.join_tournament(text, text),
  public.set_admin_pin(uuid, text), public.player_career(uuid),
  public.claim_match(uuid, text, boolean), public.release_match(uuid) to authenticated;
