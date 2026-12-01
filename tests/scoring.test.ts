import { describe, expect, it } from 'vitest';
import { checkoutRoute, evalVisit, minDartsToFinish, replayMatch } from '../src/lib/scoring';
import type { Dart, Match, Visit } from '../src/lib/types';
import { blankMatch } from '../src/lib/tournament';

const T = (s: number): Dart => ({ s, m: 3 });
const D = (s: number): Dart => ({ s, m: 2 });
const S = (s: number): Dart => ({ s, m: 1 });
const v = (darts: Dart[] | null, total = 0, extra: Partial<Visit> = {}) => ({ darts, total, darts_used: 3, dbl_attempts: 0, ...extra });

describe('evalVisit – darts', () => {
  it('scores a normal visit', () => {
    const r = evalVisit(501, v([T(20), T(20), T(20)]), 'double');
    expect(r).toMatchObject({ scored: 180, after: 321, bust: false, checkout: false, darts: 3 });
  });
  it('checks out on a double with a partial visit', () => {
    const r = evalVisit(40, v([D(20)]), 'double');
    expect(r).toMatchObject({ checkout: true, darts: 1, scored: 40, dblAttempts: 1 });
  });
  it('busts below zero, on 1, and finishing on a single (double-out)', () => {
    expect(evalVisit(40, v([T(20)]), 'double')).toMatchObject({ bust: true, scored: 0, after: 40, darts: 1 });
    expect(evalVisit(3, v([S(2)]), 'double')).toMatchObject({ bust: true });
    expect(evalVisit(20, v([S(20)]), 'double')).toMatchObject({ bust: true });
  });
  it('straight-out finishes on a single; master-out on a treble', () => {
    expect(evalVisit(20, v([S(20)]), 'straight')).toMatchObject({ checkout: true });
    expect(evalVisit(60, v([T(20)]), 'master')).toMatchObject({ checkout: true });
    expect(evalVisit(60, v([T(20)]), 'double')).toMatchObject({ bust: true });
  });
  it('bull finishes', () => {
    expect(evalVisit(50, v([{ s: 25, m: 2 }]), 'double')).toMatchObject({ checkout: true, scored: 50 });
    expect(evalVisit(170, v([T(20), T(20), { s: 25, m: 2 }]), 'double')).toMatchObject({ checkout: true, scored: 170 });
  });
  it('counts double attempts', () => {
    const r = evalVisit(32, v([S(16), S(8), D(4)]), 'double');
    // 32 (attempt), 16 (attempt), 8 (attempt)
    expect(r).toMatchObject({ checkout: true, dblAttempts: 3 });
    expect(evalVisit(32, v([D(8), S(1), S(1)]), 'double').dblAttempts).toBe(2); // 32 att, 16 att, 15 no
  });
});

describe('evalVisit – totals', () => {
  it('rejects impossible totals', () => {
    expect(evalVisit(501, v(null, 179), 'double').error).toBeTruthy();
    expect(evalVisit(501, v(null, 181), 'double').error).toBeTruthy();
  });
  it('busts and checks out', () => {
    expect(evalVisit(40, v(null, 41), 'double')).toMatchObject({ bust: true, darts: 3 });
    expect(evalVisit(40, v(null, 39), 'double')).toMatchObject({ bust: true });
    expect(evalVisit(40, v(null, 40, { darts_used: 1, dbl_attempts: 1 }), 'double')).toMatchObject({ checkout: true, darts: 1 });
    expect(evalVisit(40, v(null, 40, { bust: true }), 'double')).toMatchObject({ bust: true });
  });
  it('rejects checkouts that are impossible', () => {
    expect(evalVisit(169, v(null, 169), 'double').checkout).toBe(false);
    expect(evalVisit(170, v(null, 170, { darts_used: 2 }), 'double').error).toBeTruthy();
  });
});

describe('checkouts', () => {
  it('suggests standard routes', () => {
    expect(checkoutRoute(170, 'double')?.length).toBe(3);
    expect(checkoutRoute(40, 'double')).toEqual([D(20)]);
    expect(checkoutRoute(159, 'double')).toBeNull();
    expect(minDartsToFinish(100, 'double')).toBe(2);
    expect(minDartsToFinish(1, 'double')).toBe(Infinity);
  });
});

describe('replayMatch', () => {
  const m: Match = blankMatch({ id: 'm', tournament_id: 't', stage: 'group', round: 'G', best_of: 3, player1_id: 'a', player2_id: 'b' } as Match);
  let seq = 0;
  const vis = (leg: number, p: string, darts: Dart[]): Visit => ({ id: String(seq), match_id: 'm', tournament_id: 't', leg_no: leg, seq: seq++, player_id: p, darts, total: 0, darts_used: 3, dbl_attempts: 0 });
  const opts = { alternateStart: true, decidingLegBullUp: false };

  it('requires a bull-up', () => {
    expect(replayMatch(m, [], [], 501, 'double', opts).needsBullUp).toBe(true);
  });
  it('uses bull-up winner and alternates starters, finishing the match', () => {
    const mm = { ...m, bull_up_winner_id: 'b' };
    // leg 1: b starts, b wins with 3 visits of 170-ish: use 101 totals via darts
    const visits = [
      vis(1, 'b', [T(20), T(20), T(20)]), vis(1, 'a', [S(1), S(1), S(1)]),
      vis(1, 'b', [T(20), T(20), T(20)]), vis(1, 'a', [S(1), S(1), S(1)]),
      vis(1, 'b', [T(20), T(19), D(12)]),
    ];
    let st = replayMatch(mm, [], visits, 501, 'double', opts);
    expect(st.legs[0].winner).toBe('b');
    expect(st.currentLeg?.starter).toBe('a');
    expect(st.currentThrower).toBe('a');
    visits.push(vis(2, 'a', [T(20), T(20), T(20)]), vis(2, 'b', [S(1), S(1), S(1)]), vis(2, 'a', [T(20), T(20), T(20)]), vis(2, 'b', [S(1), S(1), S(1)]), vis(2, 'a', [T(20), T(19), D(12)]));
    st = replayMatch(mm, [], visits, 501, 'double', opts);
    expect(st.legsWon).toEqual({ a: 1, b: 1 });
    expect(st.currentLeg?.starter).toBe('b');
    // deciding-leg bull-up option
    const st2 = replayMatch(mm, [], visits, 501, 'double', { ...opts, decidingLegBullUp: true });
    expect(st2.needsDecidingBullUp).toBe(true);
    visits.push(vis(3, 'b', [T(20), T(20), T(20)]), vis(3, 'a', [S(1), S(1), S(1)]), vis(3, 'b', [T(20), T(20), T(20)]), vis(3, 'a', [S(1), S(1), S(1)]), vis(3, 'b', [T(20), T(19), D(12)]));
    st = replayMatch(mm, [], visits, 501, 'double', opts);
    expect(st.complete).toBe(true);
    expect(st.winner).toBe('b');
    expect(st.errors).toEqual([]);
  });
  it('flags out-of-turn visits', () => {
    const mm = { ...m, bull_up_winner_id: 'a' };
    const st = replayMatch(mm, [], [vis(1, 'b', [S(1), S(1), S(1)])], 501, 'double', opts);
    expect(st.errors.length).toBe(1);
  });
});

describe('darts at a double', () => {
  it('limits attempts to what is physically possible', async () => {
    const { maxDoubleAttempts } = await import('../src/lib/scoring');
    expect(maxDoubleAttempts(141, 'double', 3)).toBe(1); // T17 T18 D18: only the last dart
    expect(maxDoubleAttempts(170, 'double', 3)).toBe(1);
    expect(maxDoubleAttempts(100, 'double', 3)).toBe(2); // T20 then two at D20
    expect(maxDoubleAttempts(100, 'double', 2)).toBe(1);
    expect(maxDoubleAttempts(40, 'double', 3)).toBe(3);
    expect(maxDoubleAttempts(40, 'double', 1)).toBe(1);
    expect(maxDoubleAttempts(159, 'double', 3)).toBe(0); // no checkout
  });
  it('clamps impossible counts on total entry', () => {
    expect(evalVisit(141, v(null, 141, { darts_used: 3, dbl_attempts: 3 }), 'double').dblAttempts).toBe(1);
    expect(evalVisit(141, v(null, 100, { dbl_attempts: 3 }), 'double').dblAttempts).toBe(1);
  });
});

describe('handicaps', () => {
  it('each player starts from their own score and checks out from it', async () => {
    const { stateFor } = await import('../src/lib/stats');
    const { defaultConfig } = await import('../src/lib/tournament');
    const cfg = { ...defaultConfig(), handicaps: { b: 301 } };
    const m: Match = { ...blankMatch({ tournament_id: 't', stage: 'group', round: 'G', best_of: 1, player1_id: 'a', player2_id: 'b' } as Match), id: 'm', bull_up_winner_id: 'a' };
    let seq = 0;
    const tv = (p: string, total: number, extra: Partial<Visit> = {}): Visit => ({ id: 'h' + seq, match_id: 'm', tournament_id: 't', leg_no: 1, seq: seq++, player_id: p, darts: null, total, darts_used: 3, dbl_attempts: 0, ...extra });
    let st = stateFor(m, { config: cfg }, [], []);
    expect(st.currentLeg!.remaining).toEqual({ a: 501, b: 301 });
    const vs = [tv('a', 180), tv('b', 180), tv('a', 60), tv('b', 121, { darts_used: 3, dbl_attempts: 1 })];
    st = stateFor(m, { config: cfg }, [], vs);
    expect(st.complete).toBe(true);
    expect(st.winner).toBe('b');            // 301 = 180 + 121
    expect(st.errors).toEqual([]);
  });
});
