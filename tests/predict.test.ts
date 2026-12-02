import { describe, expect, it } from 'vitest';
import { buildModel, isRealMatch, legChance, legsDistribution, matchSeconds, summarise, type MatchSummary } from '../src/lib/predict';
import { stateFor } from '../src/lib/stats';
import { blankMatch, defaultConfig } from '../src/lib/tournament';
import type { Match, Visit } from '../src/lib/types';

const cfg = defaultConfig();
const T = { config: cfg };

describe('legs in a match', () => {
  it('even players: Bo3 averages 2.5 legs, Bo5 3.75; a mismatch is shorter', () => {
    const e = (bo: number, p: number) => [...legsDistribution(bo, p)].reduce((a, [k, pr]) => a + k * pr, 0);
    expect(e(3, 0.5)).toBeCloseTo(2.5);
    expect(e(5, 0.5)).toBeCloseTo(4.125);
    expect(e(3, 0.9)).toBeCloseTo(2.18);
    expect(e(1, 0.7)).toBe(1);
    expect([...legsDistribution(5, 0.5)].reduce((a, [, pr]) => a + pr, 0)).toBeCloseTo(1);
    // live: 2–1 up in a Bo5 (first to 3): at most 2 more legs
    expect(Math.max(...legsDistribution(5, 0.5, 2, 1).keys())).toBe(2);
  });
});

describe('match summaries', () => {
  it('counts darts in legs won and lost, how long the loser lasted, checkouts and pace', () => {
    const m: Match = { ...blankMatch({ tournament_id: 't', stage: 'group', round: 'G', best_of: 3, player1_id: 'A', player2_id: 'B' }), bull_up_winner_id: 'A', status: 'complete', winner_id: 'A', p1_legs: 2, p2_legs: 0, started_at: '2026-12-02T20:00:00Z', completed_at: '2026-12-02T20:10:00Z', board: '1' };
    let n = 0;
    const v = (leg: number, pid: string, total: number, x: Partial<Visit> = {}): Visit => ({ id: 'v' + n, match_id: m.id, tournament_id: 't', leg_no: leg, seq: n++, player_id: pid, darts: null, total, darts_used: 3, dbl_attempts: 0, ...x });
    // leg 1: A throws first, wins in 9 darts. Leg 2: B throws first; A wins in 9 darts again
    const visits = [v(1, 'A', 180), v(1, 'B', 60), v(1, 'A', 180), v(1, 'B', 60), v(1, 'A', 141, { dbl_attempts: 1 }),
      v(2, 'B', 100), v(2, 'A', 180), v(2, 'B', 100), v(2, 'A', 180), v(2, 'B', 100), v(2, 'A', 141, { dbl_attempts: 1 })];
    const prev = { ...m, id: 'prev', completed_at: '2026-12-02T19:57:00Z' };
    const [a, b] = summarise(m, stateFor(m, T, [], visits), cfg, [prev, m]);
    expect(a).toMatchObject({ legs_won: 2, legs_lost: 0, darts_won: 18, darts: 18, co_hits: 2, co_att: 2, visits: 6, duration_s: 600, changeover_s: 180, valid: true });
    expect(b).toMatchObject({ legs_won: 0, legs_lost: 2, darts_lost: 15, conceded_darts: 18, visits: 5 });
    // the same match tapped through in 40 seconds (testing) is stored but never learned from
    const quick = summarise({ ...m, completed_at: '2026-12-02T20:00:40Z' }, stateFor(m, T, [], visits), cfg);
    expect(quick.every((r) => !r.valid)).toBe(true);
  });
  it('only real matches teach the model: no handicaps, 301/701, straight out or walkovers', () => {
    const m: Match = { ...blankMatch({ tournament_id: 't', stage: 'group', round: 'G', best_of: 3, player1_id: 'A', player2_id: 'B' }), status: 'complete', winner_id: 'A' };
    expect(isRealMatch(m, cfg)).toBe(true);
    expect(isRealMatch(m, { ...cfg, startScore: 701 })).toBe(false);
    expect(isRealMatch(m, { ...cfg, outRule: 'straight' })).toBe(false);
    expect(isRealMatch(m, { ...cfg, handicaps: { B: 401 } })).toBe(false);
    expect(isRealMatch({ ...m, result_type: 'walkover' }, cfg)).toBe(false);
  });
});

// synthetic history: a strong player S (wins legs in 15 darts), a weak W (27), and average players
function row(pid: string, opp: string, won: number, lost: number, dWon: number, conc: number, avg: number, i: number, extra: Partial<MatchSummary> = {}): MatchSummary {
  const darts = (won + lost) * 20;
  return { match_id: `m${i}`, tournament_id: 'old', player_id: pid, opponent_id: opp, completed_at: new Date(Date.UTC(2026, 10, 1, 20, i)).toISOString(), best_of: 3, valid: true,
    legs_won: won, legs_lost: lost, darts_won: won * dWon, darts_lost: lost * 20, conceded_darts: lost * conc, points: (avg / 3) * darts, darts, co_hits: won, co_att: won * 3, visits: Math.round(darts / 3), duration_s: Math.round(darts / 3) * 2 * 15, changeover_s: 120, ...extra };
}
function history() {
  const rows: MatchSummary[] = [];
  for (let i = 0; i < 30; i++) {
    rows.push(row('S', 'W', 2, 0, 15, 0, 90, i), row('W', 'S', 0, 2, 27, 15, 45, i));
    rows.push(row('M1', 'M2', 2, 1, 21, 21, 60, 100 + i), row('M2', 'M1', 1, 2, 21, 21, 60, 100 + i));
  }
  return rows;
}

describe('fidelity: undone, reopened and reset games', () => {
  it('a reopened game keeps its darts but not its clock', () => {
    const m: Match = { ...blankMatch({ tournament_id: 't', stage: 'group', round: 'G', best_of: 1, player1_id: 'A', player2_id: 'B' }), bull_up_winner_id: 'A', status: 'complete', winner_id: 'A', p1_legs: 1, started_at: '2026-12-02T20:00:00Z', completed_at: '2026-12-02T20:50:00Z', board: '1' };
    const vs: Visit[] = [180, 180, 141].map((t, i) => ({ id: 'r' + i, match_id: m.id, tournament_id: 't', leg_no: 1, seq: i * 2, player_id: 'A', darts: null, total: t, darts_used: 3, dbl_attempts: i === 2 ? 1 : 0 }));
    const b: Visit[] = [60, 60].map((t, i) => ({ id: 'b' + i, match_id: m.id, tournament_id: 't', leg_no: 1, seq: i * 2 + 1, player_id: 'B', darts: null, total: t, darts_used: 3, dbl_attempts: 0 }));
    const [a] = summarise(m, stateFor(m, T, [], [...vs, ...b]), cfg, [], { untimed: true });
    expect(a.duration_s).toBeNull();
    expect(a.changeover_s).toBeNull();
    expect(a.darts_won).toBe(9);
    expect(a.valid).toBe(true); // a real game that was corrected: its darts still teach the model
  });
  it('one game with a wildly long clock barely moves a player’s pace', () => {
    const base = history();
    const odd = base.map((r) => (r.match_id === 'm0' ? { ...r, duration_s: (r.duration_s ?? 0) * 8 } : r)); // left open for ages
    const a = buildModel(base, { now: Date.UTC(2026, 11, 2) }), b = buildModel(odd, { now: Date.UTC(2026, 11, 2) });
    expect(b.profiles.get('S')!.pace! / a.profiles.get('S')!.pace!).toBeLessThan(1.06);
    expect(b.field.pace / a.field.pace).toBeLessThan(1.02); // the field uses medians
    expect(b.factor / a.factor).toBeLessThan(1.05);
  });
});

describe('the model', () => {
  it('learns who wins legs and how long they take', () => {
    const m = buildModel(history(), { now: Date.UTC(2026, 11, 2) });
    expect(legChance(m, 'S', 'W')).toBeGreaterThan(0.9);
    expect(legChance(m, 'M1', 'M2', false)).toBeCloseTo(0.5, 1); // same averages
    expect(legChance(m, 'M1', 'M2')).toBeGreaterThan(0.6); // but M1 wins 2 of every 3 legs between them
    const mismatch = matchSeconds(m, 'S', 'W', 3), even = matchSeconds(m, 'M1', 'M2', 3);
    expect(mismatch.legs).toBeLessThan(even.legs);
    // S wins in ~15 darts, W lasts ~… : a leg is far shorter than an average leg
    expect(mismatch.legSeconds).toBeLessThan(even.legSeconds);
    expect(m.learnedFrom.players).toBe(4);
  });
  it('a new player leans on the field average, a regular on their own numbers', () => {
    const rows = [...history(), row('N', 'M1', 1, 0, 12, 0, 100, 500), row('M1', 'N', 0, 1, 21, 12, 60, 500)];
    const m = buildModel(rows, { now: Date.UTC(2026, 11, 2) });
    const n = m.profiles.get('N')!, s = m.profiles.get('S')!;
    expect(Math.abs(n.winDarts - m.field.winDarts)).toBeLessThan(Math.abs(12 - m.field.winDarts) * 0.2); // 1 leg: ~90% field
    expect(Math.abs(s.winDarts - 15)).toBeLessThan(Math.abs(m.field.winDarts - 15) * 0.25);              // 60 legs: mostly own
  });
  it('recent form counts more', () => {
    const rows: MatchSummary[] = [];
    for (let i = 0; i < 40; i++) rows.push(row('F', 'X', 1, 1, i < 20 ? 30 : 15, 20, 50, i)); // older 30-dart legs, recent 15-dart legs
    const m = buildModel(rows, { now: Date.UTC(2026, 11, 2), shrinkLegs: 0 });
    expect(m.profiles.get('F')!.winDarts).toBeLessThan(22.5);
    const flat = buildModel(rows, { now: Date.UTC(2026, 11, 2), shrinkLegs: 0, formHalfLife: 1e9 });
    expect(flat.profiles.get('F')!.winDarts).toBeCloseTo(22.5, 1);
  });
  it('corrects itself when matches run longer than predicted', () => {
    const base = buildModel(history(), { now: Date.UTC(2026, 11, 2) });
    const slow = buildModel(history().map((r) => ({ ...r, duration_s: (r.duration_s ?? 600) * 1.3 })), { now: Date.UTC(2026, 11, 2) });
    // pace is learned from the same durations, so the factor stays near 1 and predictions scale with pace
    expect(matchSeconds(slow, 'M1', 'M2', 3).mean / matchSeconds(base, 'M1', 'M2', 3).mean).toBeCloseTo(1.3, 1);
    expect(base.factor).toBeGreaterThan(0.6);
  });
  it('with no history at all it falls back to the minutes-per-leg setting', () => {
    const m = buildModel([], { fallbackLegMins: 4 });
    const x = matchSeconds(m, 'A', 'B', 3);
    expect(x.legs).toBeCloseTo(2.5);
    expect(x.legSeconds / 60).toBeCloseTo(4, 0);
  });
  it('head-to-head counts once two players have met over enough legs', () => {
    const rows = [...history()];
    for (let i = 0; i < 8; i++) rows.push(row('M1', 'M2', 2, 0, 21, 21, 60, 300 + i), row('M2', 'M1', 0, 2, 21, 21, 60, 300 + i));
    const m = buildModel(rows, { now: Date.UTC(2026, 11, 2) });
    expect(legChance(m, 'M1', 'M2')).toBeGreaterThan(legChance(m, 'M1', 'M2', false));
  });
});
