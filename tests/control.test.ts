import { describe, expect, it } from 'vitest';
import { buildAlerts, buildQueue, playerRows, progress } from '../src/lib/control';
import { buildGroupFixtures, callMatches, defaultConfig } from '../src/lib/tournament';
import type { Group, Match, TournamentData, TournamentPlayer } from '../src/lib/types';

function night(players = 12, groupsN = 4, boards = ['1', '2']): TournamentData {
  const groups: Group[] = Array.from({ length: groupsN }, (_, i) => ({ id: 'g' + i, tournament_id: 't', name: 'Group ' + 'ABCDEFGH'[i], position: i }));
  const per = players / groupsN;
  const entrants: TournamentPlayer[] = Array.from({ length: players }, (_, i) => ({ tournament_id: 't', player_id: 'p' + i, seed: i, group_id: 'g' + Math.floor(i / per), group_pos: i % per }));
  const cfg = { ...defaultConfig(), numGroups: groupsN, boards, autoCall: true };
  return {
    tournament: { id: 't', name: 'Night', code: 'X', status: 'groups', config: cfg, winner_id: null, created_at: '' },
    players: entrants.map((e) => ({ id: e.player_id, name: e.player_id.toUpperCase() })),
    groups, entrants, matches: buildGroupFixtures('t', groups, entrants, 3), legs: [], visits: [],
  };
}
const apply = (d: TournamentData, ps: { id: string; patch: Partial<Match> }[]) => ps.forEach(({ id, patch }) => Object.assign(d.matches.find((m) => m.id === id)!, patch));

describe('command centre', () => {
  it('queue says exactly why a match must wait', () => {
    const d = night();
    apply(d, callMatches(d.matches, ['1', '2'], undefined, { markerRule: 'loser', players: d.entrants.map((e) => e.player_id) }));
    const q = buildQueue(d);
    expect(q.length).toBe(d.matches.length - 2);
    const called = d.matches.filter((m) => m.board);
    for (const item of q) {
      const clash = called.find((c) => [c.player1_id, c.player2_id, c.marker_player_id].some((p) => p === item.match.player1_id || p === item.match.player2_id));
      expect(item.ready).toBe(!clash);
      if (clash) expect(item.reason).toMatch(/called on Board|marking Board/);
    }
  });

  it('player rows: playing, called, marking, waiting, done', () => {
    const d = night();
    apply(d, callMatches(d.matches, ['1', '2'], undefined, { markerRule: 'free', players: d.entrants.map((e) => e.player_id) }));
    const live = d.matches.find((m) => m.board === '1')!;
    Object.assign(live, { status: 'live', marker_id: 'dev', marker_seen_at: new Date().toISOString() });
    const rows = new Map(playerRows(d).map((r) => [r.playerId, r]));
    expect(rows.get(live.player1_id!)!.state).toBe('playing');
    expect(rows.get(live.marker_player_id!)!.state).toBe('marking');
    const calledM = d.matches.find((m) => m.board === '2')!;
    expect(rows.get(calledM.player1_id!)!.state).toBe('called');
    expect([...rows.values()].filter((r) => r.state === 'waiting').length).toBeGreaterThan(0);
    // finish every match of one player -> done
    const p = 'p0';
    d.matches.filter((m) => m.player1_id === p || m.player2_id === p).forEach((m) => Object.assign(m, { status: 'complete', winner_id: p, board: null, completed_at: '2026-01-01T20:00:00Z' }));
    expect(new Map(playerRows(d).map((r) => [r.playerId, r])).get(p)!.state).toBe('done');
  });

  it('alerts: free board, nobody marking, silent marker, group stage done, offline', () => {
    const d = night();
    const now = Date.parse('2026-01-01T21:00:00Z');
    let a = buildAlerts(d, now);
    expect(a.filter((x) => x.action === 'call').map((x) => x.board)).toEqual(['1', '2']);
    apply(d, callMatches(d.matches, ['1', '2'], undefined, { players: d.entrants.map((e) => e.player_id) }));
    const [m1, m2] = d.matches.filter((m) => m.board);
    Object.assign(m1, { status: 'live', marker_id: null });
    Object.assign(m2, { status: 'live', marker_id: 'dev', marker_name: 'Bob', marker_seen_at: '2026-01-01T20:55:00Z' });
    a = buildAlerts(d, now, { offline: true, waiting: 3 });
    expect(a[0].level).toBe('warn');
    expect(a.map((x) => x.id)).toEqual(expect.arrayContaining(['offline', 'nomark-' + m1.id, 'silent-' + m2.id]));
    expect(a.find((x) => x.id === 'silent-' + m2.id)!.text).toContain('5 min');
    expect(a.some((x) => x.action === 'call')).toBe(false); // both boards busy
    d.matches.forEach((m) => Object.assign(m, { status: 'complete', winner_id: m.player1_id, completed_at: '2026-01-01T20:00:00Z', board: null }));
    a = buildAlerts(d, now);
    expect(a.some((x) => x.action === 'knockout')).toBe(true);
    expect(progress(d)).toEqual({ done: 12, total: 12, live: 0 });
  });

  it('scales: 40 players, 8 groups, 8 boards – no player double-booked, queue always consistent', () => {
    const d = night(40, 8, ['1', '2', '3', '4', '5', '6', '7', '8']);
    const ids = d.entrants.map((e) => e.player_id);
    apply(d, callMatches(d.matches, d.tournament.config.boards!, undefined, { players: ids }));
    let t = 0, guard = 0;
    while (d.matches.some((m) => m.status !== 'complete') && guard++ < 500) {
      const active = d.matches.filter((m) => m.board && m.status !== 'complete');
      const people = active.flatMap((m) => [m.player1_id, m.player2_id, m.marker_player_id]).filter(Boolean);
      expect(new Set(people).size).toBe(people.length);           // nobody in two places at once
      const m = active[0];
      if (!m) { apply(d, callMatches(d.matches, d.tournament.config.boards!, undefined, { players: ids })); continue; }
      Object.assign(m, { status: 'complete', winner_id: m.player1_id, completed_at: new Date(Date.UTC(2026, 0, 1, 19, 0, t++)).toISOString() });
      apply(d, callMatches(d.matches, d.tournament.config.boards!, [m.board!], { players: ids }));
      const q = buildQueue(d);
      expect(q.every((x) => x.ready === (x.reason === null))).toBe(true);
    }
    expect(d.matches.every((m) => m.status === 'complete')).toBe(true);
    expect(d.matches.length).toBe(80); // 8 groups of 5 -> 10 matches each
  });
});
