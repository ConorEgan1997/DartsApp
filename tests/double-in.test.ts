import { describe, expect, it } from 'vitest';
import { evalVisit, replayMatch } from '../src/lib/scoring';
import { blankMatch } from '../src/lib/tournament';
import type { Dart, Match, Visit } from '../src/lib/types';

const D = (s: number, m: 1 | 2 | 3 = 1): Dart => ({ s, m });

describe('double in', () => {
  it('darts only count from the first double', () => {
    expect(evalVisit(501, { darts: [D(20), D(10, 2), D(20, 3)], total: 0, darts_used: 3, dbl_attempts: 0 }, 'double', true))
      .toMatchObject({ scored: 80, after: 421, openedIn: true, darts: 3, bust: false });
    expect(evalVisit(501, { darts: [D(20, 3), D(19, 3), D(0)], total: 0, darts_used: 3, dbl_attempts: 0 }, 'double', true))
      .toMatchObject({ scored: 0, after: 501, openedIn: false, darts: 3 });
    expect(evalVisit(501, { darts: [D(25, 2), D(20, 3), D(20, 3)], total: 0, darts_used: 3, dbl_attempts: 0 }, 'double', true))
      .toMatchObject({ scored: 170, after: 331, openedIn: true }); // the bull counts as a double
    // once in, it's an ordinary visit
    expect(evalVisit(421, { darts: [D(20), D(1), D(5)], total: 0, darts_used: 3, dbl_attempts: 0 }, 'double', false)).toMatchObject({ scored: 26, after: 395 });
  });
  it('a typed total is the score from the opening double (0 = no double yet)', () => {
    const none = evalVisit(501, { darts: null, total: 0, darts_used: 3, dbl_attempts: 0 }, 'double', true);
    expect(none).toMatchObject({ scored: 0, openedIn: false });
    expect(none.error).toBeUndefined();
    expect(evalVisit(501, { darts: null, total: 45, darts_used: 3, dbl_attempts: 0 }, 'double', true)).toMatchObject({ scored: 45, after: 456, openedIn: true });
    expect(evalVisit(501, { darts: null, total: 1, darts_used: 3, dbl_attempts: 0 }, 'double', true).error).toBeTruthy();
  });
  it('a whole double-in, double-out leg replays correctly', () => {
    const m: Match = { ...blankMatch({ tournament_id: 't', stage: 'group', round: 'G', best_of: 1, player1_id: 'A', player2_id: 'B' }), bull_up_winner_id: 'A' };
    let n = 0;
    const v = (pid: string, darts: Dart[]): Visit => ({ id: 'v' + n, match_id: m.id, tournament_id: 't', leg_no: 1, seq: n++, player_id: pid, darts, total: 0, darts_used: 3, dbl_attempts: 0 });
    const visits = [
      v('A', [D(20, 3), D(20, 3), D(20, 3)]),   // no double: still 501
      v('B', [D(20, 2), D(20, 3), D(20, 3)]),   // in with D20: 160
      v('A', [D(16, 2), D(20, 3), D(20, 3)]),   // in: 152 → 349
      v('B', [D(20, 3), D(20, 3), D(20, 3)]),   // 180 → 161
      v('A', [D(20, 3), D(20, 3), D(20, 3)]),   // 169
      v('B', [D(20, 3), D(17, 3), D(25, 2)]),   // 161 checkout (T20 T17 Bull)
    ];
    const st = replayMatch(m, [], visits, 501, 'double', { alternateStart: true, decidingLegBullUp: false, doubleIn: true });
    expect(st.errors).toEqual([]);
    expect(st.complete).toBe(true);
    expect(st.winner).toBe('B');
    expect(st.legs[0].visits.map((x) => x.after)).toEqual([501, 341, 349, 161, 169, 0]);
  });
});

// ---- fuzz: the engine against a plain reference, 400 random double-in legs
function reference(visits: { pid: string; darts: Dart[] }[]) {
  const rem: Record<string, number> = { A: 501, B: 501 }, inn: Record<string, boolean> = { A: false, B: false };
  for (const { pid, darts } of visits) {
    let r = rem[pid], i = 0, isIn = inn[pid];
    for (; i < darts.length; i++) {
      const d = darts[i];
      if (!isIn) { if (d.m === 2 && d.s > 0) isIn = true; else continue; }
      const val = d.s * d.m, next = r - val;
      if (next < 0 || next === 1 || (next === 0 && d.m !== 2)) { r = rem[pid]; isIn = inn[pid]; break; } // bust: back to the start of the visit
      r = next;
      if (r === 0) return { rem: { ...rem, [pid]: 0 }, winner: pid };
    }
    rem[pid] = r; inn[pid] = isIn;
  }
  return { rem, winner: null as string | null };
}
it('fuzz: 400 random double-in legs match the reference', () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const dart = (): Dart => { const x = rnd(); if (x < 0.06) return D(0); if (x < 0.1) return D(25, rnd() < 0.5 ? 1 : 2); return D(1 + Math.floor(rnd() * 20), (x < 0.55 ? 1 : x < 0.8 ? 2 : 3) as 1 | 2 | 3); };
  for (let k = 0; k < 400; k++) {
    const m: Match = { ...blankMatch({ tournament_id: 't', stage: 'group', round: 'G', best_of: 1, player1_id: 'A', player2_id: 'B' }), bull_up_winner_id: 'A' };
    const plan: { pid: string; darts: Dart[] }[] = [];
    for (let i = 0; i < 40; i++) plan.push({ pid: i % 2 ? 'B' : 'A', darts: [dart(), dart(), dart()] });
    // build visits until the reference says someone has won
    const visits: Visit[] = [];
    let ref = reference([]);
    for (let i = 0; i < plan.length && !ref.winner; i++) {
      // a leg-winning visit stops at the checkout dart
      const upto = (j: number) => reference([...plan.slice(0, i), { ...plan[i], darts: plan[i].darts.slice(0, j) }]);
      let dartsUsed = 3;
      for (let j = 1; j <= 3; j++) if (upto(j).winner) { dartsUsed = j; break; }
      const vDarts = plan[i].darts.slice(0, dartsUsed);
      plan[i] = { ...plan[i], darts: vDarts };
      visits.push({ id: `f${k}-${i}`, match_id: m.id, tournament_id: 't', leg_no: 1, seq: i, player_id: plan[i].pid, darts: vDarts, total: 0, darts_used: vDarts.length, dbl_attempts: 0 });
      ref = reference(plan.slice(0, i + 1));
    }
    const st = replayMatch(m, [], visits, 501, 'double', { alternateStart: true, decidingLegBullUp: false, doubleIn: true });
    const leg = st.legs[0];
    expect(leg.winner).toBe(ref.winner);
    if (!ref.winner) expect(leg.remaining).toEqual(ref.rem);
  }
});
