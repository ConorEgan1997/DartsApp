# League format – plan

Status: **plan only, not built yet.** Open questions for Conor are at the bottom.

## What it's for

A season that runs over many nights (e.g. every other Friday). Nights are bigger than a one-off
tournament – maybe 20–40 players on 4–8 boards – and **not everyone comes every night**. It has to
run with almost no admin effort on the night and stay fair to people who miss some nights.

## How a season works

- **Season** (e.g. "Winter League 2027"): name, dates, rules, the list of registered players.
- **Nights**: each night is a session inside the season. Internally a night is a tournament linked
  to the season, so it reuses everything that already works: live scoring, bull-up, one marker per
  match, board caller, markers, TV mode, offline-safe saving, stats.
- **Season table**: points from every night, plus season stats, ratings and records.

## A league night, step by step

1. **Check-in** (doors open): players scan the QR on the TV or tap their name on the admin's
   screen. New players can be added in seconds. The admin sees who's in, live.
2. **Make the night's groups** (one tap): the app splits whoever turned up into groups of 4–5,
   balanced by rating so every group has a mix of strong and weaker players. It avoids putting the
   same people together as last night where possible. The admin can drag people between groups
   before confirming.
3. **Play**: round-robin within each group. The board caller keeps every board busy, calls markers
   (loser marks next) and rests players between matches. The command centre shows everything.
4. **Optional night finale**: top 1–2 from each group go into a short knockout for bonus points.
5. **Close the night**: points go into the season table automatically, and the summary card is
   ready to share.

### Late arrivals, early leavers

- **Late**: added to the smallest group; they play fewer matches. (Optionally, their points are
  scaled per match so a short night doesn't punish them.)
- **Leaving early**: unplayed matches are marked *void* (no points either way) or *awarded*
  (opponent gets the win) – admin's choice per night, with a default set for the season.

## Season points (proposal)

| Per night | Points |
|---|---|
| Match win | 2 |
| Each leg won | 0.1 (tie-break only) |
| Turning up | 1 |
| Winning your group | 2 bonus |
| Night finale: winner / runner-up / semi | 5 / 3 / 1 bonus |

**Fair to people who miss nights** – pick one per season:
- **Best N nights** count (e.g. best 8 of 12). Simple, and the most common in pub leagues.
- **Average points per night attended**, with a minimum number of nights to qualify for the title.

Season table columns: nights played, matches W–L, legs, points, average, 180s, highest checkout,
best leg, rating, and the trend over the last 3 nights.

## Running big nights smoothly

- **Board caller at scale**: already handles any number of boards. Add a fairness rule: whoever has
  waited longest gets called first, and nobody plays twice before someone in their group has played
  once.
- **Command centre** (built now – see below) is the admin's cockpit: board wall, queue, alerts,
  player status.
- **Self-service**: players check themselves in, mark their own matches, and get "You're up" or
  "You're marking" on their phones, so the admin isn't a bottleneck.
- **Load**: 40 phones plus a TV is well within the free Supabase plan (200 connections, 100
  messages per second). The one-minute caching and the planned "only reload when needed" change
  keep data use low.

## What it reuses vs what's new

| Reused as-is | New |
|---|---|
| Scoring engine, bull-up, markers, offline saving | `seasons`, `season_players`, `nights` tables (one SQL script) |
| Board caller, TV mode, command centre | Check-in screen and QR |
| Stats, ratings, head-to-head, summary card | Balanced group maker (by rating, avoids repeats) |
| Group tables | Season table, best-N or average rules, void/awarded matches |

## Build phases

1. **Seasons and nights**: create a season, register players, start a night (a linked tournament),
   season table with best-N rule. *(Biggest step.)*
2. **Check-in and balanced groups**: check-in screen and QR, one-tap group maker, late arrivals.
3. **Night finale and bonuses**, void/awarded matches for early leavers.
4. **Season extras**: season stats page, records, TV slides for the season table.

## Questions to settle before building

1. Roughly how many players and boards on a typical night?
2. **Best N nights**, or **average per night**? If best N, what N out of how many nights?
3. Do you want a **night finale** knockout, or just groups?
4. Match length on league nights (e.g. best of 3 or 5)?
5. Early leavers: **void** their remaining matches, or **award** them to the opponents?
6. One league table for everyone, or **divisions** (Premier / Division 1) with promotion?
7. Handicaps on league nights, or never?
