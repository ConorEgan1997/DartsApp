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
// Double-out: the standard checkout card (as printed on the Flight Club card, 41–170), so suggestions are the
// ones players actually go for – e.g. 55 = 15 D20, never T5 D20. Odd scores up to 40 use the usual
// "leave a good double" set-ups.
const CARD = `
170 T20 T20 BULL|167 T20 T19 BULL|164 T20 T18 BULL|161 T20 T17 BULL|160 T20 T20 D20|158 T20 T20 D19
157 T20 T19 D20|156 T20 T20 D18|155 T20 T19 D19|154 T20 T18 D20|153 T20 T19 D18|152 T20 T20 D16
151 T20 T17 D20|150 T20 T18 D18|149 T20 T19 D16|148 T20 T16 D20|147 T20 T17 D18|146 T20 T18 D16
145 T20 T15 D20|144 T20 T20 D12|143 T20 T17 D16|142 T17 T17 D20|141 T20 T19 D12|140 T20 T20 D10
139 T20 T13 D20|138 T19 T19 D12|137 T20 T19 D10|136 T20 T20 D8|135 BULL T15 D20|134 T17 T17 D16
133 T20 T19 D8|132 T20 T16 D12|131 T20 T13 D16|130 T20 T18 D8|129 T19 T16 D12|128 T18 T14 D16
127 T20 T17 D8|126 T19 T19 D6|125 BULL 25 BULL|124 T20 T16 D8|123 T19 T16 D9|122 T18 T18 D7
121 T20 T11 D14|120 T20 20 D20|119 T19 T10 D16|118 T20 18 D20|117 T20 17 D20|116 T20 16 D20
115 T20 15 D20|114 T20 14 D20|113 T20 13 D20|112 T20 12 D20|111 T20 11 D20|110 T20 10 D20
109 T20 9 D20|108 T20 16 D16|107 T19 18 D16|106 T20 14 D16|105 T19 16 D16|104 T16 16 D20
103 T19 10 D18|102 T20 10 D16|101 T20 9 D16|99 T19 10 D16
100 T20 D20|98 T20 D19|97 T19 D20|96 T20 D18|95 T19 D19|94 T18 D20|93 T19 D18|92 T20 D16|91 T17 D20
90 T18 D18|89 T19 D16|88 T20 D14|87 T17 D18|86 T18 D16|85 T15 D20|84 T20 D12|83 T17 D16|82 BULL D16
81 T19 D12|80 T20 D10|79 T13 D20|78 T18 D12|77 T19 D10|76 T20 D8|75 T17 D12|74 T14 D16|73 T19 D8
72 T16 D12|71 T13 D16|70 T18 D8|69 T19 D6|68 T20 D4|67 T17 D8|66 T10 D18|65 T11 D16|64 T16 D8
63 T13 D12|62 T10 D16|61 T15 D8|60 20 D20|59 19 D20|58 18 D20|57 17 D20|56 16 D20|55 15 D20|54 14 D20
53 13 D20|52 20 D16|51 19 D16|50 18 D16|49 17 D16|48 16 D16|47 15 D16|46 14 D16|45 13 D16|44 12 D16
43 11 D16|42 10 D16|41 9 D16
39 7 D16|37 5 D16|35 3 D16|33 1 D16|31 15 D8|29 13 D8|27 11 D8|25 9 D8|23 7 D8|21 5 D8|19 3 D8
17 1 D8|15 7 D4|13 5 D4|11 3 D4|9 1 D4|7 3 D2|5 1 D2|3 1 D1`;
const parseDart = (t: string): Dart => (t === 'BULL' ? { s: 25, m: 2 } : t[0] === 'T' ? { s: +t.slice(1), m: 3 } : t[0] === 'D' ? { s: +t.slice(1), m: 2 } : { s: +t, m: 1 });
export const CHECKOUT_CARD = new Map<number, Dart[]>();
for (const e of CARD.trim().split(/[|\n]/)) { const [n, ...ds] = e.trim().split(' '); CHECKOUT_CARD.set(+n, ds.map(parseDart)); }
for (let n = 2; n <= 40; n += 2) CHECKOUT_CARD.set(n, [{ s: n / 2, m: 2 }]);

const setupPenalty = (d: Dart) => {
  // Singles are the easy, big targets; only use a treble when it's needed (and then the big ones)
  if (d.m === 1 && d.s <= 20) return 5 + (20 - d.s) / 10;
  if (d.m === 3) return [0, 1, 2, 3].includes(20 - d.s) ? 10 + (20 - d.s) : 20 + (20 - d.s);
  if (d.s === 25) return d.m === 2 ? 25 : 18;
  return 40;
};
const DOUBLE_PREF = [20, 16, 18, 10, 12, 8, 14, 19, 17, 15, 13, 11, 9, 6, 4, 7, 5, 3, 2, 1, 25];
const finishPenalty = (d: Dart) => (d.m === 2 ? DOUBLE_PREF.indexOf(d.s) : 30 + (d.m === 3 ? 0 : 10));

const routeCache = new Map<string, Dart[] | null>();

/** Suggested checkout for `rem` with `darts` darts left, or null if not possible. */
export function checkoutRoute(rem: number, rule: OutRule, darts = 3): Dart[] | null {
  if (rule === 'double') {
    const card = CHECKOUT_CARD.get(rem);
    if (card && card.length <= darts) return card;
  }
  return searchRoute(rem, rule, darts);
}

/** Fewest-darts route, preferring singles for set-ups and good doubles to finish. */
function searchRoute(rem: number, rule: OutRule, darts: number): Dart[] | null {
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
  for (let n = 1; n <= 3; n++) if (searchRoute(rem, rule, n)) return n;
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
