# Oche – darts tournaments & live 501 scoring

A free, mobile-first web app for running private darts tournaments with friends:
group stage → knockout, real dart-by-dart 501 scoring, bull-up before every match,
automatic league tables, brackets and player statistics.

## How access works

- **Organiser** creates a tournament and sets an **admin PIN**. The app gives a 6-character **tournament code** (e.g. `K7M2QX`).
- **Everyone else** enters the code on the home page (or opens the share link `…/#/join/CODE`). With the code they can **view everything and score matches** from their own phone. No accounts or sign-up.
- Entering the code **plus the admin PIN** on any device gives admin rights (groups, fixtures, boards, resets, overrides).
- **One marker per match.** The first phone to tap *Start marking* on a match is its only scorer; every other phone sees it live, read-only ("Being marked by Conor"). The lock is enforced by the database, not just the screen. The marker can *hand over* from the Visits menu; if the marker's phone goes silent for 2 minutes anyone can pick the match up; an admin can take over at any time.

## Features

- **Tournament setup**: custom name, players, number of groups, players per group, qualifiers per group, match length per stage (group / R16 / QF / SF / final / third place / plate), 2 or 3 points per win, ordered tie-breakers (leg difference, legs won, head-to-head, then flagged for a deciding playoff).
- **Manual group allocation**: tap a player → add to Group A/B/C…, move between groups, reorder, live counts, no duplicates, preview before confirming. Or set a **seeding order** and distribute **serpentine** or straight, then fine-tune by hand. Groups stay editable until you start.
- **Round-robin fixtures** generated automatically, interleaved across groups; admins can add, edit, delete and assign fixtures to **boards**.
- **Instant scoring**: keys fire on touch-down, the scoreboard updates in a few milliseconds and saving happens in the background in strict order, so a slow connection never delays the next throw.
- **Corrections**: *Undo* removes the last visit; the *Last: … ✎ Fix* bar edits the last visit in one tap; *Visits* lets you fix any earlier visit as a total or dart by dart, with a live preview, and refuses edits that would make later visits impossible.
- **Live 501 scorer**: 301/501/701 or any start, double-out / master-out / straight-out, individual darts (S/D/T, 25, bull, miss) **or** visit totals with quick-score buttons, bust and checkout detection, checkout suggestions, darts-at-double prompts, undo, and tap-to-correct any past visit (everything recalculates).
- **Bull-up screen before every match** (who throws first); starter alternates each leg (configurable); optional new bull-up for a deciding leg; admin-only override.
- **Knockout** bracket generated from group positions (group winners kept apart from their runners-up where possible), byes for odd sizes, third-place playoff, optional plate for non-qualifiers, manual slot adjustments, automatic progression.
- **Statistics** calculated only from darts entered: 3-dart average, first-9 average, highest checkout, checkout %, 180s / 140+ / 100+ / 80+, highest visit, most consecutive 180s, best leg, legs and match win %, highest match average, points and darts. Leaderboards per tournament, CSV/JSON export, and **player profiles** with career stats and achievements across tournaments.
- **Works through Wi-Fi drops**: every score is saved on the phone first and sent in order; if the connection drops, scoring carries on, an *Offline · N waiting* badge shows, and everything sends automatically when it's back – even if the app was closed in between.
- **TV mode** (`📺` on the Overview): a big-screen view for a pub TV or laptop that cycles through live scores, group tables, the bracket, leaders and upcoming matches (with planned times and the estimated finish), with the join code on screen.
- **Board caller**: set how many boards you have; when a board frees up the next fixture is called to it automatically (players who just finished get a rest) together with a **marker** – by default the loser of the last match on that board, or the winner, or whoever's free. Any call (match or marker) can be changed from the Boards panel, including the marker of a live match. Phones show *You're up on Board 2* / *You're marking Board 1*; the TV shows *Now calling*.
  Calls go through one database function, so several devices finishing at the same moment can't call the same match or double-book a board. A called match that hasn't started after a few minutes shows in the command centre with a one-tap **Skip**, and any board can be marked **out of use**.
- **Board iPads**: pair a tablet to each board from the command centre (QR or link). It shows only its board – waiting → the called match and its marker → bull-up → scoring → result – claims the marking automatically, keeps the screen on, and needs the admin PIN to leave.
- **Night plan** (Plan tab, admins): set a start and finish-by time, and when anyone is arriving late or has to leave early. Every match (knockout included) gets a planned board and time, with the estimated finish, warnings and one-tap ways to finish earlier. Match lengths are predicted per pairing and keep learning: who's likely to win each leg (averages, checkout %, head-to-head), how many legs that means, darts to win against how long the opponent usually lasts, throwing pace and changeover time – recent form weighted, new players blended with the field, only real 501 matches, with a self-correction from predicted-vs-actual. The plan shows a likely finish range and tonight's accuracy. The board caller won't call someone until they're marked here, and plays early leavers' matches first.
- **Tie-breaks and knockout draw**: tie-breaks can include the 3-dart average in group matches; the knockout can be seeded (group winners first), ranked (by record across groups) or a random draw.
- **Walkovers and voids**: an admin can award a match to one player (someone left or didn't turn up) or void a group match. A walkover counts in the table; neither counts in stats, ratings or head-to-heads.
- **Ratings, win chances and the Order of Merit**: Elo-style ratings from every result, win chances on the bull-up screen and TV, and a season points table across tournaments (Rankings page).
- **Match graph** of each leg (score left vs darts thrown) and a **shareable summary card** image for the group chat.
- **Handicaps**: give players their own starting score (e.g. 401 v 501); locked once the tournament starts. Handicap matches count in tables and brackets but are left out of player stats and ratings.
- **Command centre** (admin → *Open command centre*): the organiser's cockpit for a busy night – board wall with live scores, markers and silent-marker warnings, the queue with *why* each match is waiting (and one-tap calling or reordering), alerts that need action, every player's status, and the latest results. Laptop, tablet or phone. Shortcuts: **C** call free boards, **A** auto-call on/off.
- **One-step TV link** (`…/#/tv/CODE`) and scan-to-join QR codes on the TV and in the invite sheet.
- **Head-to-head records** on every player profile (wins, legs, both averages, last result).
- **One-off games** (home → *🎯 One-off game*): any start score, straight or double in, double / master / straight out, best of 1–11, first thrower by bull-up, pick or coin toss; one-tap rematch. Kept out of rankings and stats tables.
- **My night**: a player's own panel on the Overview – next game and planned time, won–lost, games left, group position.
- **Night report** (Report tab when complete): champion, knockout results, awards, top averages, group tables and totals; share to WhatsApp, copy, print/PDF.
- **Live dashboard**: overview, group tables with qualification, bracket, results and leaderboards update in real time on every phone.

## Setup (about 10 minutes, all free)

The app works straight away in **device-only mode** (data saved in that browser) so you can try it.
To share codes between phones, connect a free Supabase project:

1. Create a project at [supabase.com](https://supabase.com) (free tier).
2. **SQL Editor** → paste and run [`supabase/migrations/001_init.sql`](supabase/migrations/001_init.sql), then [`002_single_marker.sql`](supabase/migrations/002_single_marker.sql), then [`003_grants.sql`](supabase/migrations/003_grants.sql) (newer Supabase projects need it), then [`004_results_feed.sql`](supabase/migrations/004_results_feed.sql) and [`005_marker_calls_handicaps.sql`](supabase/migrations/005_marker_calls_handicaps.sql), then [`006_usage.sql`](supabase/migrations/006_usage.sql), [`007_calls_results.sql`](supabase/migrations/007_calls_results.sql) [`008_performance.sql`](supabase/migrations/008_performance.sql), [`009_match_stats.sql`](supabase/migrations/009_match_stats.sql) [`010_backup_access.sql`](supabase/migrations/010_backup_access.sql) and [`011_quick_games.sql`](supabase/migrations/011_quick_games.sql). Each is safe to run again.
3. **Authentication → Sign In / Providers** → enable **Anonymous sign-ins**.
4. **Project Settings → API**: copy the Project URL and the `anon` public key.
5. Put the URL and publishable key in [`src/config.ts`](src/config.ts) (or set repo secrets
   `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`, which override it).
6. **Settings → Pages** → Source: **GitHub Actions**. Then re-run the *Deploy to GitHub Pages* workflow (Actions tab).

The site is published at `https://<your-user>.github.io/<repo>/`.

### Keep-alive and backups

Free Supabase projects pause after a week without activity. The **Keep Supabase awake + backup** workflow runs every Monday and Thursday: it signs in, checks the database is healthy and records the run in `backups/last-run.txt`. Nothing to set up.

Optional encrypted backups (the repo is public, so backups are AES-256 encrypted):
1. In Supabase → **Project Settings → API Keys**, create a **secret** key.
2. In GitHub → **Settings → Secrets and variables → Actions**, add `SUPABASE_SECRET_KEY` (that key) and `BACKUP_PASSPHRASE` (a long passphrase you keep somewhere safe).
3. Run the workflow from the **Actions** tab, or wait for the next scheduled run. `backups/dartsapp-backup.json.gpg` appears; older copies are in its git history.

To restore: `gpg -d backups/dartsapp-backup.json.gpg > backup.json`, then `SUPABASE_URL=… SUPABASE_SECRET_KEY=… node scripts/restore.mjs backup.json`.

## Local development

```bash
npm install
cp .env.example .env.local   # optional – fill in Supabase values
npm run dev
npm test                     # scoring engine + full 12-player tournament scenario
```

## How it's built

- React + TypeScript + Vite + Tailwind, deployed as a static site on GitHub Pages.
- Supabase (Postgres + Realtime + anonymous auth). Row-level security: only people who entered a tournament's code can read or score it; only admins can change setup. The admin PIN is bcrypt-hashed and never readable.
- Every visit (and each individual dart, in the `darts` table) is stored. Remaining scores, busts, leg winners, throwing order and all statistics are recomputed from those visits, so undo and corrections are always consistent.

```
src/lib/scoring.ts     501 engine: visits, busts, checkouts, out rules, match replay
src/lib/tournament.ts  groups, serpentine, round robin, tables, tie-breaks, brackets
src/lib/stats.ts       player statistics
src/lib/backend.ts     Supabase + local backends
src/lib/store.ts       tournament state, realtime, all actions
src/pages/Scorer.tsx   bull-up, scoring keypad, history/corrections, match summary
```

Not in v1: sets format, double-in, league seasons (planned – see [docs/LEAGUE_PLAN.md](docs/LEAGUE_PLAN.md)).

## Usage warnings (free plan)

Run `supabase/migrations/006_usage.sql` (setup part 6). The twice-weekly GitHub job then checks database size and monthly active users.
Above 70% of a free-plan limit it opens a GitHub issue assigned to the repo owner, and GitHub emails you. If the issue is already open, it adds a comment instead.
Egress and realtime messages can only be seen in Supabase → Organization → Usage. Supabase emails the billing address itself once a quota is exceeded.

## Darts daily (training app)

A separate single-page training app lives in `public/darts-daily/` and is deployed with the site at `…/darts-daily/`.
Daily challenge and streak, a 100-level path, and a 12-week plan to break a 50 average (Bob's 27, 121, 100 at the 20s,
doubles circuit, pressure legs, retests every four weeks). Progress is saved in the browser on that device.
