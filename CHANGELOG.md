# Changelog

The version is shown at the bottom of the home page (`Oche v1.0.0 · build abc1234`).
`main` is the live v1.x line: small, tested changes only. Bigger changes are catalogued in
[docs/ROADMAP_V2.md](docs/ROADMAP_V2.md).

## How v1.x changes are made

1. Small and self-contained: a fix, a setting, a screen tweak. Anything that changes how a night runs
   or needs a big database change goes to the v2 roadmap instead.
2. Unit tests (`npm test`) and the browser checks for the affected screens pass before it goes live.
3. Database changes come as a new numbered setup file that is safe to run twice, and the app keeps
   working until it has been run.
4. Version bump: `1.0.x` for fixes, `1.x.0` for small features, with an entry below.

## 1.5.2 – 11 December 2026

- Checkout suggestions now follow the **Flight Club checkout card** (41–170), e.g. 121 = T20 T11 D14,
  125 = Bull 25 Bull, 52 = 20 D16, 55 = 15 D20.

## 1.5.1 – 11 December 2026

- **Checkout suggestions follow the standard checkout card** (2–170): e.g. 55 = 15 D20, 121 = T20 11
  Bull, 82 = Bull D16 – singles for set-ups, never awkward small trebles like T5. Odd scores up to 40
  use the usual set-ups (39 = 7 D16, 33 = 1 D16). With fewer darts left it shows what's still
  possible (110 with two darts = T20 Bull).

## 1.5.0 – 11 December 2026

- **One-off games** (home → *🎯 One-off game*): two players, no tournament. Pick the start score
  (301 / 501 / 701 or any), straight or **double in**, double / master / straight out, best of 1–11,
  and who throws first: bull-up, either player, or a coin toss. *Rematch* keeps the settings and
  swaps the first thrower. One-off games stay out of rankings, ratings, the Order of Merit and the
  planner (setup part 11 keeps them out of the shared results feed).
- **Double in** is also a tournament setting (*Start rule*): darts only count from the first double
  (bull counts); the scorer shows *needs a double to start* and the left-preview says *no double yet*.
- **My night** on the Overview: once a phone is set to a player, it shows their next game with the
  planned time and minutes to go (or *You're up on Board 2*), won–lost, games left and group position.
- **TV "Up next"** shows each waiting game's planned time, in planned order, and the header shows the
  night's estimated finish.
- **Night report** (*Report* tab when a tournament is complete, or *Night report & share* on the
  champion card): champion and final, every knockout result, awards, top averages, group tables and
  the night in numbers – share as WhatsApp text, copy, print / save as PDF, or the picture card.

## 1.4.4 – 2 December 2026

- **Fairer plan and board caller:** when a group's next game is waiting on someone who isn't here,
  that group's next playable game takes its turn instead of waiting for its own place in the fixture
  list (on 2 Dec: Dixie v Lawlor moved from 19:57 to 17:50 while Andy was due at 18:30).

## 1.4.3 – 2 December 2026

- **Less database use by the planner:** this tournament's games are worked out on the device (never
  downloaded); only other tournaments' history is fetched, once per visit to the Plan / command
  centre and then at most every 30 minutes (was every 10, and after every game).

## 1.4.2 – 2 December 2026

- **Plan fidelity:** a finished game that's reopened (winning visit undone) and finished again keeps
  its darts in the learning but not its clock (it includes the time it sat open) – on every device,
  and out of tonight's accuracy. A full reset makes its clock count again. One odd game can no
  longer swing a player's pace (each game counts between ½× and 2× the typical pace).
- **Plan updates per game, not per dart:** a game in progress is estimated from legs won and how long
  it has been on; the live score inside a leg is no longer used.

## 1.4.1 – 2 December 2026

- **Night plan keeps up with the night:** a game still going is estimated from both its score and how
  long it has been on (so the plan doesn't assume it has just started); a board that has just
  finished allows the changeover before its next game; a game scored away from the boards keeps its
  players busy without being planned twice.

## 1.4.0 – 2 December 2026

- **Game order** on the Plan tab: *Spread games out* (as before) or *As fast as possible* – games go
  on the moment a board is free, no rest, back-to-back for the same group or player is fine, and the
  players with the most games left go first. The board caller follows the same setting. Markers
  never hold a game up.

## 1.3.0 – 2 December 2026

- **Replan fixtures:** when arrival or leave times change after the start, the Plan tab says so and
  offers **Replan fixtures** (re-orders the uncalled group fixtures around who's here; groups,
  results and called matches stay).
- **Groups by arrival:** suggests re-drawn groups around arrival times – late arrivals together
  (seeds balanced or strictly by arrival), spread out, or keep as is – each planned through to a
  finish time, best first. Locked: only before any group match has started, and only after a
  warning, the admin PIN, typing REGROUP and a last check. Fixtures are rebuilt for the new groups.

## 1.2.0 – 2 December 2026

- **Night plan:** set the night's date, so a plan can be made days ahead. Start, arrivals, leavers and
  finish-by all belong to that date (times after midnight run into the next morning). Without a date
  it plans the nearest night, as before. Reset plan clears it.

## 1.1.0 – 2 December 2026

- **Night plan:** each player's status can be changed any time – Here, Not here, Gone home
  (never called again; their remaining matches are flagged for a walkover or void and left out of
  the plan). Also in the command centre.
- **Night plan:** Reset plan – clears times, arrivals, leavers and statuses (learning settings,
  results and fixture order are kept).
- **Scoring:** while typing a total, the box shows what would be left and a way out
  (e.g. on 100, typing 60 shows "40 left · D20"), or "bust" / "game shot" / "not possible" –
  for "what do I need?" before pressing Enter.

## 1.0.0 – 2 December 2026

First stable release.

- **Tournaments:** groups → knockout (plus plate and third place), manual or seeded groups, shuffle
  fixtures, tie-breaks including average, knockout draw seeded / ranked / random, handicaps.
- **Scoring:** 501 (any start / out rule) by visit total or dart by dart, mandatory bull-up,
  checkout prompts with only possible counts, edit and undo, one marker per match, works offline.
- **Running a night:** board caller (collision-proof), markers, board iPads, command centre,
  skip / uncall / out of use, walkovers and voids.
- **Night plan:** start and finish times, late arrivals and early leavers, learning match-length
  predictions with a likely finish range, suggestions to finish on time.
- **Stats:** averages, first 9, checkouts, 180s, head-to-head, ratings, Order of Merit, summary cards,
  TV mode.
- **Operations:** keep-alive, usage warnings by email, encrypted twice-weekly backups.
- **Setup files:** parts 1–10.
