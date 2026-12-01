-- Usage numbers for early warnings (GitHub job + Admin page). Sizes and counts only – no personal data.
-- Run after 005. Safe to run more than once.
create or replace function public.usage_stats()
returns jsonb language sql stable security definer set search_path = public, auth as $$
  select jsonb_build_object(
    'db_bytes', pg_database_size(current_database()),
    'rows', jsonb_build_object(
      'tournaments', (select count(*) from tournaments),
      'players', (select count(*) from players),
      'matches', (select count(*) from matches),
      'visits', (select count(*) from visits),
      'darts', (select count(*) from darts)),
    -- monthly active users = accounts (incl. anonymous devices) that signed in this calendar month
    'mau', (select count(*) from auth.users where last_sign_in_at >= date_trunc('month', now())),
    'users_total', (select count(*) from auth.users),
    'checked_at', now()
  );
$$;
revoke execute on function public.usage_stats() from public, anon;
grant execute on function public.usage_stats() to authenticated;
