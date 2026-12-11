// 501 scoring engine. Pure functions: every derived number (remaining, busts,
// checkouts, leg winners, throwing order) is recomputed by replaying stored visits,
// so undo and corrections automatically fix everything downstream.
import type { Dart, LegRow, Match, OutRule, Visit } from './types';

export const IMPOSSIBLE_VISITS = new Set([163, 166, 169, 172, 173, 175, 176, 178, 179]);

export const dartValue = (d: Dart) => (d.s === 0 ? 0 : d.s * d.m);

export function dartLabel(d: Dart): string {
  if (d.s === 0) return 'Miss';
  if (d.s === 25) return d.m === 2 ? 'Bull' : '25';
  return (d.m === 3 ? 'T' : d.m === 2 ? 'D' : 'S') + d.s;
}

export function isFinishingDart(d: Dart, rule: OutRule): boolean {
  if (d.s === 0) return false;
  if (rule === 'straight') return true;
  if (rule === 'double') return d.m === 2;
  return d.m >= 2; // master: double or treble
}

// Every scoring dart on the board
const ALL_DARTS: Dart[] = [];
for (let s = 1; s <= 20; s++) for (const m of [1, 2, 3] as const) ALL_DARTS.push({ s, m });
ALL_DARTS.push({ s: 25, m: 1 }, { s: 25, m: 2 });

const oneDartFinishCache: Record<OutRule, Set<number>> = {
  double: new Set(), straight: new Set(), master: new Set(),
};
for (const rule of ['double', 'straight', 'master'] as OutRule[])
  for (const d of ALL_DARTS) if (isFinishingDart(d, rule)) oneDartFinishCache[rule].add(dartValue(d));

export const canFinishOneDart = (rem: number, rule: OutRule) => oneDartFinishCache[rule].has(rem);

/** A score that can never be checked out (e.g. 1 on double-out). */
export const isDeadScore = (rem: number, rule: OutRule) => rule !== 'straight' && rem === 1;

// ---- checkout routes -------------------------------------------------------
const setupPenalty = (d: Dart) => {
  // Prefer big trebles and singles that leave good doubles
  if (d.m === 3) return [0, 1, 2, 3].includes(20 - d.s) ? (20 - d.s) : 10 + (20 - d.s);
  if (d.s === 25) return d.m === 2 ? 25 : 18;
  if (d.m === 1) return 30 + (20 - d.s);
  return 40;
};
const DOUBLE_PREF = [20, 16, 18, 10, 12, 8, 14, 19, 17, 15, 13, 11, 9, 6, 4, 7, 5, 3, 2, 1, 25];
const finishPenalty = (d: Dart) => (d.m === 2 ? DOUBLE_PREF.indexOf(d.s) : 30 + (d.m === 3 ? 0 : 10));

const routeCache = new Map<string, Dart[] | null>();

/** Suggested checkout for `rem` with `darts` darts left, or null if not possible. */
export function checkoutRoute(rem: number, rule: OutRule, darts = 3): Dart[] | null {
  const key = `${rule}:${rem}:${darts}`;
  if (routeCache.has(key)) return routeCache.get(key)!;
  let best: Dart[] | null = null;
  let bestCost = Infinity;
  const finishers = ALL_DARTS.filter((d) => isFinishingDart(d, rule));
  const consider = (route: Dart[]) => {
    const last = route[route.length - 1];
    const cost = route.length * 1000 + finishPenalty(last) * 3 + route.slice(0, -1).reduce((a, d) => a + setupPenalty(d), 0);
    if (cost < bestCost) { bestCost = cost; best = route; }
  };
  for (const f of finishers) if (dartValue(f) === rem) consider([f]);
  if (!best && darts >= 2)
    for (const a of ALL_DARTS) for (const f of finishers) if (dartValue(a) + dartValue(f) === rem) consider([a, f]);
  if (!best && darts >= 3)
    for (const a of ALL_DARTS) for (const b of ALL_DARTS) {
      const left = rem - dartValue(a) - dartValue(b);
      if (left <= 0 || left > 60) continue;
      for (const f of finishers) if (dartValue(f) === left) consider([a, b, f]);
    }
  routeCache.set(key, best);
  return best;
}

export const minDartsToFinish = (rem: number, rule: OutRule) => {
  for (let n = 1; n <= 3; n++) if (checkoutRoute(rem, rule, n)) return n;
  return Infinity;
};

/**
 * Most darts that can have been thrown at a finishing double in a visit of `darts` darts from `rem`.
 * The first (minDartsToFinish - 1) darts must be set-up darts, e.g. 141 → 1, 100 → 2, 40 → 3.
 */
export function maxDoubleAttempts(rem: number, rule: OutRule, darts = 3) {
  const need = minDartsToFinish(rem, rule);
  if (!Number.isFinite(need)) return 0;
  return Math.max(0, Math.min(darts, darts - (need - 1)));
}

// ---- visit evaluation ------------------------------------------------------
export interface VisitResult {
  /** double-in: this visit hit the opening double */
  openedIn?: boolean;
  scored: number;       // points counted (0 on bust)
  before: number;
  after: number;
  bust: boolean;
  checkout: boolean;
  darts: number;        // darts actually thrown (partial on checkout/bust)
  dblAttempts: number;  // darts thrown at a finish
  error?: string;
}

export type VisitInput = Pick<Visit, 'darts' | 'total' | 'darts_used' | 'dbl_attempts'> & { bust?: boolean };

/** A double (or the bull) – what it takes to start scoring in a double-in game. */
export const isDoubleDart = (d: Dart) => d.m === 2 && d.s > 0;

/**
 * `needIn`: double-in game and this player hasn't started scoring yet this leg. Darts only count
 * from the first double; anything before it scores nothing. Typed totals are taken as the score
 * counted from the opening double (0 = no double yet).
 */
export function evalVisit(before: number, v: VisitInput, rule: OutRule, needIn = false): VisitResult {
  if (needIn && v.darts && v.darts.length) {
    const k = v.darts.findIndex(isDoubleDart);
    if (k < 0) return { scored: 0, before, after: before, bust: false, checkout: false, darts: v.darts.length, dblAttempts: 0, error: v.darts.length < 3 ? 'Visit incomplete' : undefined, openedIn: false };
    const rest = evalVisit(before, { ...v, darts: v.darts.slice(k) }, rule, false);
    return { ...rest, darts: rest.darts + k, openedIn: !rest.bust };
  }
  if (needIn) {
    const t = v.total;
    if (t === 0 && !v.bust) return { scored: 0, before, after: before, bust: false, checkout: false, darts: v.darts_used || 3, dblAttempts: 0, openedIn: false };
    if (t === 1) return { scored: 0, before, after: before, bust: false, checkout: false, darts: 3, dblAttempts: 0, error: 'A double-in visit scores at least 2' };
    const r = evalVisit(before, v, rule, false);
    return { ...r, openedIn: !r.bust && !r.error };
  }
  if (v.darts && v.darts.length) {
    let rem = before;
    let attempts = 0;
    for (let i = 0; i < v.darts.length; i++) {
      const d = v.darts[i];
      if (canFinishOneDart(rem, rule)) attempts++;
      const next = rem - dartValue(d);
      const isLast = i === v.darts.length - 1;
      if (next < 0 || isDeadScore(next, rule) || (next === 0 && !isFinishingDart(d, rule))) {
        return { scored: 0, before, after: before, bust: true, checkout: false, darts: i + 1, dblAttempts: attempts,
          error: isLast ? undefined : 'Darts entered after a bust' };
      }
      if (next === 0) {
        return { scored: before, before, after: 0, bust: false, checkout: true, darts: i + 1, dblAttempts: attempts,
          error: isLast ? undefined : 'Darts entered after checkout' };
      }
      rem = next;
    }
    const error = v.darts.length < 3 ? 'Visit incomplete' : undefined;
    return { scored: before - rem, before, after: rem, bust: false, checkout: false, darts: v.darts.length, dblAttempts: attempts, error };
  }

  const t = v.total;
  if (!Number.isInteger(t) || t < 0 || t > 180 || IMPOSSIBLE_VISITS.has(t))
    return { scored: 0, before, after: before, bust: false, checkout: false, darts: 3, dblAttempts: 0, error: `${t} is not a possible score` };
  const after = before - t;
  if (v.bust || after < 0 || isDeadScore(after, rule)) {
    return { scored: 0, before, after: before, bust: true, checkout: false, darts: 3, dblAttempts: Math.min(v.dbl_attempts || 0, maxDoubleAttempts(before, rule)) };
  }
  if (after === 0) {
    const need = minDartsToFinish(before, rule);
    const used = v.darts_used || 3;
    if (need > 3) return { scored: 0, before, after: before, bust: true, checkout: false, darts: 3, dblAttempts: 0, error: `${before} cannot be checked out` };
    if (used < need) return { scored: 0, before, after: before, bust: false, checkout: false, darts: used, dblAttempts: 0, error: `${before} needs at least ${need} darts` };
    return { scored: t, before, after: 0, bust: false, checkout: true, darts: used, dblAttempts: Math.min(Math.max(1, v.dbl_attempts || 1), maxDoubleAttempts(before, rule, used)) };
  }
  return { scored: t, before, after, bust: false, checkout: false, darts: 3, dblAttempts: Math.min(v.dbl_attempts || 0, maxDoubleAttempts(before, rule)) };
}

// ---- match replay ----------------------------------------------------------
export interface ScoredVisit extends VisitResult { visit: Visit; visitNoInLeg: number /* this player's nth visit in leg */ }

export interface LegState {
  legNo: number;
  starter: string;
  visits: ScoredVisit[];
  winner: string | null;
  remaining: Record<string, number>;
  /** double-in: who has started scoring this leg (always true in a straight-in game) */
  opened: Record<string, boolean>;
}

export interface MatchState {
  p1: string; p2: string;
  legsToWin: number;
  legs: LegState[];
  legsWon: Record<string, number>;
  complete: boolean;
  winner: string | null;
  needsBullUp: boolean;       // initial bull-up not recorded
  needsDecidingBullUp: boolean;
  currentLeg: LegState | null;
  currentThrower: string | null;
  errors: string[];
}

/** `startScore` may be a number, or a function giving each player's own start (handicaps). */
export function replayMatch(match: Match, legRows: LegRow[], visits: Visit[], startScore: number | ((pid: string) => number), rule: OutRule, opts: { alternateStart: boolean; decidingLegBullUp: boolean; doubleIn?: boolean }): MatchState {
  const p1 = match.player1_id!, p2 = match.player2_id!;
  const legsToWin = Math.ceil(match.best_of / 2);
  const firstStarter = match.bull_up_winner_id ?? (match.bull_up_skipped ? p1 : null);
  const st: MatchState = {
    p1, p2, legsToWin, legs: [], legsWon: { [p1]: 0, [p2]: 0 }, complete: false, winner: null,
    needsBullUp: !firstStarter, needsDecidingBullUp: false, currentLeg: null, currentThrower: null, errors: [],
  };
  if (!firstStarter) return st;
  const other = (p: string) => (p === p1 ? p2 : p1);
  const byLeg = new Map<number, Visit[]>();
  for (const v of visits) {
    if (v.match_id !== match.id) continue;
    if (!byLeg.has(v.leg_no)) byLeg.set(v.leg_no, []);
    byLeg.get(v.leg_no)!.push(v);
  }
  for (const list of byLeg.values()) list.sort((a, b) => a.seq - b.seq);
  const rowFor = (n: number) => legRows.find((l) => l.match_id === match.id && l.leg_no === n);

  for (let legNo = 1; ; legNo++) {
    const deciding = st.legsWon[p1] === legsToWin - 1 && st.legsWon[p2] === legsToWin - 1 && legNo > 1;
    const row = rowFor(legNo);
    const legVisits = byLeg.get(legNo) ?? [];
    let starter: string;
    if (row) starter = row.starter_id;
    else if (deciding && opts.decidingLegBullUp) {
      if (legVisits.length === 0) { st.needsDecidingBullUp = true; return st; }
      starter = legVisits[0].player_id;
    } else starter = opts.alternateStart ? (legNo % 2 === 1 ? firstStarter : other(firstStarter)) : firstStarter;

    const start = (pid: string) => (typeof startScore === 'function' ? startScore(pid) : startScore);
    const leg: LegState = { legNo, starter, visits: [], winner: null, remaining: { [p1]: start(p1), [p2]: start(p2) }, opened: { [p1]: !opts.doubleIn, [p2]: !opts.doubleIn } };
    const count: Record<string, number> = { [p1]: 0, [p2]: 0 };
    let expected = starter;
    for (const v of legVisits) {
      if (leg.winner) { st.errors.push(`Leg ${legNo}: visit after the leg was won`); break; }
      if (v.player_id !== expected) st.errors.push(`Leg ${legNo}: visit ${v.seq} thrown out of turn`);
      const r = evalVisit(leg.remaining[v.player_id], v, rule, !leg.opened[v.player_id]);
      if (r.openedIn) leg.opened[v.player_id] = true;
      if (r.error && !(r.error === 'Visit incomplete')) st.errors.push(`Leg ${legNo}: ${r.error}`);
      count[v.player_id]++;
      leg.visits.push({ ...r, visit: v, visitNoInLeg: count[v.player_id] });
      leg.remaining[v.player_id] = r.after;
      if (r.checkout) leg.winner = v.player_id;
      expected = other(v.player_id);
    }
    st.legs.push(leg);
    if (leg.winner) {
      st.legsWon[leg.winner]++;
      if (st.legsWon[leg.winner] >= legsToWin) {
        st.complete = true; st.winner = leg.winner;
        // Any stray visits in later legs are errors
        for (const n of byLeg.keys()) if (n > legNo) st.errors.push(`Leg ${n}: visits after match end`);
        return st;
      }
      continue;
    }
    st.currentLeg = leg;
    st.currentThrower = expected;
    for (const n of byLeg.keys()) if (n > legNo) st.errors.push(`Leg ${n}: visits before leg ${legNo} finished`);
    return st;
  }
}

export const threeDartAvg = (points: number, darts: number) => (darts ? (points / darts) * 3 : 0);
