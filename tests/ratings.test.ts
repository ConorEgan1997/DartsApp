import { describe, expect, it } from 'vitest';
import { computeRatings, finishes, orderOfMerit, START_RATING, winChance, type ResultMatch, type ResultTournament } from '../src/lib/ratings';
import { blankMatch, buildBracket, progressBracket, type Entrant } from '../src/lib/tournament';
import { defaultConfig } from '../src/lib/tournament';
import type { Match } from '../src/lib/types';

let n = 0;
const res = (a: string, b: string, winner: string, at: string, t = 't1'): ResultMatch =>
  ({ ...blankMatch({ tournament_id: t, stage: 'group', round: 'G', best_of: 3, player1_id: a, player2_id: b }), id: 'r' + n++, status: 'complete', winner_id: winner, completed_at: at });

describe('ratings', () => {
  it('win chance is symmetric and 50% for equal ratings', () => {
    expect(winChance(1500, 1500)).toBeCloseTo(0.5, 10);
    expect(winChance(1700, 1500) + winChance(1500, 1700)).toBeCloseTo(1, 10);
    expect(winChance(1900, 1500)).toBeCloseTo(0.909, 2); // 400 points ≈ 10:1
  });
  it('winner gains what the loser drops (same K), in time order', () => {
    const r = computeRatings([res('A', 'B', 'A', '2026-01-01')]);
    expect(r.get('A')!.rating).toBeCloseTo(START_RATING + 20, 10); // K 40 × (1 − 0.5)
    expect(r.get('B')!.rating).toBeCloseTo(START_RATING - 20, 10);
    // order matters: results are applied by completion time, not array order
    const late = computeRatings([res('A', 'C', 'C', '2026-02-01'), res('A', 'B', 'A', '2026-01-01')]);
    expect(late.get('A')!.history.map((h) => h.at)).toEqual(['2026-01-01', '2026-02-01']);
  });
  it('beating a stronger player is worth more; unfinished matches are ignored', () => {
    const ms = [res('S', 'X', 'S', '2026-01-01'), res('S', 'Y', 'S', '2026-01-02'), res('S', 'Z', 'S', '2026-01-03')];
    const before = computeRatings(ms);
    const upset = computeRatings([...ms, res('S', 'W', 'W', '2026-01-04')]).get('W')!.rating - START_RATING;
    const easy = computeRatings([...ms, res('X', 'W', 'W', '2026-01-04')]).get('W')!.rating - START_RATING;
    expect(upset).toBeGreaterThan(easy);
    expect(before.get('S')!.rating).toBeGreaterThan(START_RATING);
    expect(computeRatings([{ ...res('A', 'B', 'A', '2026-01-01'), status: 'live' }]).size).toBe(0);
  });
});

describe('order of merit', () => {
  const t: ResultTournament = { id: 't1', name: 'Xmas', status: 'complete', winner_id: 'p1', created_at: '2026-12-20T20:00:00Z' };
  // 8-player knockout, higher seed always wins, plus group-only players p9, p10 and a third-place match
  const cfg = { ...defaultConfig(), thirdPlace: true };
  const ents: Entrant[] = Array.from({ length: 8 }, (_, i) => ({ playerId: 'p' + (i + 1), group: 'ABCD'[i % 4], rank: 1 }));
  const ko = buildBracket('t1', 'ko', ents, cfg, 10);
  for (let r = 0; r < 4; r++) {
    for (const { id, patch } of progressBracket(ko)) Object.assign(ko.find((m) => m.id === id)!, patch);
    for (const m of ko.filter((x) => x.status === 'pending' && x.player1_id && x.player2_id)) {
      const w = +m.player1_id!.slice(1) < +m.player2_id!.slice(1) ? m.player1_id : m.player2_id;
      Object.assign(m, { status: 'complete', winner_id: w, completed_at: `2026-12-20T2${r}:00:00Z` });
    }
  }
  const group: Match[] = [res('p9', 'p10', 'p9', '2026-12-20T19:00:00Z') as Match, res('p9', 'p1', 'p1', '2026-12-20T19:10:00Z') as Match];
  const all = [...ko, ...group] as ResultMatch[];

  it('places every player and scores them', () => {
    const f = finishes(t, all);
    expect(f.get('p1')).toEqual({ place: 'W', points: 100 });
    expect(f.get('p2')).toEqual({ place: 'RU', points: 65 });
    const third = [...f.entries()].filter(([, v]) => v.place === '3');
    expect(third.length).toBe(1);                                   // third-place winner
    expect([...f.values()].filter((v) => v.place === 'SF').length).toBe(1); // the other semi-finalist
    expect([...f.values()].filter((v) => v.place === 'QF').length).toBe(4);
    expect(f.get('p9')).toEqual({ place: 'G', points: 5 });
    expect(f.get('p10')).toEqual({ place: 'G', points: 5 });
  });
  it('adds up across tournaments, filters by season, and ignores unfinished ones', () => {
    const t2: ResultTournament = { ...t, id: 't2', created_at: '2027-01-10T20:00:00Z' };
    const t3: ResultTournament = { ...t, id: 't3', status: 'knockout' };
    const ms2 = all.map((m) => ({ ...m, id: m.id + 'b', tournament_id: 't2' }));
    const ms3 = all.map((m) => ({ ...m, id: m.id + 'c', tournament_id: 't3' }));
    const results = { tournaments: [t, t2, t3], matches: [...all, ...ms2, ...ms3], players: [] };
    const both = orderOfMerit(results);
    expect(both[0]).toMatchObject({ playerId: 'p1', points: 200, events: 2, titles: 2, best: 'W' });
    expect(orderOfMerit(results, 2026)[0]).toMatchObject({ playerId: 'p1', points: 100, events: 1 });
    expect(both.find((r) => r.playerId === 'p9')!.points).toBe(10);
  });
});
