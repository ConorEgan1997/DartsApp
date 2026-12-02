// Not part of the normal suite (run with: npx vitest run bench). Times the hot paths on a big night.
import { it } from 'vitest';
import { computeStats, stateFor } from '../src/lib/stats';
import { buildGroupFixtures, defaultConfig, groupTable } from '../src/lib/tournament';
import { modelFor, planNight, suggestions } from '../src/lib/schedule';
import { buildAlerts, buildQueue, playerRows } from '../src/lib/control';
import type { TournamentData, Visit } from '../src/lib/types';

export function bigNight(players = 40, groups = 8, finished = 0.6): TournamentData {
  const P = Array.from({ length: players }, (_, i) => 'p' + i);
  const gs = Array.from({ length: groups }, (_, i) => ({ id: 'g' + i, tournament_id: 't', name: 'Group ' + i, position: i }));
  const entrants = P.map((p, i) => ({ tournament_id: 't', player_id: p, seed: i, group_id: 'g' + (i % groups), group_pos: Math.floor(i / groups) }));
  const config = { ...defaultConfig(), numGroups: groups, boards: ['1', '2', '3', '4', '5', '6', '7', '8'], tieBreakers: ['legDiff', 'legsFor', 'h2h', 'avg'] as any };
  const matches = buildGroupFixtures('t', gs, entrants, 3);
  const visits: Visit[] = [];
  let id = 0;
  const n = Math.floor(matches.length * finished);
  matches.slice(0, n).forEach((m, k) => {
    // two legs won by player 1: 180,180,141 style 9-darters are too short; use 60s and a 21-dart leg
    for (const leg of [1, 2]) {
      let seq = 0; let rem = 501;
      while (rem > 0) {
        for (const pid of [m.player1_id!, m.player2_id!]) {
          if (pid === m.player1_id) {
            const t = rem > 60 ? 60 : rem;
            rem -= t;
            visits.push({ id: 'v' + id++, match_id: m.id, tournament_id: 't', leg_no: leg, seq: seq++, player_id: pid, darts: null, total: t, darts_used: 3, dbl_attempts: rem === 0 ? 1 : 0 });
            if (rem === 0) break;
          } else visits.push({ id: 'v' + id++, match_id: m.id, tournament_id: 't', leg_no: leg, seq: seq++, player_id: pid, darts: null, total: 45, darts_used: 3, dbl_attempts: 0 });
        }
      }
    }
    Object.assign(m, { status: 'complete', bull_up_winner_id: m.player1_id, winner_id: m.player1_id, p1_legs: 2, p2_legs: 0, started_at: new Date(Date.now() - 3600e3 + k * 60e3).toISOString(), completed_at: new Date(Date.now() - 3600e3 + k * 60e3 + 10 * 60e3).toISOString() });
  });
  return { tournament: { id: 't', name: 'Big', code: 'X', status: 'groups', config, winner_id: null, created_at: '' }, players: P.map((id) => ({ id, name: id })), groups: gs, entrants, matches, legs: [], visits };
}

const time = (label: string, f: () => unknown, n = 20) => { f(); const t = performance.now(); for (let i = 0; i < n; i++) f(); console.log(label.padEnd(44), ((performance.now() - t) / n).toFixed(2), 'ms'); };

it('hot paths', () => {
  const d = bigNight();
  console.log('matches', d.matches.length, 'visits', d.visits.length);
  time('state of every match (filter per match)', () => d.matches.forEach((m) => stateFor(m, d.tournament, d.legs, d.visits.filter((v) => v.match_id === m.id))));
  time('computeStats (all players)', () => computeStats(d.matches.map((match) => ({ match, tournament: d.tournament })), d.legs, d.visits));
  time('groupTable x8 (avg tie-break on)', () => d.groups.forEach((g) => groupTable(g.id, d, d.tournament.config)));
  time('groupTable x8 (no avg)', () => d.groups.forEach((g) => groupTable(g.id, d, { ...d.tournament.config, tieBreakers: ['legDiff'] })));
  time('planNight (builds model from tonight)', () => planNight(d));
  const m = modelFor(d);
  time('modelFor (48 finished matches)', () => modelFor(d));
  time('planNight with model', () => planNight(d, Date.now(), {}, m));
  time('suggestions (4 what-ifs)', () => suggestions(d, Date.now(), m), 5);
  time('command centre lists (queue/players/alerts)', () => { buildQueue(d); playerRows(d); buildAlerts(d); });
});
