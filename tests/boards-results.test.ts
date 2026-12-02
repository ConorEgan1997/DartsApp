import { describe, expect, it } from 'vitest';
import { callCheck } from '../src/lib/backend';
import { buildAlerts } from '../src/lib/control';
import { computeRatings } from '../src/lib/ratings';
import { computeStats, headToHead } from '../src/lib/stats';
import { blankMatch, callMatches, defaultConfig, groupTable, resultPatch, staleCalls } from '../src/lib/tournament';
import type { Match, Tournament, TournamentData, Visit } from '../src/lib/types';

const G = 'g1';
const fx = (a: string, b: string, order: number, extra: Partial<Match> = {}): Match =>
  ({ ...blankMatch({ tournament_id: 't', stage: 'group', round: 'G', best_of: 3, group_id: G, player1_id: a, player2_id: b, order_no: order }), ...extra });
const T: Tournament = { id: 't', name: 'T', code: 'ABCDEF', status: 'groups', config: { ...defaultConfig(), boards: ['1', '2', '3'] }, winner_id: null, created_at: '' };

describe('collision-proof board calling', () => {
  it('two devices calling at the same moment never double-book a match or a board', () => {
    let server = [fx('A', 'B', 1), fx('C', 'D', 2), fx('E', 'F', 3)];
    // both iPads finish together and each calls its own board from the same snapshot
    const snap = server.map((m) => ({ ...m }));
    const fromIpad1 = callMatches(snap, ['1', '2'], ['1'])[0];
    const fromIpad2 = callMatches(snap, ['1', '2'], ['2'])[0];
    expect(fromIpad1.id).toBe(fromIpad2.id); // the clash the server has to stop
    const apply = (c: { id: string; patch: Partial<Match> }) => {
      const m = server.find((x) => x.id === c.id);
      const r = callCheck(server, m, c.patch.board!, c.patch.marker_player_id ?? null, false);
      if (r.result === 'ok') server = server.map((x) => (x.id === c.id ? { ...x, board: c.patch.board!, marker_player_id: r.marker } : x));
      return r.result;
    };
    expect(apply(fromIpad1)).toBe('ok');
    expect(apply(fromIpad2)).toBe('taken');
    // the losing device reloads and calls again: gets a different match
    const retry = callMatches(server, ['1', '2'], ['2'])[0];
    expect(apply(retry)).toBe('ok');
    const called = server.filter((m) => m.board);
    expect(new Set(called.map((m) => m.board)).size).toBe(2);
    expect(new Set(called.flatMap((m) => [m.player1_id, m.player2_id])).size).toBe(4);
  });
  it('refuses a busy board or busy players, and drops a marker who got busy', () => {
    const ms = [fx('A', 'B', 1, { board: '1', marker_player_id: 'E' }), fx('A', 'C', 2), fx('D', 'F', 3), fx('E', 'G', 4)];
    expect(callCheck(ms, ms[2], '1', null, false).result).toBe('board_busy');
    expect(callCheck(ms, ms[1], '2', null, false).result).toBe('player_busy');
    expect(callCheck(ms, ms[3], '2', null, false).result).toBe('player_busy'); // E is marking board 1
    expect(callCheck(ms, ms[2], '2', 'E', false)).toEqual({ result: 'ok', marker: null });
    expect(callCheck(ms, ms[1], '2', null, true).result).toBe('ok'); // admin's hand-picked call
    expect(callCheck(ms, { ...ms[2], status: 'live' }, '2', null, true).result).toBe('taken');
  });
  it('a skipped group match really goes to the back of the queue (even from an early round)', () => {
    const ms = [fx('A', 'B', 1, { round_index: 0 }), fx('C', 'D', 2, { round_index: 0 }), fx('E', 'F', 3, { round_index: 1 })];
    ms[0].order_no = 99; // skipped
    expect(callMatches(ms, ['1'])[0].id).toBe(ms[1].id);
  });
  it('skips boards that are out of use', () => {
    const ms = [fx('A', 'B', 1), fx('C', 'D', 2)];
    const calls = callMatches(ms, ['1', '2'], undefined, { out: ['1'] });
    expect(calls.map((c) => c.patch.board)).toEqual(['2']);
  });
});

describe('called-match clock', () => {
  it('flags a called match that has not started after the set minutes, with a skip action', () => {
    const now = Date.parse('2026-12-02T20:10:00Z');
    const ms = [fx('A', 'B', 1, { board: '1', called_at: '2026-12-02T20:03:00Z' }), fx('C', 'D', 2, { board: '2', called_at: '2026-12-02T20:08:00Z' })];
    expect(staleCalls(ms, now, 5).map((m) => m.board)).toEqual(['1']);
    const d: TournamentData = { tournament: T, players: [], groups: [], entrants: [], matches: ms, legs: [], visits: [] };
    const a = buildAlerts(d, now).find((x) => x.id.startsWith('stale-'))!;
    expect(a).toMatchObject({ action: 'skip', board: '1', matchId: ms[0].id });
    expect(a.text).toContain('7 min');
  });
  it('a board out of use gets no "free board" alert', () => {
    const d: TournamentData = { tournament: { ...T, config: { ...T.config, boardsOut: ['2'] } }, players: [], groups: [], entrants: [], matches: [fx('A', 'B', 1)], legs: [], visits: [] };
    const free = buildAlerts(d).filter((a) => a.id.startsWith('free-')).map((a) => a.board);
    expect(free).toEqual(['1', '3']);
  });
});

describe('walkovers and voids', () => {
  const entrants = ['A', 'B', 'C'].map((p, i) => ({ tournament_id: 't', player_id: p, seed: i + 1, group_id: G, group_pos: i }));
  const played = { ...fx('A', 'B', 1), status: 'complete' as const, winner_id: 'A', p1_legs: 2, p2_legs: 1 };
  const wo = { ...fx('A', 'C', 2), ...resultPatch(fx('A', 'C', 2), 'walkover', 'C') };
  const vd = { ...fx('B', 'C', 3), ...resultPatch(fx('B', 'C', 3), 'void', null) };
  it('walkover counts in the table (legs needed to 0); void counts for nothing', () => {
    expect(wo).toMatchObject({ result_type: 'walkover', status: 'complete', winner_id: 'C', p1_legs: 0, p2_legs: 2 });
    const t = groupTable(G, { entrants, matches: [played, wo, vd] }, defaultConfig());
    const row = (p: string) => t.find((r) => r.playerId === p)!;
    expect(row('C')).toMatchObject({ played: 1, won: 1, points: 2, legsFor: 2, legsAgainst: 0 });
    expect(row('B')).toMatchObject({ played: 1, won: 0, lost: 1 }); // the void B v C isn't there
    expect(row('A')).toMatchObject({ played: 2, won: 1, lost: 1 });
  });
  it('darts thrown before a walkover never reach stats, ratings or head-to-head', () => {
    const v = (id: string, pid: string, seq: number, total: number): Visit => ({ id, match_id: wo.id, tournament_id: 't', leg_no: 1, seq, player_id: pid, darts: null, total, darts_used: 3, dbl_attempts: 0 });
    const visits = [v('v1', 'A', 0, 180), v('v2', 'C', 1, 60)];
    const st = computeStats([{ match: wo, tournament: T }, { match: played, tournament: T }], [], visits, ['A', 'C']);
    expect(st.get('A')!.n180).toBe(0);
    expect(st.get('C')!.matchesPlayed).toBe(0);
    expect(headToHead('A', [{ match: wo, tournament: T }], [], visits)).toEqual([]);
    const r = computeRatings([played, wo, vd].map((m) => ({ ...m, completed_at: m.completed_at ?? '2026-12-02T20:00:00Z' })));
    expect(r.get('C')).toBeUndefined(); // C's only result was a walkover
    expect(r.get('A')!.played).toBe(1);
  });
});
