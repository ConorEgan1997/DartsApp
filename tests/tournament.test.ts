import { describe, expect, it } from 'vitest';
import { blankMatch, buildBracket, buildGroupFixtures, defaultConfig, distribute, groupTable, progressBracket, roundRobin, seedQualifiers, shuffleGroupFixtures, type Entrant } from '../src/lib/tournament';
import type { Group, Match, TieBreaker, TournamentPlayer } from '../src/lib/types';

const G = 'g1';
const entrants = (ids: string[]): TournamentPlayer[] => ids.map((p, i) => ({ tournament_id: 't', player_id: p, seed: i + 1, group_id: G, group_pos: i }));
const result = (a: string, b: string, la: number, lb: number): Match => ({
  ...blankMatch({ tournament_id: 't', stage: 'group', round: 'G', best_of: 5, group_id: G, player1_id: a, player2_id: b }),
  status: 'complete', p1_legs: la, p2_legs: lb, winner_id: la > lb ? a : b,
});
const table = (ids: string[], ms: Match[], tieBreakers: TieBreaker[] = ['legDiff', 'legsFor', 'h2h'], pointsWin = 2) =>
  groupTable(G, { entrants: entrants(ids), matches: ms }, { ...defaultConfig(), tieBreakers, pointsWin });

describe('league table', () => {
  it('counts P W L LF LA LD Pts exactly', () => {
    const t = table(['A', 'B', 'C', 'D'], [result('A', 'B', 3, 1), result('C', 'D', 3, 2), result('A', 'C', 3, 0), result('B', 'D', 2, 3), result('A', 'D', 1, 3), result('B', 'C', 3, 2)]);
    const row = (p: string) => t.find((r) => r.playerId === p)!;
    expect(row('A')).toMatchObject({ played: 3, won: 2, lost: 1, legsFor: 7, legsAgainst: 4, legDiff: 3, points: 4 });
    expect(row('B')).toMatchObject({ played: 3, won: 1, lost: 2, legsFor: 6, legsAgainst: 8, legDiff: -2, points: 2 });
    expect(row('C')).toMatchObject({ played: 3, won: 1, lost: 2, legsFor: 5, legsAgainst: 8, legDiff: -3, points: 2 });
    expect(row('D')).toMatchObject({ played: 3, won: 2, lost: 1, legsFor: 8, legsAgainst: 6, legDiff: 2, points: 4 });
    expect(t.map((r) => r.playerId)).toEqual(['A', 'D', 'B', 'C']); // A & D level on 4 pts, A better LD; B & C level on 2, B better LD
    // totals balance
    expect(t.reduce((a, r) => a + r.legsFor, 0)).toBe(t.reduce((a, r) => a + r.legsAgainst, 0));
    expect(t.reduce((a, r) => a + r.won, 0)).toBe(t.reduce((a, r) => a + r.lost, 0));
  });
  it('3 points for a win', () => {
    const t = table(['A', 'B'], [result('A', 'B', 2, 0)], undefined, 3);
    expect(t[0]).toMatchObject({ playerId: 'A', points: 3 });
    expect(t[1]).toMatchObject({ playerId: 'B', points: 0 });
  });
  it('legs won breaks a leg-difference tie', () => {
    // A and B both 1 win, LD 0; A has more legs won
    const t = table(['B', 'A', 'C'], [result('A', 'B', 3, 2), result('B', 'C', 3, 2), result('C', 'A', 3, 2)].map((m) => m), ['legDiff', 'legsFor', 'h2h']);
    // all three: 1 win, 5 for, 5 against -> still level -> flagged
    expect(t.every((r) => r.tied)).toBe(true);
    const t2 = table(['B', 'A', 'C'], [result('A', 'B', 3, 2), result('B', 'C', 2, 1), result('C', 'A', 3, 2)]);
    // A: W1 L1, 5-5 LD0 ; B: W1 L1 4-4 LD0 ; C: W1 L1 4-5 LD-1
    expect(t2.map((r) => r.playerId)).toEqual(['A', 'B', 'C']);
    expect(t2.some((r) => r.tied)).toBe(false);
  });
  it('head-to-head decides when configured first, and differs from leg difference', () => {
    // A beat B 2-1, but B has the better leg difference overall
    const ms = [result('A', 'B', 2, 1), result('B', 'C', 2, 0), result('C', 'A', 2, 0), result('B', 'D', 2, 0), result('A', 'D', 2, 1), result('C', 'D', 0, 2)];
    // A: W2 (AB, AD) L1 -> 4pts, LF 4 LA 4 ; B: W2 L1 -> 4pts, LF 5 LA 2
    expect(table(['A', 'B', 'C', 'D'], ms, ['h2h', 'legDiff', 'legsFor']).slice(0, 2).map((r) => r.playerId)).toEqual(['A', 'B']);
    expect(table(['A', 'B', 'C', 'D'], ms, ['legDiff', 'legsFor', 'h2h']).slice(0, 2).map((r) => r.playerId)).toEqual(['B', 'A']);
  });
  it('admin override sets the order and clears playoff flags', () => {
    const ms = [result('A', 'B', 3, 2), result('B', 'C', 3, 2), result('C', 'A', 3, 2)];
    const t = groupTable(G, { entrants: entrants(['A', 'B', 'C']), matches: ms }, { ...defaultConfig(), groupOrderOverride: { [G]: ['C', 'A', 'B'] } });
    expect(t.map((r) => [r.playerId, r.position, r.tied])).toEqual([['C', 1, false], ['A', 2, false], ['B', 3, false]]);
  });
  it('ignores unfinished matches', () => {
    const live = { ...result('A', 'B', 1, 0), status: 'live' as const };
    expect(table(['A', 'B'], [live]).every((r) => r.played === 0)).toBe(true);
  });
});

describe('fixtures', () => {
  it('every pair meets exactly once and nobody plays twice in a round (2–12 players)', () => {
    for (let n = 2; n <= 12; n++) {
      const ids = Array.from({ length: n }, (_, i) => 'p' + i);
      const rounds = roundRobin(ids);
      const pairs = rounds.flat().map(([a, b]) => [a, b].sort().join('-'));
      expect(pairs.length).toBe((n * (n - 1)) / 2);
      expect(new Set(pairs).size).toBe(pairs.length);
      for (const r of rounds) { const ps = r.flat(); expect(new Set(ps).size).toBe(ps.length); }
    }
  });
  it('builds fixtures for every group with the group-stage length', () => {
    const groups: Group[] = [0, 1, 2, 3].map((i) => ({ id: 'g' + i, tournament_id: 't', name: 'Group ' + 'ABCD'[i], position: i }));
    const es: TournamentPlayer[] = Array.from({ length: 12 }, (_, i) => ({ tournament_id: 't', player_id: 'p' + i, seed: i, group_id: 'g' + Math.floor(i / 3), group_pos: i % 3 }));
    const fx = buildGroupFixtures('t', groups, es, 3);
    expect(fx.length).toBe(12);
    expect(fx.every((m) => m.best_of === 3 && es.find((e) => e.player_id === m.player1_id)!.group_id === m.group_id && es.find((e) => e.player_id === m.player2_id)!.group_id === m.group_id)).toBe(true);
    expect(new Set(fx.map((m) => m.order_no)).size).toBe(12);
  });
  it('serpentine and straight distribution', () => {
    const s = Array.from({ length: 8 }, (_, i) => String(i + 1));
    expect(distribute(s, 4, 'serpentine')).toEqual([['1', '8'], ['2', '7'], ['3', '6'], ['4', '5']]);
    expect(distribute(s, 4, 'straight')).toEqual([['1', '5'], ['2', '6'], ['3', '7'], ['4', '8']]);
  });
});

describe('knockout brackets', () => {
  const cfg = { ...defaultConfig(), thirdPlace: true };
  it('every size from 2 to 32 qualifiers: all players placed once, byes go to top seeds, one champion', () => {
    for (let n = 2; n <= 32; n++) {
      const ents: Entrant[] = Array.from({ length: n }, (_, i) => ({ playerId: 'p' + (i + 1), group: 'ABCDEFGH'[i % 8], rank: 1 }));
      const ms = buildBracket('t', 'ko', ents, cfg, 1);
      let size = 2; while (size < n) size *= 2;
      const r0 = ms.filter((m) => m.round_index === 0 && m.round !== '3P');
      expect(r0.length).toBe(size / 2);
      const placed = r0.flatMap((m) => [m.player1_id, m.player2_id]).filter(Boolean);
      expect(placed.sort()).toEqual(ents.map((e) => e.playerId).sort());
      const byes = r0.filter((m) => !m.player1_id || !m.player2_id).map((m) => m.player1_id ?? m.player2_id);
      expect(byes.length).toBe(size - n);
      expect(byes.every((p) => parseInt(p!.slice(1)) <= size - n)).toBe(true); // top seeds get byes
      // play it out: lower seed number always wins
      for (let guard = 0; guard < 50; guard++) {
        for (const { id, patch } of progressBracket(ms)) Object.assign(ms.find((m) => m.id === id)!, patch);
        const next = ms.find((m) => m.status === 'pending' && m.player1_id && m.player2_id);
        if (!next) break;
        const w = parseInt(next.player1_id!.slice(1)) < parseInt(next.player2_id!.slice(1)) ? next.player1_id : next.player2_id;
        Object.assign(next, { status: 'complete', winner_id: w });
      }
      const final = ms.filter((m) => m.round === 'F')[0];
      expect(final.status, `n=${n}`).toBe('complete');
      expect(final.winner_id).toBe('p1');
      if (size >= 4) {
        const third = ms.find((m) => m.round === '3P')!;
        const sfLosers = ms.filter((m) => m.round === 'SF').map((m) => (m.winner_id === m.player1_id ? m.player2_id : m.player1_id));
        expect([third.player1_id, third.player2_id].sort()).toEqual(sfLosers.sort());
      }
    }
  });
  it('group winners avoid their own runner-up in round one (4 groups × top 2)', () => {
    const res = ['A', 'B', 'C', 'D'].map((g) => ({ group: g, order: [g + '1', g + '2', g + '3'] }));
    const ms = buildBracket('t', 'ko', seedQualifiers(res, 0, 2), cfg, 1).filter((m) => m.round === 'QF');
    for (const m of ms) expect(m.player1_id![0]).not.toBe(m.player2_id![0]);
    // each QF is a winner v a runner-up
    for (const m of ms) expect([m.player1_id![1], m.player2_id![1]].sort()).toEqual(['1', '2']);
  });
  it('undoing a result pulls the winner back out of the next round', () => {
    const ents: Entrant[] = Array.from({ length: 4 }, (_, i) => ({ playerId: 'p' + (i + 1), group: 'ABCD'[i], rank: 1 }));
    const ms = buildBracket('t', 'ko', ents, cfg, 1);
    const sf = ms.filter((m) => m.round === 'SF');
    Object.assign(sf[0], { status: 'complete', winner_id: sf[0].player1_id });
    for (const { id, patch } of progressBracket(ms)) Object.assign(ms.find((m) => m.id === id)!, patch);
    const f = ms.find((m) => m.round === 'F')!;
    expect(f.player1_id).toBe(sf[0].player1_id);
    Object.assign(sf[0], { status: 'live', winner_id: null });
    for (const { id, patch } of progressBracket(ms)) Object.assign(ms.find((m) => m.id === id)!, patch);
    expect(f.player1_id).toBeNull();
  });
});

describe('shuffle fixtures (groups unchanged)', () => {
  const groups: Group[] = [0, 1, 2, 3].map((i) => ({ id: 'g' + i, tournament_id: 't', name: 'Group ' + 'ABCD'[i], position: i }));
  const es: TournamentPlayer[] = Array.from({ length: 16 }, (_, i) => ({ tournament_id: 't', player_id: 'p' + i, seed: i, group_id: 'g' + Math.floor(i / 4), group_pos: i % 4 }));
  const pairKey = (m: Match) => `${m.group_id}:${[m.player1_id, m.player2_id].sort().join('|')}`;
  let seed = 3;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);

  it('keeps every pairing in its group, reorders only unplayed fixtures, and differs from before', () => {
    for (let trial = 0; trial < 50; trial++) {
      const fx = buildGroupFixtures('t', groups, es, 3);
      // some already played / in progress
      fx[0].status = 'complete'; fx[0].winner_id = fx[0].player1_id;
      fx[3].status = 'live'; fx[3].bull_up_winner_id = fx[3].player2_id;
      const before = fx.map((m) => ({ ...m }));
      const patches = shuffleGroupFixtures(fx, groups, rnd);
      for (const { id, patch } of patches) Object.assign(fx.find((m) => m.id === id)!, patch);
      // started matches untouched
      expect(fx[0]).toEqual(before[0]);
      expect(fx[3]).toEqual(before[3]);
      // same set of pairings, each still within its own group
      expect(fx.map(pairKey).sort()).toEqual(before.map(pairKey).sort());
      for (const m of fx) {
        expect(es.find((e) => e.player_id === m.player1_id)!.group_id).toBe(m.group_id);
        expect(es.find((e) => e.player_id === m.player2_id)!.group_id).toBe(m.group_id);
      }
      // order numbers are a permutation of the originals (no gaps or duplicates)
      expect(fx.map((m) => m.order_no).sort((a, b) => a - b)).toEqual(before.map((m) => m.order_no).sort((a, b) => a - b));
      // and the schedule actually changed
      expect(fx.map((m) => `${m.order_no}:${pairKey(m)}`).sort()).not.toEqual(before.map((m) => `${m.order_no}:${pairKey(m)}`).sort());
    }
  });
  it('within each group, nobody plays twice in a row of the shuffled round-robin', () => {
    const fx = buildGroupFixtures('t', groups, es, 3);
    for (const { id, patch } of shuffleGroupFixtures(fx, groups, rnd)) Object.assign(fx.find((m) => m.id === id)!, patch);
    for (const g of groups) {
      const seq = fx.filter((m) => m.group_id === g.id).sort((a, b) => a.order_no - b.order_no);
      // 4 players: rounds of 2 matches; each consecutive pair of fixtures (a round) has 4 different players
      for (let i = 0; i < seq.length; i += 2) expect(new Set([seq[i], seq[i + 1]].flatMap((m) => [m.player1_id, m.player2_id])).size).toBe(4);
    }
  });
  it('does nothing when fewer than 2 fixtures are unplayed', () => {
    const fx = buildGroupFixtures('t', groups.slice(0, 1), es.slice(0, 2), 3);
    expect(shuffleGroupFixtures(fx, groups, rnd)).toEqual([]);
  });
});

import { callMatches } from '../src/lib/tournament';
describe('board caller', () => {
  const groups: Group[] = [0, 1].map((i) => ({ id: 'g' + i, tournament_id: 't', name: 'Group ' + 'AB'[i], position: i }));
  const es: TournamentPlayer[] = Array.from({ length: 8 }, (_, i) => ({ tournament_id: 't', player_id: 'p' + i, seed: i, group_id: 'g' + Math.floor(i / 4), group_pos: i % 4 }));
  const apply = (ms: Match[], ps: { id: string; patch: Partial<Match> }[]) => ps.forEach(({ id, patch }) => Object.assign(ms.find((m) => m.id === id)!, patch));

  it('fills every free board, never puts a player on two boards, and follows fixture order', () => {
    const ms = buildGroupFixtures('t', groups, es, 3);
    apply(ms, callMatches(ms, ['1', '2', '3']));
    const called = ms.filter((m) => m.board);
    expect(called.map((m) => m.board).sort()).toEqual(['1', '2', '3']);
    const players = called.flatMap((m) => [m.player1_id, m.player2_id]);
    expect(new Set(players).size).toBe(players.length);
    expect(called[0].order_no).toBe(1);
  });

  it('a busy board is left alone; finishing a match frees its board for the next one', () => {
    const ms = buildGroupFixtures('t', groups, es, 3);
    apply(ms, callMatches(ms, ['1', '2']));
    expect(callMatches(ms, ['1', '2'])).toEqual([]); // both busy
    const on1 = ms.find((m) => m.board === '1')!;
    Object.assign(on1, { status: 'complete', winner_id: on1.player1_id, completed_at: '2026-01-01T20:00:00Z' });
    const next = callMatches(ms, ['1', '2'], ['1']);
    expect(next.length).toBe(1);
    expect(next[0].patch.board).toBe('1');
    // the players who just finished are rested if anyone else can play
    const picked = ms.find((m) => m.id === next[0].id)!;
    expect([picked.player1_id, picked.player2_id]).not.toContain(on1.player1_id);
    expect([picked.player1_id, picked.player2_id]).not.toContain(on1.player2_id);
  });

  it('runs a whole group stage on 2 boards with no clashes and every match played once', () => {
    const ms = buildGroupFixtures('t', groups, es, 3);
    let t = 0, guard = 0;
    apply(ms, callMatches(ms, ['1', '2']));
    while (ms.some((m) => m.status !== 'complete') && guard++ < 100) {
      const live = ms.filter((m) => m.board && m.status === 'pending');
      // at any moment, players on boards are all different
      const ps = live.flatMap((m) => [m.player1_id, m.player2_id]);
      expect(new Set(ps).size).toBe(ps.length);
      const m = live[0];
      expect(m, 'a match should always be on a board while any are left').toBeTruthy();
      Object.assign(m, { status: 'complete', winner_id: m.player1_id, completed_at: new Date(Date.UTC(2026, 0, 1, 20, t++)).toISOString() });
      apply(ms, callMatches(ms, ['1', '2'], [m.board!]));
      if (!ms.some((x) => x.board && x.status === 'pending')) apply(ms, callMatches(ms, ['1', '2']));
    }
    expect(ms.every((m) => m.status === 'complete')).toBe(true);
  });
});

import { chooseMarker } from '../src/lib/tournament';
describe('board caller picks a marker', () => {
  const groups: Group[] = [0, 1].map((i) => ({ id: 'g' + i, tournament_id: 't', name: 'Group ' + 'AB'[i], position: i }));
  const es: TournamentPlayer[] = Array.from({ length: 8 }, (_, i) => ({ tournament_id: 't', player_id: 'p' + i, seed: i, group_id: 'g' + Math.floor(i / 4), group_pos: i % 4 }));
  const players = es.map((e) => e.player_id);
  const apply = (ms: Match[], ps: { id: string; patch: Partial<Match> }[]) => ps.forEach(({ id, patch }) => Object.assign(ms.find((m) => m.id === id)!, patch));

  it('first calls get a free marker who is not playing anywhere', () => {
    const ms = buildGroupFixtures('t', groups, es, 3);
    apply(ms, callMatches(ms, ['1', '2'], undefined, { markerRule: 'loser', players }));
    const called = ms.filter((m) => m.board);
    const playing = new Set(called.flatMap((m) => [m.player1_id, m.player2_id]));
    for (const m of called) { expect(m.marker_player_id).toBeTruthy(); expect(playing.has(m.marker_player_id!)).toBe(false); }
    expect(called[0].marker_player_id).not.toBe(called[1].marker_player_id);
  });
  it('the loser of the last match on that board marks the next one', () => {
    const ms = buildGroupFixtures('t', groups, es, 3);
    apply(ms, callMatches(ms, ['1', '2'], undefined, { markerRule: 'loser', players }));
    const done = ms.find((m) => m.board === '1')!;
    Object.assign(done, { status: 'complete', winner_id: done.player1_id, completed_at: '2026-01-01T20:00:00Z' });
    apply(ms, callMatches(ms, ['1', '2'], ['1'], { markerRule: 'loser', players }));
    const next = ms.find((m) => m.board === '1' && m.status === 'pending')!;
    expect(next.marker_player_id).toBe(done.player2_id);
    // winner rule
    const w = chooseMarker(ms, { ...next, marker_player_id: null }, '1', 'winner', players);
    expect(w).toBe(done.player1_id);
  });
  it("falls back to someone free if the loser is busy, and 'none' asks nobody", () => {
    const ms = buildGroupFixtures('t', groups, es, 3);
    apply(ms, callMatches(ms, ['1', '2'], undefined, { markerRule: 'loser', players }));
    const done = ms.find((m) => m.board === '1')!;
    Object.assign(done, { status: 'complete', winner_id: done.player1_id, completed_at: '2026-01-01T20:00:00Z' });
    const loser = done.player2_id!;
    // the loser is already marking board 2
    ms.find((m) => m.board === '2')!.marker_player_id = loser;
    const next = ms.find((m) => m.status === 'pending' && !m.board && m.player1_id !== loser && m.player2_id !== loser)!;
    const pick = chooseMarker(ms, next, '1', 'loser', players);
    expect(pick).toBeTruthy();
    expect(pick).not.toBe(loser);
    expect([next.player1_id, next.player2_id]).not.toContain(pick);
    expect(chooseMarker(ms, next, '1', 'none', players)).toBeNull();
  });
  it('someone marking is never called to play at the same time', () => {
    const ms = buildGroupFixtures('t', groups, es, 3);
    apply(ms, callMatches(ms, ['1'], undefined, { markerRule: 'free', players }));
    const marker = ms.find((m) => m.board === '1')!.marker_player_id!;
    apply(ms, callMatches(ms, ['1', '2'], ['2'], { markerRule: 'free', players }));
    const on2 = ms.find((m) => m.board === '2')!;
    expect([on2.player1_id, on2.player2_id]).not.toContain(marker);
  });
});

describe('marker choice keeps fixtures in order', () => {
  it('opening calls follow fixture order: markers are not taken from the next fixtures', () => {
    const groups: Group[] = [0, 1, 2, 3].map((i) => ({ id: 'g' + i, tournament_id: 't', name: 'Group ' + 'ABCD'[i], position: i }));
    const es: TournamentPlayer[] = Array.from({ length: 12 }, (_, i) => ({ tournament_id: 't', player_id: 'p' + i, seed: i, group_id: 'g' + Math.floor(i / 3), group_pos: i % 3 }));
    for (let trial = 0; trial < 5; trial++) {
      const ms = buildGroupFixtures('t', groups, es, 3);
      const ps = callMatches(ms, ['1', '2'], undefined, { markerRule: 'loser', players: es.map((e) => e.player_id) });
      ps.forEach(({ id, patch }) => Object.assign(ms.find((m) => m.id === id)!, patch));
      expect(ms.filter((m) => m.board).map((m) => m.order_no).sort()).toEqual([1, 2]);
    }
  });
});
