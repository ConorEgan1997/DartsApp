// Verifies every statistic two ways:
//  1. a hand-worked match (the real Lawlor v Dixie match) with expected numbers written out by hand
//  2. thousands of random matches, where the generator records the true numbers as it plays
//     using its OWN rule implementation (no app scoring code), then the app's stats are compared.
import { describe, expect, it } from 'vitest';
import { computeStats } from '../src/lib/stats';
import { blankMatch } from '../src/lib/tournament';
import type { Dart, Match, OutRule, TournamentConfig, Visit } from '../src/lib/types';
import { defaultConfig } from '../src/lib/tournament';

// ---------------------------------------------------------------- 1. hand-worked match
describe('hand-checked match: Lawlor v Dixie (best of 3, Dixie wins 2-0)', () => {
  const cfg = defaultConfig();
  const m: Match = { ...blankMatch({ tournament_id: 't', stage: 'group', round: 'G', best_of: 3, player1_id: 'L', player2_id: 'D' }), id: 'm', bull_up_winner_id: 'D', status: 'complete', winner_id: 'D', p1_legs: 0, p2_legs: 2 };
  let seq = 0;
  const tv = (leg: number, p: string, total: number, extra: Partial<Visit> = {}): Visit => ({ id: String(seq), match_id: 'm', tournament_id: 't', leg_no: leg, seq: seq++, player_id: p, darts: null, total, darts_used: 3, dbl_attempts: 0, ...extra });
  const visits = [
    // leg 1 – Dixie threw first (won the bull-up). The 3 "darts at double" is what the old pop-up allowed.
    tv(1, 'D', 180), tv(1, 'L', 180), tv(1, 'D', 180), tv(1, 'L', 180), tv(1, 'D', 141, { darts_used: 3, dbl_attempts: 3 }),
    // leg 2 – Lawlor throws first
    tv(2, 'L', 180), tv(2, 'D', 180), tv(2, 'L', 0), tv(2, 'D', 180), tv(2, 'L', 180), tv(2, 'D', 141, { darts_used: 3, dbl_attempts: 1 }),
  ];
  const s = computeStats([{ match: m, tournament: { config: cfg } }], [], visits);
  const L = s.get('L')!, D = s.get('D')!;

  it('Dixie', () => {
    expect(D.points).toBe(1002);           // two legs of 501
    expect(D.darts).toBe(18);              // 6 visits x 3
    expect(D.avg).toBeCloseTo(167, 10);    // 1002 / 18 * 3
    expect(D.first9).toBeCloseTo(167, 10); // all 3 visits of each leg are within the first 9 darts
    expect([D.n180, D.n140, D.n100, D.n80]).toEqual([4, 2, 0, 0]); // two 141 checkouts are 140+ visits
    expect(D.highestVisit).toBe(180);
    expect(D.highestCheckout).toBe(141);
    expect([D.checkouts, D.checkoutAttempts]).toEqual([2, 2]); // 141 allows only 1 dart at a double
    expect(D.checkoutPct).toBe(100);
    expect(D.bestLeg).toBe(9);
    expect(D.maxConsec180).toBe(2);
    expect([D.legsPlayed, D.legsWon, D.legWinPct]).toEqual([2, 2, 100]);
    expect([D.matchesPlayed, D.matchesWon, D.matchesLost, D.matchWinPct]).toEqual([1, 1, 0, 100]);
    expect(D.highestMatchAvg).toBeCloseTo(167, 10);
  });
  it('Lawlor', () => {
    expect(L.points).toBe(720);
    expect(L.darts).toBe(15);
    expect(L.avg).toBeCloseTo(144, 10);
    expect(L.first9).toBeCloseTo(144, 10);
    expect([L.n180, L.n140, L.n100, L.n80]).toEqual([4, 0, 0, 0]);
    expect(L.highestCheckout).toBe(0);
    expect([L.checkouts, L.checkoutAttempts, L.checkoutPct]).toEqual([0, 0, 0]);
    expect(L.bestLeg).toBeNull();
    expect(L.maxConsec180).toBe(3);        // 180 (leg 1), 180 (leg 1), 180 (leg 2) before the 0
    expect([L.legsPlayed, L.legsWon, L.legWinPct]).toEqual([2, 0, 0]);
    expect([L.matchesPlayed, L.matchesWon, L.matchesLost, L.matchWinPct]).toEqual([1, 0, 1, 0]);
    expect(L.highestMatchAvg).toBeCloseTo(144, 10);
  });
});

// ---------------------------------------------------------------- 2. independent reference
// Everything below re-implements the darts rules from scratch.
const SINGLES = [...Array.from({ length: 20 }, (_, i) => i + 1), 25];
const DOUBLES = [...Array.from({ length: 20 }, (_, i) => 2 * (i + 1)), 50];
const TREBLES = Array.from({ length: 20 }, (_, i) => 3 * (i + 1));
const ANY_DART = [0, ...SINGLES, ...DOUBLES, ...TREBLES];
const finishValues = (rule: OutRule) => new Set(rule === 'double' ? DOUBLES : rule === 'master' ? [...DOUBLES, ...TREBLES] : [...SINGLES, ...DOUBLES, ...TREBLES]);
function minDarts(rem: number, rule: OutRule) {
  const f = finishValues(rule);
  if (f.has(rem)) return 1;
  for (const a of ANY_DART) if (f.has(rem - a)) return 2;
  for (const a of ANY_DART) for (const b of ANY_DART) if (f.has(rem - a - b)) return 3;
  return 99;
}
const isFinishingDart = (d: Dart, rule: OutRule) => d.s !== 0 && (rule === 'straight' || (rule === 'double' ? d.m === 2 : d.m >= 2));
const val = (d: Dart) => (d.s === 0 ? 0 : d.s * d.m);

interface Truth { points: number; darts: number; f9p: number; f9d: number; att: number; co: number; hc: number; hv: number; b: number[]; consec: number; maxConsec: number; legsPlayed: number; legsWon: number; bestLeg: number | null; mp: number; mw: number; hma: number }
const newTruth = (): Truth => ({ points: 0, darts: 0, f9p: 0, f9d: 0, att: 0, co: 0, hc: 0, hv: 0, b: [0, 0, 0, 0], consec: 0, maxConsec: 0, legsPlayed: 0, legsWon: 0, bestLeg: null, mp: 0, mw: 0, hma: 0 });

let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
const int = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));
const randomDart = (): Dart => { const r = rnd(); if (r < 0.06) return { s: 0, m: 1 }; if (r < 0.1) return { s: 25, m: rnd() < 0.5 ? 1 : 2 }; return { s: int(1, 20), m: pick([1, 1, 1, 2, 3, 3] as (1 | 2 | 3)[]) }; };
function finishingDartFor(rem: number, rule: OutRule): Dart | null {
  if (rule !== 'straight' && rem === 50) return { s: 25, m: 2 };
  if (rem % 2 === 0 && rem <= 40) return { s: rem / 2, m: 2 };
  if (rule !== 'double' && rem % 3 === 0 && rem <= 60) return { s: rem / 3, m: 3 };
  if (rule === 'straight' && rem <= 20) return { s: rem, m: 1 };
  return null;
}

/** Plays one random match, returns stored visits + true per-player numbers. */
function playMatch(id: string, cfg: TournamentConfig, finish: boolean) {
  const rule = cfg.outRule;
  const bestOf = pick([1, 3, 5, 7]);
  const toWin = Math.ceil(bestOf / 2);
  const p = ['A' + id, 'B' + id];
  const bull = pick(p);
  const truth: Record<string, Truth> = { [p[0]]: newTruth(), [p[1]]: newTruth() };
  const visits: Visit[] = [];
  const won: Record<string, number> = { [p[0]]: 0, [p[1]]: 0 };
  const matchPts: Record<string, number> = { [p[0]]: 0, [p[1]]: 0 }, matchDarts: Record<string, number> = { [p[0]]: 0, [p[1]]: 0 };
  const stopAfter = finish ? Infinity : int(1, 25);
  let total = 0;
  for (let leg = 1; won[p[0]] < toWin && won[p[1]] < toWin; leg++) {
    const starter = cfg.alternateStart ? (leg % 2 === 1 ? bull : p.find((x) => x !== bull)!) : bull;
    let thrower = starter;
    const rem: Record<string, number> = { [p[0]]: cfg.startScore, [p[1]]: cfg.startScore };
    const legDarts: Record<string, number> = { [p[0]]: 0, [p[1]]: 0 };
    const nth: Record<string, number> = { [p[0]]: 0, [p[1]]: 0 };
    let seq = 0;
    for (;;) {
      if (total++ >= stopAfter) return { visits, truth, bestOf, bull, complete: false, winner: null, won };
      const T = truth[thrower];
      const before = rem[thrower];
      let scored = 0, darts = 3, att = 0, checkout = false;
      const v: Visit = { id: `${id}-${leg}-${seq}`, match_id: id, tournament_id: 't', leg_no: leg, seq: seq++, player_id: thrower, darts: null, total: 0, darts_used: 3, dbl_attempts: 0, bust: false };
      if (rnd() < 0.5) {
        // dart by dart
        const ds: Dart[] = [];
        let r = before, bust = false;
        for (let i = 0; i < 3; i++) {
          const fin = finishingDartFor(r, rule);
          const d = fin && rnd() < 0.45 ? fin : r > 60 && rnd() < 0.5 ? { s: 20, m: 3 as const } : randomDart();
          ds.push(d);
          if (finishValues(rule).has(r)) att++;
          const next = r - val(d);
          if (next < 0 || (next === 1 && rule !== 'straight') || (next === 0 && !isFinishingDart(d, rule))) { bust = true; break; }
          if (next === 0) { checkout = true; break; }
          r = next;
        }
        v.darts = ds; darts = ds.length; scored = bust ? 0 : before - r + (checkout ? r : 0);
        if (checkout) scored = before;
      } else {
        // visit total (as the keypad would allow it)
        let t: number;
        do { t = val(randomDart()) + val(randomDart()) + val(randomDart()); if (rnd() < 0.25 && minDarts(before, rule) <= 3) t = before; }
        while (t === before && minDarts(before, rule) > 3);
        const need = minDarts(before, rule);
        const maxAtt = need <= 3 ? 3 - (need - 1) : 0;
        v.total = t;
        if (t === before && rnd() < 0.15) { v.bust = true; att = int(0, maxAtt); v.dbl_attempts = att; }
        else if (t > before || (before - t === 1 && rule !== 'straight')) { att = int(0, maxAtt); v.dbl_attempts = att; }
        else if (t === before) {
          checkout = true; scored = t; darts = int(need, 3); v.darts_used = darts;
          att = int(1, darts - (need - 1)); v.dbl_attempts = att;
        } else { scored = t; att = int(0, maxAtt); v.dbl_attempts = att; }
      }
      visits.push(v);
      // truth
      nth[thrower]++;
      T.points += scored; T.darts += darts; T.att += att; legDarts[thrower] += darts;
      matchPts[thrower] += scored; matchDarts[thrower] += darts;
      if (nth[thrower] <= 3) { T.f9p += scored; T.f9d += darts; }
      T.hv = Math.max(T.hv, scored);
      if (scored === 180) T.b[0]++; else if (scored >= 140) T.b[1]++; else if (scored >= 100) T.b[2]++; else if (scored >= 80) T.b[3]++;
      T.consec = scored === 180 ? T.consec + 1 : 0; T.maxConsec = Math.max(T.maxConsec, T.consec);
      rem[thrower] -= scored;
      if (checkout) {
        T.co++; T.hc = Math.max(T.hc, scored);
        won[thrower]++;
        for (const q of p) truth[q].legsPlayed++;
        T.legsWon++;
        T.bestLeg = T.bestLeg === null ? legDarts[thrower] : Math.min(T.bestLeg, legDarts[thrower]);
        break;
      }
      thrower = p.find((x) => x !== thrower)!;
    }
  }
  const winner = won[p[0]] > won[p[1]] ? p[0] : p[1];
  for (const q of p) {
    truth[q].mp++; if (q === winner) truth[q].mw++;
    truth[q].hma = matchDarts[q] ? (matchPts[q] / matchDarts[q]) * 3 : 0;
  }
  return { visits, truth, bestOf, bull, complete: true, winner, won };
}

describe('random matches: app statistics = independently computed truth', () => {
  for (const rule of ['double', 'master', 'straight'] as OutRule[]) {
    it(`${rule}-out, 400 matches (some unfinished), mixed dart/total entry`, () => {
      for (let i = 0; i < 400; i++) {
        const cfg = { ...defaultConfig(), outRule: rule, startScore: pick([301, 501, 701]), alternateStart: rnd() < 0.8 };
        const id = `${rule}${i}`;
        const g = playMatch(id, cfg, rnd() < 0.85);
        const p1 = 'A' + id, p2 = 'B' + id;
        const m: Match = {
          ...blankMatch({ tournament_id: 't', stage: 'group', round: 'G', best_of: g.bestOf, player1_id: p1, player2_id: p2 }),
          id, bull_up_winner_id: g.bull, status: g.complete ? 'complete' : 'live', winner_id: g.winner, p1_legs: g.won[p1], p2_legs: g.won[p2],
        };
        const stats = computeStats([{ match: m, tournament: { config: cfg } }], [], g.visits);
        for (const q of [p1, p2]) {
          const s = stats.get(q)!, T = g.truth[q];
          const ctx = `${id} ${q}`;
          expect([s.points, s.darts], ctx).toEqual([T.points, T.darts]);
          expect(s.avg, ctx).toBeCloseTo(T.darts ? (T.points / T.darts) * 3 : 0, 9);
          expect(s.first9, ctx).toBeCloseTo(T.f9d ? (T.f9p / T.f9d) * 3 : 0, 9);
          expect([s.checkouts, s.checkoutAttempts, s.highestCheckout], ctx).toEqual([T.co, T.att, T.hc]);
          expect(s.checkoutPct, ctx).toBeCloseTo(T.att ? (T.co / T.att) * 100 : 0, 9);
          expect([s.highestVisit, s.n180, s.n140, s.n100, s.n80, s.maxConsec180], ctx).toEqual([T.hv, ...T.b, T.maxConsec]);
          expect([s.legsPlayed, s.legsWon, s.bestLeg], ctx).toEqual([T.legsPlayed, T.legsWon, T.bestLeg]);
          expect([s.matchesPlayed, s.matchesWon, s.matchesLost], ctx).toEqual(g.complete ? [T.mp, T.mw, T.mp - T.mw] : [0, 0, 0]);
          if (g.complete) expect(s.highestMatchAvg, ctx).toBeCloseTo(T.hma, 9);
        }
      }
    });
  }

  it('career totals across many matches = sum of the parts', () => {
    const cfg = { ...defaultConfig() };
    const all: { match: Match; tournament: { config: TournamentConfig } }[] = [];
    const visits: Visit[] = [];
    const sum = newTruth();
    let best: number | null = null, hma = 0;
    for (let i = 0; i < 60; i++) {
      const id = `c${i}`;
      const g = playMatch(id, cfg, true);
      // the same person "P" plays every match as player 1
      const vs = g.visits.map((v) => (v.player_id === 'A' + id ? { ...v, player_id: 'P' } : v));
      const bull = g.bull === 'A' + id ? 'P' : g.bull;
      const T = g.truth['A' + id];
      all.push({ match: { ...blankMatch({ tournament_id: 't', stage: 'group', round: 'G', best_of: g.bestOf, player1_id: 'P', player2_id: 'B' + id }), id, bull_up_winner_id: bull, status: 'complete', winner_id: g.winner === 'A' + id ? 'P' : g.winner }, tournament: { config: cfg } });
      visits.push(...vs);
      sum.points += T.points; sum.darts += T.darts; sum.co += T.co; sum.att += T.att; sum.legsWon += T.legsWon; sum.legsPlayed += T.legsPlayed; sum.mw += T.mw; sum.mp += T.mp;
      sum.hc = Math.max(sum.hc, T.hc); for (let k = 0; k < 4; k++) sum.b[k] += T.b[k];
      if (T.bestLeg !== null) best = best === null ? T.bestLeg : Math.min(best, T.bestLeg);
      hma = Math.max(hma, T.hma);
    }
    const s = computeStats(all, [], visits).get('P')!;
    expect([s.points, s.darts, s.checkouts, s.checkoutAttempts, s.legsWon, s.legsPlayed, s.matchesWon, s.matchesPlayed, s.highestCheckout, s.bestLeg])
      .toEqual([sum.points, sum.darts, sum.co, sum.att, sum.legsWon, sum.legsPlayed, sum.mw, sum.mp, sum.hc, best]);
    expect([s.n180, s.n140, s.n100, s.n80]).toEqual(sum.b);
    expect(s.avg).toBeCloseTo((sum.points / sum.darts) * 3, 9);
    expect(s.highestMatchAvg).toBeCloseTo(hma, 9);
  });
});

// ---------------------------------------------------------------- 3. head-to-head
import { headToHead } from '../src/lib/stats';
describe('head-to-head records', () => {
  it('counts wins, legs and both averages per opponent, from finished matches only', () => {
    const cfg = defaultConfig();
    let n = 0;
    const mk = (p1: string, p2: string, winner: string, l1: number, l2: number, when: string, status: Match['status'] = 'complete'): Match =>
      ({ ...blankMatch({ tournament_id: 't', stage: 'group', round: 'G', best_of: 3, player1_id: p1, player2_id: p2 }), id: 'h' + n++, bull_up_winner_id: p1, status, winner_id: status === 'complete' ? winner : null, p1_legs: l1, p2_legs: l2, completed_at: when });
    const ms = [
      mk('A', 'B', 'A', 2, 1, '2026-01-01'), mk('B', 'A', 'B', 2, 0, '2026-02-01'), mk('A', 'B', 'A', 2, 0, '2026-03-01'),
      mk('A', 'C', 'C', 0, 2, '2026-01-05'),
      mk('A', 'B', 'A', 1, 0, '2026-04-01', 'live'), // unfinished: ignored
    ];
    // one visit each in the first A–B match so averages are testable: A 100 (3 darts), B 60 (3 darts)
    const vs: Visit[] = [
      { id: 'x1', match_id: 'h0', tournament_id: 't', leg_no: 1, seq: 0, player_id: 'A', darts: null, total: 100, darts_used: 3, dbl_attempts: 0 },
      { id: 'x2', match_id: 'h0', tournament_id: 't', leg_no: 1, seq: 1, player_id: 'B', darts: null, total: 60, darts_used: 3, dbl_attempts: 0 },
    ];
    const h = headToHead('A', ms.map((match) => ({ match, tournament: { config: cfg } })), [], vs);
    expect(h.map((x) => x.opponentId)).toEqual(['B', 'C']);
    expect(h[0]).toMatchObject({ played: 3, won: 2, lost: 1, legsFor: 4, legsAgainst: 3, lastPlayed: '2026-03-01', lastWon: true });
    expect(h[0].avg).toBeCloseTo(100, 9);
    expect(h[0].oppAvg).toBeCloseTo(60, 9);
    expect(h[1]).toMatchObject({ played: 1, won: 0, lost: 1, legsFor: 0, legsAgainst: 2, lastWon: false });
  });
});

// ---------------------------------------------------------------- 4. handicaps stay out of stats
import { isHandicapMatch } from '../src/lib/stats';
import { computeRatings } from '../src/lib/ratings';
describe('handicap matches', () => {
  const cfg = { ...defaultConfig(), handicaps: { H: 401 } };
  const mk = (id: string, p1: string, p2: string): Match => ({ ...blankMatch({ tournament_id: 't', stage: 'group', round: 'G', best_of: 1, player1_id: p1, player2_id: p2 }), id, bull_up_winner_id: p1, status: 'complete', winner_id: p1, p1_legs: 1, p2_legs: 0, completed_at: '2026-01-01T20:0' + id.length + ':00Z' });
  const v = (m: string, p: string, total: number, seq: number, extra = {}): Visit => ({ id: m + seq, match_id: m, tournament_id: 't', leg_no: 1, seq, player_id: p, darts: null, total, darts_used: 3, dbl_attempts: 0, ...extra });
  const normal = mk('n', 'A', 'B'), hcap = mk('hh', 'A', 'H');
  const visits = [v('n', 'A', 180, 0), v('n', 'B', 60, 1), v('n', 'A', 180, 2), v('n', 'B', 60, 3), v('n', 'A', 141, 4, { dbl_attempts: 1 }),
                  v('hh', 'H', 180, 0), v('hh', 'A', 26, 1), v('hh', 'H', 180, 2), v('hh', 'A', 26, 3), v('hh', 'H', 41, 4, { darts_used: 2, dbl_attempts: 1 })];
  // make H win the handicap match
  hcap.winner_id = 'H'; hcap.p1_legs = 0; hcap.p2_legs = 1; hcap.bull_up_winner_id = 'H';
  const visitsH = visits.map((x) => x.match_id === 'hh' ? { ...x, player_id: x.player_id } : x);
  const inputs = [normal, hcap].map((match) => ({ match, tournament: { config: cfg } }));

  it('detects them', () => {
    expect(isHandicapMatch(normal, cfg)).toBe(false);
    expect(isHandicapMatch(hcap, cfg)).toBe(true);
    expect(isHandicapMatch(hcap, defaultConfig())).toBe(false);
  });
  it('leaves them out of player stats, but a match summary can include them', () => {
    const s = computeStats(inputs, [], visitsH);
    const A = s.get('A')!;
    expect([A.matchesPlayed, A.points, A.darts, A.n180]).toEqual([1, 501, 9, 2]); // only the normal match
    expect(s.get('H')).toBeUndefined();
    const own = computeStats([inputs[1]], [], visitsH, undefined, { includeHandicap: true });
    expect(own.get('H')!.points).toBe(401);
  });
  it('leaves them out of ratings', () => {
    const r = computeRatings([{ ...normal }, { ...hcap, handicap: true }]);
    expect(r.get('H')).toBeUndefined();
    expect(r.get('A')!.played).toBe(1);
  });
});
