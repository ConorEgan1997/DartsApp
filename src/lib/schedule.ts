// Night plan: simulates the rest of the night on the boards you have, from who's here, who's arriving
// late and who has to leave early, to give every match a planned time and board, an estimated finish,
// and warnings (over time, someone leaving before their last match). Also feeds the board caller:
// players not here yet are never called, and players leaving early get their matches first.
import { bracketOrder, buildGroupFixtures, roundLabel, roundName } from './tournament';
import { buildModel, matchSeconds, summarise, type MatchSummary, type Model } from './predict';
import { stateFor } from './stats';
import type { Match, TournamentConfig, TournamentData } from './types';

/** gone: left for the night – never called again, their remaining matches flagged for a walkover/void */
export interface PlayerTimes { arrive?: string; leave?: string; here?: boolean; gone?: boolean }
export interface ScheduleConfig {
  date?: string;        // 'YYYY-MM-DD' – the night's date (without it: the night nearest to now)
  start?: string;       // 'HH:MM'
  finishBy?: string;    // 'HH:MM'
  legMins?: number;     // minutes per leg if nothing has been played yet (default 4)
  restMins?: number;    // minimum rest between a player's matches (default 5)
  /** 'spread': follow the fixture order with rest between a player's games (default);
   *  'fast': get games out of the way as early as possible – no rest, back-to-back is fine,
   *  players with the most games left go first so nobody holds up the end of the night */
  style?: 'spread' | 'fast';
  players?: Record<string, PlayerTimes>;
  /** arrivals/leavers as they were when the fixture order was last replanned */
  replanSig?: string;
  // match-length predictions
  formHalfLife?: number; // legs until a leg counts half (default 50)
  shrinkLegs?: number;   // how quickly a player's own numbers take over from the field average (default 10 legs)
  minH2HLegs?: number;   // legs two players must have played each other before head-to-head counts (default 10)
  months?: number;       // only learn from the last N months (0 = all)
}

export const DEFAULT_LEG_MINS = 4;
/** board label for a live match that isn't on one of the plan's boards */
export const OFF_BOARD = '–';
export const DEFAULT_REST_MINS = 5;
const MIN = 60_000;

/** Expected number of legs in a best-of-N match between evenly matched players (Bo3 ≈ 2.65, Bo5 ≈ 4.3). */
export const expectedLegs = (bestOf: number) => { const n = Math.ceil(bestOf / 2); return n + (n - 1) * 0.65; };

/** 'HH:MM' → a time on the night. Times earlier than the start are after midnight. */
export function nightClock(_d: Pick<TournamentData, 'matches'>, sc: ScheduleConfig | undefined, now: number) {
  const DAY = 24 * 60 * MIN;
  const on = (hhmm: string, base: number) => { const [h, m] = hhmm.split(':').map(Number); const x = new Date(base); x.setHours(h, m, 0, 0); return x.getTime(); };
  // The night is the one whose start is closest to now: at 04:30 a 16:00 start means this afternoon,
  // at 00:30 a 19:00 start means last night.
  const nearest = (hhmm: string) => [on(hhmm, now - DAY), on(hhmm, now), on(hhmm, now + DAY)].sort((a, b) => Math.abs(a - now) - Math.abs(b - now))[0];
  // a set date pins the night: start on that day (or midday if no start time), later times run on past midnight
  const day = sc?.date && /^\d{4}-\d{2}-\d{2}$/.test(sc.date) ? (() => { const [y, mo, dd] = sc.date!.split('-').map(Number); return new Date(y, mo - 1, dd, 12).getTime(); })() : null;
  const valid = (x?: string) => !!x && /^\d{1,2}:\d{2}$/.test(x);
  const start = valid(sc?.start) ? (day !== null ? on(sc!.start!, day) : nearest(sc!.start!)) : null;
  const toAbs = (hhmm?: string) => {
    if (!valid(hhmm)) return null;
    if (start === null) {
      if (day === null) return nearest(hhmm!);
      const t = on(hhmm!, day);
      return t < day - 6 * 60 * MIN ? t + DAY : t; // before 06:00 = after midnight
    }
    // other times belong to the same night: from 2 hours before the start to 22 hours after it
    let t = on(hhmm!, start);
    if (t < start - 2 * 60 * MIN) t += DAY;
    else if (t > start + 22 * 60 * MIN) t -= DAY;
    return t;
  };
  return { start, toAbs };
}

/** Minutes per leg: learned from this tournament's finished matches once there are a few, else the setting. */
export function legMinutes(d: Pick<TournamentData, 'matches'>, cfg: TournamentConfig) {
  const samples = d.matches
    .filter((m) => m.status === 'complete' && (m.result_type ?? 'played') === 'played' && m.started_at && m.completed_at && m.p1_legs + m.p2_legs > 0)
    .map((m) => (Date.parse(m.completed_at!) - Date.parse(m.started_at!)) / MIN / (m.p1_legs + m.p2_legs))
    .filter((x) => x > 0.5 && x < 30)
    .sort((a, b) => a - b);
  const setting = cfg.schedule?.legMins ?? DEFAULT_LEG_MINS;
  if (samples.length < 3) return { mins: setting, learned: false, samples: samples.length };
  return { mins: Math.round(samples[Math.floor(samples.length / 2)] * 10) / 10, learned: true, samples: samples.length };
}

/** Players who said they're arriving later and haven't been marked here yet. */
export function awayPlayers(cfg: TournamentConfig) {
  const out = new Set<string>();
  for (const [pid, t] of Object.entries(cfg.schedule?.players ?? {})) if ((t.arrive && !t.here) || t.gone) out.add(pid);
  return out;
}
/** Leave-by times (ms) for players leaving early. */
export function leaveTimes(d: Pick<TournamentData, 'matches'>, cfg: TournamentConfig, now = Date.now()) {
  const { toAbs } = nightClock(d, cfg.schedule, now);
  const out = new Map<string, number>();
  for (const [pid, t] of Object.entries(cfg.schedule?.players ?? {})) { const x = toAbs(t.leave); if (x !== null) out.set(pid, x); }
  return out;
}

export interface PlanItem {
  id: string; label: string; stage: Match['stage']; round: string;
  p1: string | null; p2: string | null; board: string; start: number; end: number;
  status: 'live' | 'called' | 'planned'; virtual: boolean; bestOf: number;
}
export interface Plan {
  items: PlanItem[];
  start: number; finish: number; groupsEnd: number | null;
  legMins: number; learned: boolean; boards: string[];
  /** likely finish range (about 8 nights in 10 finish inside it) */
  finishRange: [number, number];
  model: Model;
  /** how close the model was on tonight's finished matches */
  accuracy: { mae: number; n: number } | null;
  warnings: { level: 'warn' | 'info'; text: string; players?: string[] }[];
  overBy: number | null; // minutes past finish-by
}

interface Job {
  id: string; label: string; stage: Match['stage']; round: string; ri: number; slot: number; order: number;
  p1: string | null; p2: string | null; bestOf: number; deps: string[]; afterGroups: boolean; group?: string | null;
  fixed?: { board: string; start: number; end: number; status: 'live' | 'called' }; virtual: boolean;
}

/** Overrides for "what if" suggestions. */
export interface PlanWhatIf { groupBestOf?: number; koDelta?: number; extraBoards?: number; restMins?: number }

/** Tonight's finished matches as summaries (so the model learns tonight even without stored history). */
export function tonightSummaries(d: TournamentData, untimed: Set<string> = new Set()): MatchSummary[] {
  const t = d.tournament;
  return d.matches.filter((m) => m.status === 'complete' && m.player1_id && m.player2_id && (m.result_type ?? 'played') === 'played')
    .flatMap((m) => summarise(m, stateFor(m, t, d.legs, d.visits.filter((v) => v.match_id === m.id)), t.config, d.matches, { untimed: untimed.has(m.id) }));
}

/** The prediction model for this tournament: stored history (any tournaments) plus tonight. */
export function modelFor(d: TournamentData, history: MatchSummary[] = [], now = Date.now(), untimed: Set<string> = new Set()): Model {
  // a game the marking device flagged as reopened has no time in its stored summary: respect that here too
  const stored = new Map(history.filter((r) => r.tournament_id === d.tournament.id).map((r) => [r.match_id, r]));
  const flagged = new Set([...untimed, ...[...stored.values()].filter((r) => r.duration_s === null).map((r) => r.match_id)]);
  const tonight = tonightSummaries(d, flagged);
  const ids = new Set(tonight.map((r) => r.match_id));
  const sc = d.tournament.config.schedule ?? {};
  return withUntimed(flagged, buildModel([...history.filter((r) => !ids.has(r.match_id)), ...tonight], {
    tonight: d.tournament.id, fallbackLegMins: sc.legMins ?? DEFAULT_LEG_MINS, now,
    formHalfLife: sc.formHalfLife, shrinkLegs: sc.shrinkLegs, minH2HLegs: sc.minH2HLegs, months: sc.months,
  }));
}
const withUntimed = (u: Set<string>, m: Model) => Object.assign(m, { untimed: u });

export function planNight(d: TournamentData, now = Date.now(), whatIf: PlanWhatIf = {}, model?: Model): Plan {
  const cfg = d.tournament.config;
  const sc = cfg.schedule ?? {};
  const name = (id: string | null) => (id ? d.players.find((p) => p.id === id)?.name ?? '?' : 'TBC');
  const { start: startAbs, toAbs } = nightClock(d, sc, now);
  const lm = legMinutes(d, cfg);
  const M = model ?? modelFor(d, [], now);
  const changeover = M.field.changeover * 1000;
  const est = (p1: string | null, p2: string | null, bo: number, won?: [number, number]) => matchSeconds(M, p1, p2, bo, won);
  const fast = sc.style === 'fast';
  const rest = (whatIf.restMins ?? (fast ? 0 : sc.restMins ?? DEFAULT_REST_MINS)) * MIN;
  let boards = (cfg.boards ?? []).filter((b) => !cfg.boardsOut?.includes(b));
  if (!boards.length) boards = ['1'];
  for (let i = 0; i < (whatIf.extraBoards ?? 0); i++) boards = [...boards, `+${i + 1}`];
  const t0 = Math.max(now, startAbs ?? now);
  const koLen = (round: string, stage: Match['stage'], bo: number) => {
    const base = bo || (stage === 'plate' ? cfg.lengths.plate : cfg.lengths[round] ?? cfg.lengths.QF);
    return whatIf.koDelta && round !== 'F' ? Math.max(1, base + whatIf.koDelta) : base;
  };
  const dur = (bo: number, p1: string | null = null, p2: string | null = null) => est(p1, p2, bo).mean * 1000;
  const varOf = new Map<string, number>(); // spread of each match's length (ms²)

  // ---------------------------------------------------------- the jobs: real matches, plus what's still to come
  const jobs: Job[] = [];
  const doneEnd = new Map<string, number>();
  const groupMatches = d.matches.filter((m) => m.stage === 'group');
  const fixtures = groupMatches.length ? groupMatches
    : d.groups.length && d.entrants.some((e) => e.group_id) ? buildGroupFixtures(d.tournament.id, [...d.groups], d.entrants.filter((e) => e.group_id), cfg.lengths.group) : [];
  const virtualGroups = !groupMatches.length;
  for (const m of fixtures) {
    if (!m.player1_id || !m.player2_id) continue;
    if (m.status === 'complete') { doneEnd.set(m.id, m.completed_at ? Date.parse(m.completed_at) : now); continue; }
    const bo = whatIf.groupBestOf && m.status === 'pending' ? whatIf.groupBestOf : m.best_of;
    jobs.push({ id: m.id, label: `${name(m.player1_id)} v ${name(m.player2_id)}`, stage: 'group', round: 'G', ri: 0, slot: 0, order: m.order_no, p1: m.player1_id, p2: m.player2_id, bestOf: bo, deps: [], afterGroups: false, group: m.group_id, virtual: virtualGroups, fixed: fixedOf(m) });
  }
  function fixedOf(m: Match): Job['fixed'] {
    // a match being scored somewhere other than one of the plan's boards still keeps its players busy
    const onBoard = !!m.board && boards.includes(m.board);
    if (!onBoard && m.status !== 'live') return undefined;
    if (m.status === 'live') {
      // what's left: from the legs won so far and how long it has been on – not dart by dart
      const x = est(m.player1_id, m.player2_id, m.best_of, [m.p1_legs, m.p2_legs]);
      const byLegs = x.mean * 1000 - (x.legSeconds * 1000) / 2; // on average they're half-way through the current leg
      const byClock = est(m.player1_id, m.player2_id, m.best_of).mean * 1000 - (m.started_at ? now - Date.parse(m.started_at) : 0);
      const left = Math.max(60_000, byClock > 0 ? (byLegs + byClock) / 2 : byLegs);
      varOf.set(m.id, (x.sd * 1000) ** 2 * 0.5);
      return { board: onBoard ? m.board! : OFF_BOARD, start: m.started_at ? Date.parse(m.started_at) : now, end: now + left, status: 'live' };
    }
    if (m.status === 'pending' && m.player1_id && m.player2_id) return { board: m.board!, start: now, end: now + dur(m.best_of, m.player1_id, m.player2_id), status: 'called' };
  }
  // knockout (and plate): the real bracket if it's been drawn, else the bracket that will be drawn
  const koDrawn = d.matches.some((m) => m.stage === 'ko');
  for (const stage of ['ko', 'plate'] as const) {
    const real = d.matches.filter((m) => m.stage === stage);
    if (real.length || koDrawn) {
      for (const m of real) {
        if (m.status === 'complete') { doneEnd.set(m.id, m.completed_at ? Date.parse(m.completed_at) : now); continue; }
        const feeders = m.round === '3P' ? real.filter((x) => x.round === 'SF') : real.filter((x) => x.round_index === m.round_index - 1 && x.round !== '3P' && Math.floor(x.slot / 2) === m.slot);
        const bo = m.status === 'pending' ? koLen(m.round, stage, m.best_of) : m.best_of;
        jobs.push({ id: m.id, label: m.player1_id && m.player2_id ? `${name(m.player1_id)} v ${name(m.player2_id)}` : `${stage === 'plate' ? 'Plate ' : ''}${m.round === '3P' ? 'Third place' : roundLabel(m.round)}`, stage, round: m.round, ri: m.round_index, slot: m.slot, order: m.order_no, p1: m.player1_id, p2: m.player2_id, bestOf: bo, deps: feeders.map((x) => x.id), afterGroups: false, virtual: false, fixed: fixedOf(m) });
      }
    } else {
      const nGroups = d.groups.length || cfg.numGroups;
      const per = d.groups.length ? Math.max(0, ...d.groups.map((g) => d.entrants.filter((e) => e.group_id === g.id).length)) : cfg.playersPerGroup;
      const q = stage === 'ko' ? nGroups * Math.min(cfg.qualifiersPerGroup, per) : cfg.plate ? Math.max(0, d.groups.length ? d.entrants.filter((e) => e.group_id).length - nGroups * cfg.qualifiersPerGroup : nGroups * (per - cfg.qualifiersPerGroup)) : 0;
      if (q >= 2) virtualBracket(stage, q);
    }
  }
  function virtualBracket(stage: 'ko' | 'plate', q: number) {
    let size = 2; while (size < q) size *= 2;
    const order = bracketOrder(size);
    const ids: string[][] = [];
    let roundSize = size, ri = 0, n = 0;
    while (roundSize >= 2) {
      const round = roundName(roundSize);
      ids[ri] = [];
      for (let slot = 0; slot < roundSize / 2; slot++) {
        const id = `v-${stage}-${ri}-${slot}`;
        ids[ri].push(id);
        const bye = ri === 0 && (order[slot * 2] > q || order[slot * 2 + 1] > q);
        if (bye) { doneEnd.set(id, -1); continue; } // a bye takes no time (resolved when the knockout is drawn)
        const deps = ri === 0 ? [] : [ids[ri - 1][slot * 2], ids[ri - 1][slot * 2 + 1]];
        jobs.push({ id, label: `${stage === 'plate' ? 'Plate ' : ''}${round === 'F' ? 'Final' : round === 'SF' ? 'Semi-final' : round === 'QF' ? 'Quarter-final' : `Last ${roundSize}`}`, stage, round, ri, slot, order: 10_000 + n++, p1: null, p2: null, bestOf: koLen(round, stage, 0), deps, afterGroups: true, virtual: true });
      }
      roundSize /= 2; ri++;
    }
    if (stage === 'ko' && cfg.thirdPlace && size >= 4) {
      const sfs = ids[ri - 2] ?? [];
      jobs.push({ id: `v-${stage}-3p`, label: 'Third place', stage, round: '3P', ri: ri - 1, slot: 1, order: 10_000 + n++, p1: null, p2: null, bestOf: koLen('3P', stage, cfg.lengths['3P']), deps: sfs, afterGroups: true, virtual: true });
    }
  }

  // ---------------------------------------------------------- who can play when
  const away = awayPlayers(cfg);
  const gone = new Set(Object.entries(sc.players ?? {}).filter(([, t]) => t.gone).map(([p]) => p));
  const goneJobs = jobs.filter((j) => !j.fixed && ((j.p1 && gone.has(j.p1)) || (j.p2 && gone.has(j.p2))));
  for (const j of goneJobs) jobs.splice(jobs.indexOf(j), 1);
  const arrive = new Map<string, number>();
  const leave = new Map<string, number>();
  for (const [pid, t] of Object.entries(sc.players ?? {})) {
    const a = toAbs(t.arrive), l = toAbs(t.leave);
    // arrival only matters until they're marked here; overdue and still not here → assume a few minutes from now
    if (a !== null && away.has(pid)) arrive.set(pid, Math.max(a, now + 5 * MIN));
    if (l !== null) leave.set(pid, l);
  }
  const playerFree = new Map<string, number>();
  const lastEnd = new Map<string, number>(); // when each player's latest match ends (for spacing)
  for (const m of d.matches) if (m.status === 'complete' && m.completed_at) for (const p of [m.player1_id, m.player2_id]) if (p) lastEnd.set(p, Math.max(lastEnd.get(p) ?? 0, Date.parse(m.completed_at)));
  // a board that has just finished a game needs the changeover before the next one starts
  const lastDone = (b: string) => Math.max(0, ...d.matches.filter((m) => m.board === b && m.status === 'complete' && m.completed_at).map((m) => Date.parse(m.completed_at!)));
  const boardFree = new Map<string, number>(boards.map((b) => [b, Math.max(t0, lastDone(b) + changeover)]));
  const end = new Map<string, number>(doneEnd);
  const items: PlanItem[] = [];
  const boardVar = new Map<string, number>(boards.map((b) => [b, 0]));
  const place = (j: Job, board: string, s: number, e: number, status: PlanItem['status']) => {
    end.set(j.id, e);
    if (board !== OFF_BOARD) boardFree.set(board, Math.max(boardFree.get(board) ?? 0, e + changeover)); // calling, chalking, bull-up
    if (!varOf.has(j.id)) varOf.set(j.id, (est(j.p1, j.p2, j.bestOf).sd * 1000) ** 2);
    boardVar.set(board, (boardVar.get(board) ?? 0) + varOf.get(j.id)!);
    for (const p of [j.p1, j.p2]) if (p) { playerFree.set(p, e + rest); lastEnd.set(p, e); }
    items.push({ id: j.id, label: j.label, stage: j.stage, round: j.round, p1: j.p1, p2: j.p2, board, start: s, end: e, status, virtual: j.virtual, bestOf: j.bestOf });
  };
  // live and called matches keep their boards
  for (const j of jobs.filter((x) => x.fixed).sort((a, b) => a.fixed!.start - b.fixed!.start)) {
    const f = j.fixed!;
    const s = f.status === 'called' ? Math.max(boardFree.get(f.board) ?? t0, t0, ...[j.p1, j.p2].map((p) => (p ? arrive.get(p) ?? 0 : 0))) : f.start;
    const e = f.status === 'called' ? s + dur(j.bestOf, j.p1, j.p2) : Math.max(f.end, t0 + MIN);
    place(j, f.board, s, e, f.status);
  }
  let pending = jobs.filter((x) => !x.fixed);
  const groupJobs = jobs.filter((x) => x.stage === 'group').map((x) => x.id);
  const leaveRank = (j: Job) => Math.min(j.p1 ? leave.get(j.p1) ?? Infinity : Infinity, j.p2 ? leave.get(j.p2) ?? Infinity : Infinity);
  const ready = (j: Job, t: number, withRest = true): number | null => {
    if (j.deps.some((x) => !end.has(x))) return null;
    let r = t;
    for (const x of j.deps) r = Math.max(r, end.get(x)! + (j.ri === 0 ? 0 : MIN));
    if (j.afterGroups) {
      if (groupJobs.some((x) => !end.has(x))) return null;
      r = Math.max(r, Math.max(t0, ...groupJobs.map((x) => end.get(x)!)) + 5 * MIN); // a few minutes to draw the knockout
    }
    for (const p of [j.p1, j.p2]) if (p) r = Math.max(r, withRest ? playerFree.get(p) ?? 0 : lastEnd.get(p) ?? 0, arrive.get(p) ?? 0);
    return r;
  };
  // How the next match is chosen when a board frees up:
  //  1. only matches whose players are here (arrived) and free can start; the rest time is kept unless keeping it
  //     would leave the board standing empty – then a match can follow on straight away (back-to-back is fine)
  //  2. attendance first: players who have to leave early go before everyone else
  //  3. then the group schedule (fixture order)…
  //  4. …except a match where someone would play again straight away is passed over for the next one in the
  //     schedule whose players have sat out at least one match – so each player's games are spread out.
  //     If every match would mean someone playing back-to-back, the best-rested one goes.
  const groupDurs = jobs.filter((j) => j.stage === 'group').map((j) => dur(j.bestOf, j.p1, j.p2));
  const spacing = fast ? 0 : Math.max(rest, groupDurs.length ? groupDurs.reduce((a, b) => a + b, 0) / groupDurs.length : 0);
  // fast: whoever has the most games still to play goes first (they'd otherwise finish the night last)
  const left = new Map<string, number>();
  for (const j of jobs) if (!j.fixed) for (const p of [j.p1, j.p2]) if (p) left.set(p, (left.get(p) ?? 0) + 1);
  // the busier player decides; between equals, the busier pair
  const load = (j: Job) => { const a = j.p1 ? left.get(j.p1) ?? 0 : 0, b = j.p2 ? left.get(j.p2) ?? 0 : 0; return Math.max(a, b) * 100 + Math.min(a, b); };
  const restedFor = (j: Job, at: number) => Math.min(...[j.p1, j.p2].map((p) => (p && lastEnd.has(p) ? at - lastEnd.get(p)! : Infinity)));
  // a group's turn comes at its earliest unplayed fixture; if that game can't go on (someone isn't here),
  // the group's next playable game takes the turn instead of waiting for its own place in the list
  let turn = new Map<string, number>();
  const turnOf = (j: Job) => (j.group ? turn.get(j.group) ?? j.order : j.order);
  const priority = (a: Job, b: Job) => stageRank(a) - stageRank(b) || leaveRank(a) - leaveRank(b) || (fast ? load(b) - load(a) : 0) || a.ri - b.ri || turnOf(a) - turnOf(b) || a.order - b.order;
  let guard = 0;
  while (pending.length && guard++ < 5000) {
    const [board, t] = [...boardFree.entries()].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0], undefined, { numeric: true }))[0];
    turn = new Map();
    for (const j of pending) if (j.group) turn.set(j.group, Math.min(turn.get(j.group) ?? Infinity, j.order));
    let rmin = Infinity;
    const ready_: { j: Job; r: number }[] = [];
    for (const j of pending) { const r = ready(j, t); if (r !== null) { ready_.push({ j, r }); rmin = Math.min(rmin, r); } }
    if (!ready_.length) break;
    if (rmin > t) {
      // nothing rested is ready when the board frees up: rather than leave it empty, allow a quick turnaround
      const quick = pending.map((j) => ({ j, r: ready(j, t, false) })).filter((x): x is { j: Job; r: number } => x.r !== null);
      const qmin = Math.min(...quick.map((x) => x.r));
      if (qmin < rmin) { ready_.length = 0; ready_.push(...quick); rmin = qmin; }
    }
    const now_ = ready_.filter((x) => x.r === rmin).sort((a, b) => priority(a.j, b.j));
    const best = now_.find((x) => restedFor(x.j, rmin) >= spacing)
      ?? [...now_].sort((a, b) => restedFor(b.j, rmin) - restedFor(a.j, rmin) || priority(a.j, b.j))[0];
    place(best.j, board, best.r, best.r + dur(best.j.bestOf, best.j.p1, best.j.p2), 'planned');
    for (const p of [best.j.p1, best.j.p2]) if (p) left.set(p, (left.get(p) ?? 1) - 1);
    pending = pending.filter((x) => x !== best!.j);
  }
  function stageRank(j: Job) { return j.stage === 'group' ? 0 : j.stage === 'ko' ? 1 : 2; }

  items.sort((a, b) => a.start - b.start || a.board.localeCompare(b.board, undefined, { numeric: true }));
  const finish = Math.max(t0, ...items.map((i) => i.end));
  const gEnds = items.filter((i) => i.stage === 'group').map((i) => i.end);
  const groupsEnd = gEnds.length ? Math.max(...gEnds) : null;

  // ---------------------------------------------------------- warnings
  const warnings: Plan['warnings'] = [];
  const hhmm = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const finishBy = toAbs(sc.finishBy);
  const overBy = finishBy !== null && finish > finishBy ? Math.round((finish - finishBy) / MIN) : null;
  if (overBy) warnings.push({ level: 'warn', text: `Planned finish ${hhmm(finish)} – about ${overBy} min after your ${sc.finishBy} finish.` });
  for (const [pid, l] of leave) {
    const late = items.filter((i) => (i.p1 === pid || i.p2 === pid) && i.end > l);
    if (late.length) warnings.push({ level: 'warn', text: `${name(pid)} leaves at ${hhmm(l)} but ${late.length === 1 ? 'a match is' : `${late.length} matches are`} planned after that (last ends ${hhmm(Math.max(...late.map((i) => i.end)))}).`, players: [pid] });
  }
  for (const pid of gone) {
    const n = goneJobs.filter((j) => j.p1 === pid || j.p2 === pid).length;
    if (n) warnings.push({ level: 'warn', text: `${name(pid)} has gone home with ${n} match${n > 1 ? 'es' : ''} left – award walkovers or void them in Matches (left out of the plan).`, players: [pid] });
  }
  if (!cfg.boards?.length) warnings.push({ level: 'info', text: 'No boards set up – planned as if you have one board. Set your boards in Admin → Board caller.' });
  if (jobs.length > items.length) warnings.push({ level: 'info', text: `${jobs.length - items.length} match(es) couldn't be planned.` });
  // likely range: the spread of the board that finishes last
  const lastBoard = items.length ? items.reduce((a, b) => (b.end > a.end ? b : a)).board : boards[0];
  const spread = 1.28 * Math.sqrt(boardVar.get(lastBoard) ?? 0);
  // tonight's accuracy: predicted vs actual length of finished matches
  const doneTonight = d.matches.filter((m) => m.status === 'complete' && (m.result_type ?? 'played') === 'played' && m.started_at && m.completed_at && m.player1_id && m.player2_id && !M.untimed?.has(m.id));
  const errs = doneTonight.map((m) => ({ m, secs: (Date.parse(m.completed_at!) - Date.parse(m.started_at!)) / 1000 }))
    .filter((x) => x.secs > 60 && x.secs < 3 * 3600) // same as what the model learns from (no test taps, no forgotten matches)
    .map(({ m, secs }) => Math.abs(secs - est(m.player1_id, m.player2_id, m.best_of).mean) / 60);
  const accuracy = errs.length ? { mae: Math.round((errs.reduce((a, b) => a + b, 0) / errs.length) * 10) / 10, n: errs.length } : null;
  const legAvg = est(null, null, 1).mean / 60;
  return { items, start: t0, finish, groupsEnd, legMins: Math.round(legAvg * 10) / 10, learned: lm.learned || M.learnedFrom.matches > 0, boards, warnings, overBy, finishRange: [finish - spread, finish + spread], model: M, accuracy };
}

/** "What if" options when the night runs over: each with its planned finish. */
export function suggestions(d: TournamentData, now = Date.now(), model?: Model) {
  const cfg = d.tournament.config;
  const M = model ?? modelFor(d, [], now);
  const base = planNight(d, now, {}, M);
  const out: { id: string; text: string; finish: number; saves: number; whatIf: PlanWhatIf }[] = [];
  const add = (id: string, text: string, whatIf: PlanWhatIf) => {
    const p = planNight(d, now, whatIf, M);
    const saves = Math.round((base.finish - p.finish) / MIN);
    if (saves >= 5) out.push({ id, text, finish: p.finish, saves, whatIf });
  };
  const pendingGroups = d.matches.some((m) => m.stage === 'group' && m.status === 'pending') || !d.matches.length;
  if (pendingGroups && cfg.lengths.group >= 3) add('group', `Group matches best of ${cfg.lengths.group - 2} instead of ${cfg.lengths.group}`, { groupBestOf: cfg.lengths.group - 2 });
  if ((['R64', 'R32', 'R16', 'QF', 'SF'] as const).some((r) => (cfg.lengths[r] ?? 0) >= 3)) add('ko', 'Knockout rounds 2 legs shorter (final unchanged)', { koDelta: -2 });
  add('board', 'One more board', { extraBoards: 1 });
  if (cfg.schedule?.style !== 'fast' && (cfg.schedule?.restMins ?? DEFAULT_REST_MINS) > 0) add('rest', 'No minimum rest between matches', { restMins: 0 });
  return out.sort((a, b) => b.saves - a.saves);
}

// ------------------------------------------------------------------ groups by arrival
export interface GroupOption {
  id: 'current' | 'together' | 'balanced' | 'spread';
  label: string; why: string;
  groups: string[][];          // player ids per group, in group order
  finish: number; leaverIssues: number; score: number;
}

/** Fingerprint of who arrives / leaves when – the fixture order should be replanned when it changes. */
export const attendanceSig = (sc?: ScheduleConfig) => JSON.stringify(Object.entries(sc?.players ?? {}).filter(([, t]) => t.arrive || t.leave || t.gone).map(([p, t]) => [p, t.arrive ?? '', t.leave ?? '', !!t.here, !!t.gone]).sort());

/** Group sizes for n players in g groups: as even as possible, bigger groups first. */
export function groupSizes(n: number, g: number) { return Array.from({ length: g }, (_, i) => Math.floor(n / g) + (i < n % g ? 1 : 0)); }

/** Can the groups still be changed? Only before any group match has started (and no knockout). */
export function regroupBlocked(d: TournamentData): string | null {
  if (d.tournament.status === 'knockout' || d.tournament.status === 'complete') return 'The knockout has started';
  if (d.matches.some((m) => m.stage !== 'group')) return 'The knockout has been drawn';
  const started = d.matches.filter((m) => m.stage === 'group' && (m.status !== 'pending' || m.bull_up_winner_id || m.bull_up_skipped || m.marker_id)).length;
  if (started) return `${started} group match${started > 1 ? 'es have' : ' has'} already started`;
  if (d.groups.length < 2) return 'Needs at least 2 groups';
  return null;
}

/**
 * Ways to arrange the groups around arrival times, each planned through to a finish time:
 *  - together: latest arrivals share group(s), so the other groups can play from the start
 *  - balanced: same, but players arriving together are spread by seed across their groups
 *  - spread: late arrivals one per group (each group waits a little)
 *  - current: the groups as they are
 * Best first (earliest finish, fewest early-leaver problems).
 */
export function groupOptions(d: TournamentData, now = Date.now(), model?: Model): GroupOption[] {
  const cfg = d.tournament.config;
  const sc = cfg.schedule ?? {};
  const { start, toAbs } = nightClock(d, sc, now);
  const t0 = Math.max(now, start ?? now);
  const groups = [...d.groups].sort((a, b) => a.position - b.position);
  const players = d.entrants.map((e) => e.player_id);
  if (groups.length < 2 || players.length < groups.length * 2) return [];
  const seed = new Map(d.entrants.map((e) => [e.player_id, e.seed ?? 999]));
  const away = awayPlayers(cfg);
  const arrive = (p: string) => (away.has(p) ? Math.max(toAbs(sc.players?.[p]?.arrive) ?? t0, t0) : t0);
  const order = [...players].sort((a, b) => arrive(a) - arrive(b) || seed.get(a)! - seed.get(b)!);
  const sizes = groupSizes(players.length, groups.length);
  const M = model ?? modelFor(d, [], now);

  const chunk = (list: string[]) => { const out: string[][] = []; let i = 0; for (const n of sizes) { out.push(list.slice(i, i + n)); i += n; } return out; };
  const together = chunk(order);
  // balanced: players who arrive at the same time are dealt by seed (serpentine) across the groups they'd fill
  const balanced: string[][] = sizes.map(() => []);
  const tiers = new Map<number, string[]>();
  for (const p of order) { const k = arrive(p); tiers.set(k, [...(tiers.get(k) ?? []), p]); }
  let gi = 0;
  for (const [, tier] of [...tiers].sort((a, b) => a[0] - b[0])) {
    const bySeed = [...tier].sort((a, b) => seed.get(a)! - seed.get(b)!);
    // the groups this tier fills, in order, with their free places
    const span: number[] = []; let need = bySeed.length;
    for (let g = gi; g < sizes.length && need > 0; g++) { const free = sizes[g] - balanced[g].length; if (free > 0) { span.push(g); need -= free; } }
    let k = 0, dir = 1, pos = 0;
    while (k < bySeed.length) {
      const g = span[pos];
      if (balanced[g].length < sizes[g]) balanced[g].push(bySeed[k++]);
      pos += dir; if (pos >= span.length || pos < 0) { dir = -dir; pos += dir; }
      if (span.every((x) => balanced[x].length >= sizes[x])) break;
    }
    while (gi < sizes.length && balanced[gi].length >= sizes[gi]) gi++;
  }
  // spread: deal everyone in arrival order round the groups (serpentine), so late arrivals are one per group
  const spread: string[][] = sizes.map(() => []);
  { let pos = 0, dir = 1; for (const p of order) { while (spread[pos].length >= sizes[pos]) { pos += dir; if (pos >= sizes.length || pos < 0) { dir = -dir; pos += dir; } } spread[pos].push(p); pos += dir; if (pos >= sizes.length || pos < 0) { dir = -dir; pos += dir; } } }
  const current = groups.map((g) => d.entrants.filter((e) => e.group_id === g.id).sort((a, b) => a.group_pos - b.group_pos).map((e) => e.player_id));
  const currentOk = current.every((g) => g.length >= 2) && current.flat().length === players.length;

  const evaluate = (gs: string[][]) => {
    const entrants = d.entrants.map((e) => { const g = gs.findIndex((x) => x.includes(e.player_id)); return { ...e, group_id: groups[g].id, group_pos: gs[g].indexOf(e.player_id) }; });
    const p = planNight({ ...d, entrants, matches: d.matches.filter((m) => m.stage !== 'group') }, now, {}, M);
    const leaverIssues = p.warnings.filter((w) => /leaves at/.test(w.text)).length;
    return { finish: p.finish, leaverIssues, score: p.finish + leaverIssues * 10 * MIN };
  };
  const out: GroupOption[] = [];
  const seen = new Set<string>();
  const add = (id: GroupOption['id'], label: string, why: string, gs: string[][]) => {
    const sig = gs.map((g) => [...g].sort().join(',')).join('|');
    if (seen.has(sig)) return;
    seen.add(sig);
    out.push({ id, label, why, groups: gs, ...evaluate(gs) });
  };
  if (currentOk) add('current', 'Keep the current groups', 'No change.', current);
  add('balanced', 'Late arrivals together (seeds balanced)', 'Players arriving at the same time share groups, spread by seed; early groups play straight away.', balanced);
  add('together', 'Late arrivals together (by arrival only)', 'Groups filled strictly in arrival order.', together);
  add('spread', 'Late arrivals spread out', 'One late arrival per group; every group waits a little.', spread);
  return out.sort((a, b) => a.score - b.score);
}
