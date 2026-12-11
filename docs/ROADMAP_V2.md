# Roadmap

Where ideas go while v1 runs. **v1.x** = small, safe changes that can ship any time.
**v2** = bigger changes, built and tested away from the live app, released together.
Add to the bottom of a section; note real-night feedback with the date.

## v1.x candidates (small)

- **Practice / test tournament switch** – keeps a tournament out of rankings, Order of Merit and
  planner learning (tests currently count towards rankings and the Order of Merit).
- **Tighten result permissions** – only the match's marker or an admin can change a match's result
  fields (today any member could, outside the app).
- **Dry-run fixes** – whatever the first real nights show (several phones, a board iPad, venue Wi-Fi).
- **Dev tool updates** – vite / vitest (npm audit flags them; development only, not the live app).

## v2 – leagues and accounts

From [LEAGUE_PLAN.md](LEAGUE_PLAN.md) (full detail and the gaps-and-risks review there):

1. **Accounts** – proper logins, roles (organiser, board, player), audit log; admin-only attendance.
2. **Seasons** – many nights, season points, tables, players missing nights, divisions.
3. **Attendance** – attending / not attending / no-show / late / leaving early on the night,
   driving the board caller; later, self check-in from 30 minutes before a player's first match.
4. **Night scheduler** – matches *and marks* per player per night, a coherent night schedule,
   plan → run → repair.
5. **Finale and divisions** – end-of-season knockout, promotion / relegation.

Already done in v1 that v2 builds on: board iPads, collision-proof calling, call clock, walkovers /
voids, arrivals and early leavers, the learning night plan.

## v2 – other ideas

- Lighter Supabase client (≈ 15% smaller first download).
- Drop the unused `darts` table once nothing old reads it.
- Board-iPad presence (which boards have a tablet connected right now).
- Prediction accuracy history across nights.

## Feedback log

- _2026-12-02 – v1.0.0 released._
- _2026-12-11 – v1.5.0: one-off games (double in, bull-up / pick / coin toss), My night, TV planned times and finish, night report._
