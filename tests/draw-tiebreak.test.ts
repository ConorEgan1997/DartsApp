import { describe, expect, it } from 'vitest';
import { blankMatch, defaultConfig, drawQualifiers, firstRoundPairs, groupTable, type Entrant, type TableRow } from '../src/lib/tournament';
import type { Match, Visit } from '../src/lib/types';

const G = 'g1';
const done = (a: string, b: string): Match => ({
  ...blankMatch({ tournament_id: 't', stage: 'group', round: 'G', best_of: 1, group_id: G, player1_id: a, player2_id: b }),
  status: 'complete', winner_id: a, p1_legs: 1, p2_legs: 0, bull_up_winner_id: a,
});
let n = 0;
const visit = (m: Match, pid: string, total: number, extra: Partial<Visit> = {}): Visit =>
  ({ id: 'v' + n, match_id: m.id, tournament_id: 't', leg_no: 1, seq: n++, player_id: pid, darts: null, total, darts_used: 3, dbl_attempts: 0, ...extra });

describe('3-dart average tie-break', () => {
  // B is listed first in the group; A and B both win 1–0, so they're level on points and legs
  const entrants = ['B', 'A', 'C', 'D'].map((p, i) => ({ tournament_id: 't', player_id: p, seed: i + 1, group_id: G, group_pos: i }));
  const ac = done('A', 'C'), bd = done('B', 'D');
  const visits = [
    visit(ac, 'A', 180), visit(ac, 'C', 60), visit(ac, 'A', 180), visit(ac, 'C', 60), visit(ac, 'A', 141, { darts_used: 3, dbl_attempts: 1 }), // 9-darter: avg 167
    visit(bd, 'B', 100), visit(bd, 'D', 60), visit(bd, 'B', 100), visit(bd, 'D', 60), visit(bd, 'B', 100), visit(bd, 'D', 60), visit(bd, 'B', 100), visit(bd, 'D', 60),
    visit(bd, 'B', 101, { darts_used: 3, dbl_attempts: 1 }), // 15 darts: avg 100.2
  ];
  const data = { entrants, matches: [ac, bd], legs: [], visits };
  it('separates players level on everything else by their average', () => {
    const withAvg = groupTable(G, data, { ...defaultConfig(), tieBreakers: ['legDiff', 'avg'] });
    expect(withAvg.slice(0, 2).map((r) => r.playerId)).toEqual(['A', 'B']);
    expect(withAvg[0].avg).toBeCloseTo(167, 0);
    expect(withAvg[1].avg).toBeCloseTo(100.2, 1);
    expect(withAvg[0].tied).toBe(false);
    const without = groupTable(G, data, { ...defaultConfig(), tieBreakers: ['legDiff'] });
    expect(without.slice(0, 2).map((r) => r.playerId)).toEqual(['B', 'A']); // still level → listed order, flagged
    expect(without[0].tied).toBe(true);
  });
});

describe('knockout draw', () => {
  const E = (playerId: string, group: string, rank: number): Entrant => ({ playerId, group, rank });
  // seeded order as seedQualifiers gives it: winners A..D then runners-up D..A
  const seeded = [E('A1', 'A', 1), E('B1', 'B', 1), E('C1', 'C', 1), E('D1', 'D', 1), E('D2', 'D', 2), E('C2', 'C', 2), E('B2', 'B', 2), E('A2', 'A', 2)];
  it('seeded keeps the classic order', () => {
    expect(drawQualifiers(seeded, 'seeded').map((e) => e.playerId)).toEqual(seeded.map((e) => e.playerId));
  });
  it('ranked puts the best group winner first, by points per match then leg difference', () => {
    const row = (playerId: string, played: number, points: number, legDiff: number): TableRow => ({ playerId, played, won: 0, lost: 0, legsFor: 0, legsAgainst: 0, legDiff, points, position: 1, tied: false });
    const rows = new Map([row('A1', 3, 4, 2), row('B1', 3, 6, 5), row('C1', 3, 6, 3), row('D1', 3, 4, 4)].map((r) => [r.playerId, r]));
    const out = drawQualifiers(seeded, 'ranked', rows).map((e) => e.playerId);
    expect(out.slice(0, 4)).toEqual(['B1', 'C1', 'D1', 'A1']);
    expect(out.slice(4).every((p) => p.endsWith('2'))).toBe(true); // winners always above runners-up
  });
  it('random draw is a permutation and changes with the seed; first round still avoids group-mates', () => {
    let x = 1; const rng = () => ((x = (x * 16807) % 2147483647) / 2147483647);
    const draws = new Set<string>();
    for (let i = 0; i < 20; i++) {
      const d = drawQualifiers(seeded, 'random', undefined, rng);
      expect([...d.map((e) => e.playerId)].sort()).toEqual(seeded.map((e) => e.playerId).sort());
      draws.add(d.map((e) => e.playerId).join());
      const { pairs } = firstRoundPairs(d);
      expect(pairs.every(([a, b]) => !a || !b || a.group !== b.group)).toBe(true);
    }
    expect(draws.size).toBeGreaterThan(10);
  });
});
