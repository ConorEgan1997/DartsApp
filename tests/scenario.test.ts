// The brief's acceptance scenario, run through the real engine and tournament logic.
import { describe, expect, it } from 'vitest';
import { checkoutRoute, dartValue } from '../src/lib/scoring';
import { computeStats, stateFor } from '../src/lib/stats';
import { buildGroupFixtures, buildKnockout, defaultConfig, finalMatch, groupName, groupStageComplete, groupTable, progressBracket, uid } from '../src/lib/tournament';
import type { Dart, Group, Match, TournamentData, TournamentPlayer, Visit } from '../src/lib/types';

// deterministic RNG
let seed = 42;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);

function throwAt(target: Dart, skill: number): Dart {
  if (rnd() < skill) return target;
  if (target.s === 25) return rnd() < 0.5 ? { s: 25, m: 1 } : { s: 0, m: 1 };
  if (rnd() < 0.15) return { s: 0, m: 1 };
  return { s: target.s, m: 1 };
}

function playVisit(rem: number, skill: number): Dart[] {
  const darts: Dart[] = [];
  let r = rem;
  for (let i = 0; i < 3; i++) {
    const route = checkoutRoute(r, 'double', 3 - i);
    const target = route ? route[0] : r > 60 ? { s: 20, m: 3 as const } : { s: Math.min(20, Math.max(1, r - 32)), m: 1 as const };
    const d = throwAt(target, skill);
    darts.push(d);
    const next = r - dartValue(d);
    if (next < 0 || next === 1 || (next === 0 && d.m !== 2)) break; // bust
    if (next === 0) break; // checkout
    r = next;
  }
  return darts;
}

const names = ['Andy', 'Dixie', 'Lawlor', 'Bradley', 'Doyle', 'Gary', 'Aaron', 'Jared', 'Oisin', 'Donal', 'Rian', 'Ronan'];

describe('12-player acceptance scenario', () => {
  it('runs a full tournament from groups to champion with stats', () => {
    const cfg = { ...defaultConfig(), lengths: { group: 3, QF: 5, SF: 7, F: 9, '3P': 5, plate: 3 } };
    const tId = uid();
    const players = names.map((name) => ({ id: uid(), name }));
    const skill = new Map(players.map((p, i) => [p.id, 0.25 + (i % 5) * 0.08]));
    const groups: Group[] = [0, 1, 2, 3].map((i) => ({ id: uid(), tournament_id: tId, name: groupName(i), position: i }));
    // Manual allocation exactly as in the brief
    const entrants: TournamentPlayer[] = players.map((p, i) => ({ tournament_id: tId, player_id: p.id, seed: i + 1, group_id: groups[Math.floor(i / 3)].id, group_pos: i % 3 }));
    const data: TournamentData = {
      tournament: { id: tId, name: 'Test Open', code: 'ABC123', status: 'groups', config: cfg, winner_id: null, created_at: '' },
      players, groups, entrants, matches: buildGroupFixtures(tId, groups, entrants, cfg.lengths.group), legs: [], visits: [],
    };
    expect(data.matches.length).toBe(12); // 4 groups x 3 matches
    expect(data.matches.every((m) => m.best_of === 3)).toBe(true);

    const play = (m: Match) => {
      // bull-up: pick player2 to prove it isn't alphabetical/seeded
      m.bull_up_winner_id = m.player2_id;
      let seq = 0;
      for (let guard = 0; guard < 2000; guard++) {
        const st = stateFor(m, data.tournament, data.legs, data.visits);
        expect(st.errors).toEqual([]);
        if (st.complete) {
          // starting player alternated each leg
          st.legs.forEach((l, i) => expect(l.starter).toBe(i % 2 === 0 ? m.player2_id : m.player1_id));
          m.status = 'complete'; m.winner_id = st.winner; m.p1_legs = st.legsWon[m.player1_id!]; m.p2_legs = st.legsWon[m.player2_id!];
          return;
        }
        const p = st.currentThrower!;
        const darts = playVisit(st.currentLeg!.remaining[p], skill.get(p)!);
        const v: Visit = { id: uid(), match_id: m.id, tournament_id: tId, leg_no: st.currentLeg!.legNo, seq: seq++, player_id: p, darts, total: 0, darts_used: 3, dbl_attempts: 0 };
        data.visits.push(v);
      }
      throw new Error('match did not finish');
    };

    data.matches.forEach(play);
    expect(groupStageComplete(data)).toBe(true);
    for (const g of groups) {
      const t = groupTable(g.id, data, cfg);
      expect(t.reduce((a, r) => a + r.played, 0)).toBe(6);
      expect(t.reduce((a, r) => a + r.points, 0)).toBe(3 * cfg.pointsWin);
      expect(t[0].points).toBeGreaterThanOrEqual(t[1].points);
    }

    const ko = buildKnockout(data);
    expect(ko.filter((m) => m.round === 'QF').length).toBe(4);
    expect(ko.find((m) => m.round === 'QF')!.best_of).toBe(5);
    expect(ko.find((m) => m.round === 'SF')!.best_of).toBe(7);
    expect(ko.find((m) => m.round === 'F')!.best_of).toBe(9);
    // QFs: no group-mates meet, all 8 qualifiers present
    const qf = ko.filter((m) => m.round === 'QF');
    const gOf = (p: string) => entrants.find((e) => e.player_id === p)!.group_id;
    qf.forEach((m) => expect(gOf(m.player1_id!)).not.toBe(gOf(m.player2_id!)));
    expect(new Set(qf.flatMap((m) => [m.player1_id, m.player2_id])).size).toBe(8);
    data.matches.push(...ko);

    for (let round = 0; round < 3; round++) {
      for (const m of data.matches.filter((x) => x.stage === 'ko' && x.round_index === round)) play(m);
      for (const { id, patch } of progressBracket(data.matches)) Object.assign(data.matches.find((m) => m.id === id)!, patch);
    }
    const final = finalMatch(data.matches)!;
    expect(final.status).toBe('complete');
    expect(final.winner_id).toBeTruthy();

    const stats = computeStats(data.matches.map((match) => ({ match, tournament: data.tournament })), data.legs, data.visits, players.map((p) => p.id));
    const champ = stats.get(final.winner_id!)!;
    expect(champ.matchesWon + champ.matchesLost).toBe(5); // 2 group + 3 KO matches
    expect(champ.matchesWon).toBeGreaterThanOrEqual(3);
    const all = [...stats.values()];
    const totalMatches = all.reduce((a, s) => a + s.matchesPlayed, 0);
    expect(totalMatches).toBe(2 * data.matches.length);
    for (const s of all) {
      expect(s.avg).toBeGreaterThan(0);
      expect(s.darts).toBe(data.visits.filter((v) => v.player_id === s.playerId).reduce((a, v) => a + v.darts!.length, 0));
    }
    expect(all.some((s) => s.highestCheckout > 0)).toBe(true);
  });
});

import { nightSummary } from '../src/lib/stats';
describe('end-of-night summary', () => {
  it('names the champion and gives awards that match the stats', async () => {
    // reuse the acceptance scenario by running it again inline is heavy; build a tiny tournament instead
    const { blankMatch, defaultConfig } = await import('../src/lib/tournament');
    const cfg = defaultConfig();
    const t = { id: 't', name: 'Mini', code: 'X', status: 'complete' as const, config: cfg, winner_id: 'A', created_at: '2026-12-20T19:00:00Z' };
    const f = { ...blankMatch({ tournament_id: 't', stage: 'ko', round: 'F', best_of: 1, player1_id: 'A', player2_id: 'B' }), id: 'f', bull_up_winner_id: 'A', status: 'complete' as const, winner_id: 'A', p1_legs: 1, p2_legs: 0, completed_at: '2026-12-20T22:00:00Z' };
    let seq = 0;
    const v = (p: string, total: number, extra = {}) => ({ id: 'v' + seq, match_id: 'f', tournament_id: 't', leg_no: 1, seq: seq++, player_id: p, darts: null, total, darts_used: 3, dbl_attempts: 0, ...extra });
    const visits = [v('A', 180), v('B', 60), v('A', 180), v('B', 100), v('A', 141, { darts_used: 3, dbl_attempts: 1 })];
    const s = nightSummary({ tournament: t, players: [], groups: [], entrants: [{ tournament_id: 't', player_id: 'A', seed: 1, group_id: null, group_pos: 0 }, { tournament_id: 't', player_id: 'B', seed: 2, group_id: null, group_pos: 0 }], matches: [f], legs: [], visits } as any);
    expect([s.champion, s.runnerUp, s.finalScore, s.matches, s.legs, s.darts, s.n180]).toEqual(['A', 'B', '1–0', 1, 1, 15, 2]);
    const a = Object.fromEntries(s.awards.map((x) => [x.title, [x.playerId, x.value]]));
    expect(a['Best average']).toEqual(['A', '167.00']);
    expect(a['Highest checkout']).toEqual(['A', '141']);
    expect(a['Most 180s']).toEqual(['A', '2']);
    expect(a['Best leg']).toEqual(['A', '9 darts']);
    expect(a['Ton machine']).toEqual(['A', '3 tons']);
  });
});
