# League format – plan

Status: **plan only, not built yet.** Every rule below is a **season setting** (with the default shown), not a fixed choice.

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

1. **Check-in** (doors open): the admin checks people in from the command centre (later: players
   check themselves in from their account – see *Accounts*). New players can be added in seconds.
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
- **Self-service where it's safe**: players see "You're up" / "You're marking" on their phones and
  mark at the board iPads; attendance stays with the admin (self check-in later, see *Accounts*).
- **Load**: 40 phones plus a TV is well within the free Supabase plan (200 connections, 100
  messages per second). The one-minute caching and the planned "only reload when needed" change
  keep data use low.

## What it reuses vs what's new

| Reused as-is | New |
|---|---|
| Scoring engine, bull-up, markers, offline saving | `seasons`, `season_players`, `nights`, `board_devices` tables (one SQL script) |
| Board caller, TV mode, command centre | Check-in screen and QR |
| Stats, ratings, head-to-head, summary card | Balanced group maker (by rating, avoids repeats) |
| Group tables | Season table, best-N or average rules, void/awarded matches |

## Attendance

Every registered player has a status for each night. **Only admins set attendance** – before or
during the night (see *Accounts* below for the future self check-in):

| Status | Meaning for the schedule |
|---|---|
| **Expected** | Said they're coming; not here yet. Fixtures are planned but not called. |
| **Here** (checked in) | Available to play and mark. |
| **Arriving late** (with an ETA, e.g. 21:00) | Fixtures planned for after the ETA; never called before they check in. |
| **On a break** ("back in 10") | Temporarily skipped for playing and marking; their next match waits. |
| **Leaving early** (requested, with a leave-by time, e.g. 22:00) | Coming, but must go at a set time. Their matches and marks are **front-loaded** so they're done before then; if their target can't fit, the scheduler suggests a lower target for them. |
| **Left early** (unplanned, from a time) | Remaining matches handled by the early-leaver setting (void / awarded / re-paired). |
| **No-show** | Removed from tonight's schedule; their opponents get new opponents (see below). |
| **Not attending** | Told us in advance; never scheduled. Counts for absences per the season setting. |

Players tell the organiser in person or by message ("arriving about 21:00", "have to leave by 22:00");
the admin sets it in the command centre in a couple of taps.

Statuses show on the command centre, the TV check-in slide and each player's phone.

## Matches and marks per player

- **Matches per night**: a season default (e.g. 4) with an optional **per-player override**
  (e.g. someone who must leave early plays 2).
- **Marks per night**: a season default (e.g. "equal to matches played", or a fixed number) and a
  **maximum**, also overridable per player. "Loser marks next" still applies, but only while the
  loser is under their mark target – otherwise the caller asks whoever is furthest *below* their target.
- The command centre shows each player as e.g. **Matches 3/4 · Marks 2/3**, with anyone falling behind
  highlighted.

## The night scheduler

Instead of a fixed round-robin, a league night gets a **schedule built from who's actually there**.

**1. Plan** (when check-in closes, or "Build schedule" at any time):
- pairs players so everyone gets **exactly their match target**, within their group/pool;
- avoids repeat opponents tonight and (per setting) from recent nights; balances strong v weak by rating;
- lays the matches out in **waves the size of the number of boards**, so nobody plays twice in a row
  while others are waiting, and each player gets roughly even gaps between matches;
- plans each match's **marker** so marks are spread to targets and nobody marks right before they play;
- puts late arrivals' matches after their ETA, and **front-loads** anyone leaving early so all their
  matches (and marks) finish before their leave-by time – a player can be both, e.g. 20:30–22:00;
- gives an **estimated finish time** (boards × typical match length), and warns if the night won't fit
  ("Finishes ~23:40 – over your 23:00 close; drop to 3 matches each?").

**2. Run** (every time a board frees up) – the caller picks the best available match, not just the next
one on the list, scoring each candidate on:
- both players are **here** and not playing, called, marking or on a break;
- **fairness**: players furthest behind their match target, and who've waited longest, go first;
- **rest**: a minimum gap after finishing (setting, e.g. 5 minutes) unless nobody else is available;
- **keeping the plan**: prefer the planned wave order so the night stays predictable;
- the **marker**: someone here, free, under their mark target, and not due to play next.

**3. Repair** (automatically, when something changes):
- **No-show / left early**: their unplayed matches are removed, and their opponents are re-paired with
  each other (or with other players under target) so everyone still gets their match count – or void /
  awarded, per the season setting.
- **Late arrival checks in**: their planned matches are slotted into upcoming waves.
- **On a break**: their next match slides back; something else is called instead.
- Every change is shown in the command centre before it's applied ("Andy is a no-show: Dixie and Gary
  now play each other at #14 – OK?"), and the admin can always override any call.

**Command centre additions**: attendance panel (tap to check in / late / break / left / no-show),
per-player *matches x/y · marks x/y*, the projected timeline per board, and the estimated finish.

## Accounts (for leagues and bigger events)

Casual tournaments keep working exactly as now (tournament code, no sign-up). Leagues and bigger
events use **proper logins**:

- **Sign in** with email (one-time code or magic link) or Google – free with Supabase. Note: Supabase's
  built-in email sender is heavily rate-limited on the free plan (a handful of emails an hour), so a free
  email service (e.g. Resend or Brevo free tier) should be plugged in before inviting a whole league.
- **Each account is linked to one player profile** (the admin invites or approves the link), so
  history, stats and ratings follow the person, and duplicate players can be merged.
- **Roles** per season/event: *owner* · *admin* (attendance, schedule, results, settings) ·
  *board device* (scores its board only) · *player* (sees their own schedule, stats and "You're up";
  can't change anything that affects others) · *spectator*.
- **Attendance is admin-only.** Players can't mark themselves or anyone else present or absent.
- **Audit log** of every admin change (scores corrected, attendance changed, calls overridden).
- **Future: self check-in.** When switched on, a player can check themselves in from their account
  from **30 minutes (configurable) before their first scheduled match**, and no earlier. To stop
  checking in from home, it can require scanning the venue QR on the TV/door. Anyone not checked in
  by their first match shows up in the command centre for the admin to decide (late / no-show).

## Season settings (all configurable)

| Setting | Options | Default |
|---|---|---|
| Night format | Groups only · Groups + finale knockout · One big round-robin pool | Groups + finale |
| Group size | 3–8 players | 4–5 (auto from attendance) |
| Group making | Balanced by rating · By season table position · Random · Manual | Balanced by rating |
| Avoid repeat opponents | Off · Last night · Last N nights | Last night |
| Finale | Off · Top 1 or 2 per group · Top N overall | Top 2 per group |
| Match length | Best of 1–11 legs, separately for groups and each finale round | Bo3 groups, Bo5 finale |
| Starting score / finish rule | 301/501/701/custom · double / master / straight out | 501 double out |
| Season points | Win, leg, attendance, group-winner and finale bonuses (each a number) | 2 / 0.1 / 1 / 2 / 5·3·1 |
| Absences | Best N of M nights · Average per night attended (min nights to qualify) · All nights count | Best N (N = 75% of nights) |
| Early leavers | Void remaining matches · Award them to the opponents · Admin decides each time | Void |
| Late arrivals | Join smallest group · Join a new group if enough · Not allowed after start | Join smallest group |
| Self check-in (future) | Off · opens N minutes before a player's first scheduled match | Off (30 min when switched on) |
| Divisions | One table · 2–4 divisions with promotion/relegation (N up/down per season or per month) | One table |
| Handicaps | Off · Fixed per player · Automatic from rating | Off |
| Handicap matches in stats | Excluded (as now) · Included | Excluded |
| Board caller | Auto-call on/off · marker rule (loser / winner / anyone free / none / **board device**) | On · board device if set up |
| Matches per player per night | Number, per-player override | 4 |
| Marks per player per night | Equal to matches played · fixed number · max, per-player override | Equal to matches, max +1 |
| Minimum rest between matches | Minutes | 5 |
| Repeat opponents tonight | Never · allowed if needed | Never |
| Close time / estimated finish warning | Time | Off |
| No-show handling | Re-pair opponents · void · award | Re-pair |

## Board iPads (one device per board)

On league nights, each board can have its **own iPad (or any tablet/phone) that stays at the board**, and
all scoring happens there. This works for ordinary tournaments too, so it can be built first.

- **Pair once**: admin opens *Board devices* in the command centre, picks "Board 3", and the iPad scans
  a QR code (or opens a link). It's now *the Board 3 scorer*. No codes or names to type on the night.
- **Kiosk screen**: the iPad shows only its board. *Waiting for next match* → *Now: Andy v Dixie* (with
  the called marker's name) → bull-up → scoring → result → back to waiting. Nobody can wander off into
  other screens by accident; an admin PIN unlocks it.
- **It owns its board's matches**: the one-marker lock automatically belongs to the board's iPad, so
  phones can watch but can't score that board. If the iPad dies, the admin re-pairs a spare in seconds,
  and the match carries on from the last saved visit.
- **Called marker = the person at the iPad**: the board caller still says who should mark ("Lawlor
  marks Board 3"), shown big on the iPad. Their stats and "loser marks next" rotation work as now.
- **Stays awake and connected**: keeps the screen on, keeps its claim alive, and uses the offline
  outbox, so a Wi-Fi drop at one board never loses a score.
- **Command centre**: shows each iPad's status (online, battery if the browser reports it, last seen),
  with one-tap re-pair or "move this iPad to Board 5".
- **iPad tip**: add it to the Home Screen and use *Guided Access* (Settings → Accessibility) to lock the
  iPad to the app.

## Build order

0. ✅ **Built (Dec 2026)** – **Board iPads** (useful for every tournament, so first) plus atomic calling, `called_at` alerts and
   walkover/void results.
1. **Accounts and roles** (sign-in, player profile linking, admin-only attendance, audit log).
2. Seasons and nights, season settings, season table.
3. Attendance statuses (admin), matches/marks targets and the night scheduler (plan, run, repair).
4. Night finale and bonuses, divisions.
5. Season extras: season stats page, records, TV slides, automatic handicaps, **self check-in**.

## Review: gaps and risks (to settle before building)

### Must fix in the design

1. **Groups v. "matches per player" contradict each other.** A group of 4 round-robin gives 3 matches,
   not a target of 4; with targets, overrides, late arrivals and early leavers, group tables become
   uneven. *Decision:* a night uses **pools** (who you can be drawn against) and the scheduler fills
   each player's target inside their pool; standings use **rates** (win %, points per match), not raw
   totals. "Group winner" bonus becomes "pool winner by win % (min matches)".
2. **Several devices running the board caller at once will collide.** With 6–8 iPads finishing
   matches, two can pick the same match or the same marker within the same second. *Decision:* one
   source of truth – a database function that calls the next match **atomically** (row lock), used by
   every device. No device decides on its own.
3. **Walkovers and voids need a proper result type.** Today a result is derived from darts thrown. An
   awarded match must count for points but **not** for averages, ratings or head-to-head; a void must
   count for nothing. *Decision:* `result_type` = played / walkover / void on each match.
4. **Unequal match counts make the season table unfair** (late, early, no-shows, overrides).
   *Decision:* table sorts by points with a **per-match rate** as an option; season tie-breaks are
   configurable (points → win % → leg difference → head-to-head → average).
5. **Impossible targets.** e.g. 4 players with a target of 4 and "no repeats", or an odd total of match
   slots. *Decision:* a feasibility check before the plan – it auto-suggests the fix (lower target,
   allow one repeat, or one player gets an extra/fewer match) and shows who is affected.
6. **"Called" has no clock.** Nothing records when a match was called, so a player who's at the bar
   can hold a board for ages. *Decision:* store `called_at`; alert after N minutes ("Board 3 called 6
   min ago, not started"); one tap to **skip** (put back in queue) or **swap a player**.
7. **Who is allowed to act for whom.** "Me" is just a name tapped on a phone. *Decision:* leagues
   and bigger events use **accounts linked to player profiles** with roles; **attendance is
   admin-only**; self check-in comes later, opening 30 minutes before a player's first match. Admin
   actions get an **audit log** – important once season points are at stake.
8. **Results changed after a night closes.** *Decision:* the season table is always **calculated**,
   never stored, so a correction flows through automatically; closed nights lock after N days with an
   admin override that's logged.

### Will bite at scale

9. **Data per season.** ~80 matches × ~30 visits a night ≈ 2,400 visits; a 20-night season ≈ 50,000.
   Recomputing every stat on every phone from raw darts will get slow. *Decision:* when a match
   finishes, store a small **per-player match summary** (points, darts, 180s, checkouts…) and build
   season stats from those.
10. **Live-update budget.** Every phone currently receives every visit. 40 phones × ~5,000 updates a
    night ≈ 200,000 messages – fine fortnightly, tight weekly on the free plan (2 million/month).
    *Decision:* phones only follow darts for the match they're watching; everything else gets match
    level updates. Keep an eye on Supabase usage.
11. **Match length estimates.** Finish-time and wave planning need real durations. *Decision:* learn the
    average per match length (Bo3/Bo5) from this season's matches, updated live.
12. **Boards going out of action** (broken board, iPad dead, someone spilt a pint). *Decision:* a board
    can be marked *out of use*; the plan and calling adapt.
13. **Starvation.** "Best available match" can keep skipping the same pair. *Decision:* waiting time
    raises a match's priority until it's called.

### Board iPads (practical)

14. **Safari clears website storage after 7 days of no use** (outside Home Screen apps), which would
    unpair an iPad and drop anything unsaved. *Decision:* install as a Home Screen app; re-pairing is
    one QR scan; never rely on the iPad keeping data between nights.
15. **Screen sleep**: keep-awake support varies by iOS version. *Decision:* set Auto-Lock to Never and
    use Guided Access; the app also tries to keep the screen on.
16. **Venue Wi-Fi with 50 devices** is the weakest link. Scoring survives drops (offline outbox), but
    calls and the TV need a connection. *Decision:* recommend a dedicated router or a phone hotspot
    for the iPads; the command centre shows any iPad that's offline.

### Things not covered yet

17. **One link for the whole season** – players shouldn't need a new code every night; the season link
    always opens tonight's night.
18. **Guests** who aren't on the season roster: allowed? do they score season points? (setting).
19. **Duplicate players** (same person added twice) – need a merge tool that keeps their history.
20. **Divisions on the same night** – separate pools per division sharing boards; promotion/relegation
    with best-N and absences needs clear rules.
21. **Season end** – optional finals night / play-offs, season champion on profiles, archive, and
    carrying ratings (and divisions) into the next season.
22. **Letting players know** before the night (start time, "you're expected") – no push notifications
    on iPhone browsers, so the app makes a ready-to-paste WhatsApp message.
23. **Privacy (GDPR)** – the app stores names and results; a short privacy note and a way to delete a
    player on request.
24. **Backups before a season starts** – the encrypted weekly backup needs its two GitHub secrets set;
    with season points at stake it should be on.
25. **Testing** – a simulator that runs whole league nights (no-shows, latecomers, early leavers, a
    board going down) and checks fairness: everyone hits their targets, nobody waits too long, marks are
    spread evenly.
