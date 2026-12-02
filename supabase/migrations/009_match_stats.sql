-- Match summaries for the night planner's predictions (one small row per player per finished match).
-- Written by the device that marked the match (or an admin rebuilding from past matches). Holds numbers
-- only – no names, codes or individual darts. Run after 008. Safe to run more than once.

create table if not exists public.match_stats (
  match_id uuid not null references public.matches(id) on delete cascade,
  player_id uuid not null references public.players(id) on delete cascade,
  tournament_id uuid not null references public.tournaments(id) on delete cascade,
  opponent_id uuid not null,
  completed_at timestamptz not null,
  best_of int not null,
  valid boolean not null,            -- counts for learning: played, 501 double out, no handicap
  legs_won int not null, legs_lost int not null,
  darts_won int not null, darts_lost int not null, conceded_darts int not null,
  points int not null, darts int not null, co_hits int not null, co_att int not null, visits int not null,
  duration_s int, changeover_s int,
  primary key (match_id, player_id)
);
create index if not exists match_stats_player on public.match_stats(player_id, completed_at desc);
alter table public.match_stats enable row level security;
drop policy if exists match_stats_read on public.match_stats;
create policy match_stats_read on public.match_stats for select to authenticated using (true);
grant select on public.match_stats to authenticated;

-- Replace the summaries of the given matches. Allowed for members of the match's tournament, or for a
-- finished tournament (so an admin can rebuild history). Only finished matches can have summaries.
create or replace function public.save_match_stats(p_matches uuid[], p_rows jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare mid uuid; t tournaments; m matches; n int := 0;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  foreach mid in array p_matches loop
    select * into m from matches where id = mid;
    if m.id is null then continue; end if;
    select * into t from tournaments where id = m.tournament_id;
    if not (is_member(t.id) or t.status = 'complete') then raise exception 'Not allowed for this tournament'; end if;
    delete from match_stats where match_id = mid;
    if m.status <> 'complete' then continue; end if;
    insert into match_stats (match_id, player_id, tournament_id, opponent_id, completed_at, best_of, valid, legs_won, legs_lost,
                             darts_won, darts_lost, conceded_darts, points, darts, co_hits, co_att, visits, duration_s, changeover_s)
    select mid, (r->>'player_id')::uuid, m.tournament_id, (r->>'opponent_id')::uuid, coalesce((r->>'completed_at')::timestamptz, m.completed_at, now()),
           m.best_of, coalesce((r->>'valid')::boolean, false), (r->>'legs_won')::int, (r->>'legs_lost')::int,
           (r->>'darts_won')::int, (r->>'darts_lost')::int, (r->>'conceded_darts')::int, (r->>'points')::int, (r->>'darts')::int,
           (r->>'co_hits')::int, (r->>'co_att')::int, (r->>'visits')::int, (r->>'duration_s')::int, (r->>'changeover_s')::int
    from jsonb_array_elements(p_rows) r
    where (r->>'match_id')::uuid = mid and (r->>'player_id')::uuid in (m.player1_id, m.player2_id);
    get diagnostics n = row_count;
  end loop;
  return n;
end $$;
revoke execute on function public.save_match_stats(uuid[], jsonb) from public, anon;
grant execute on function public.save_match_stats(uuid[], jsonb) to authenticated;
