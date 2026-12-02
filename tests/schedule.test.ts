import { describe, expect, it } from 'vitest';
import { expectedLegs, groupOptions, modelFor, planNight, regroupBlocked, suggestions } from '../src/lib/schedule';
import { buildGroupFixtures, callMatches, defaultConfig } from '../src/lib/tournament';
import type { Group, TournamentConfig, TournamentData } from '../src/lib/types';

const NOW = new Date(2026, 11, 4, 19, 0).getTime(); // 19:00 local
const P = 'ABCDEFGH'.split('');
function night(cfg: Partial<TournamentConfig> = {}, started = false): TournamentData {
  const groups: Group[] = [{ id: 'g1', tournament_id: 't', name: 'Group A', position: 0 }, { id: 'g2', tournament_id: 't', name: 'Group B', position: 1 }];
  const entrants = P.map((p, i) => ({ tournament_id: 't', player_id: p, seed: i + 1, group_id: i < 4 ? 'g1' : 'g2', group_pos: i % 4 }));
  const config = { ...defaultConfig(), numGroups: 2, playersPerGroup: 4, qualifiersPerGroup: 2, boards: ['1', '2'], schedule: { start: '19:00', legMins: 4, restMins: 5 }, ...cfg };
  config.lengths = { ...config.lengths, group: 3, SF: 3, F: 5 };
  return {
    tournament: { id: 't', name: 'T', code: 'X', status: started ? 'groups' : 'setup', config, winner_id: null, created_at: '' },
    players: P.map((id) => ({ id, name: id })), groups, entrants,
    matches: started ? buildGroupFixtures('t', groups, entrants, 3) : [], legs: [], visits: [],
  };
}
const hm = (t: number) => new Date(t).toTimeString().slice(0, 5);

describe('night plan', () => {
  it('plans every group match and the knockout on the boards, without clashes', () => {
    const p = planNight(night(), NOW);
    expect(p.items.filter((i) => i.stage === 'group')).toHaveLength(12);
    expect(p.items.filter((i) => i.stage === 'ko').map((i) => i.round).sort()).toEqual(['F', 'SF', 'SF']);
    for (const b of ['1', '2']) {
      const on = p.items.filter((i) => i.board === b).sort((x, y) => x.start - y.start);
      for (let i = 1; i < on.length; i++) expect(on[i].start).toBeGreaterThanOrEqual(on[i - 1].end);
    }
    for (const pid of P) {
      const mine = p.items.filter((i) => i.p1 === pid || i.p2 === pid).sort((x, y) => x.start - y.start);
      for (let i = 1; i < mine.length; i++) expect(mine[i].start).toBeGreaterThanOrEqual(mine[i - 1].end); // never two at once
    }
    // the rest time never leaves a board empty while a match could be played: group games follow on,
    // with just the changeover (calling, chalking, bull-up) between them
    const co = p.model.field.changeover * 1000;
    expect(co).toBe(150_000); // default until changeovers have been seen
    for (const b of ['1', '2']) {
      const g = p.items.filter((i) => i.board === b && i.stage === 'group').sort((x, y) => x.start - y.start);
      for (let i = 1; i < g.length; i++) expect(g[i].start).toBe(g[i - 1].end + co);
    }
    expect(p.finishRange[0]).toBeLessThan(p.finish);
    expect(p.finishRange[1]).toBeGreaterThan(p.finish);
    const ko = p.items.filter((i) => i.stage === 'ko');
    expect(Math.min(...ko.map((i) => i.start))).toBeGreaterThanOrEqual(p.groupsEnd!);
    expect(p.items[0].start).toBe(NOW);
    // 12 × Bo3 at 4 min/leg on 2 boards ≈ 64 min of groups, then semis and a Bo5 final
    expect(expectedLegs(3)).toBeCloseTo(2.65);
    expect((p.groupsEnd! - NOW) / 60_000).toBeGreaterThan(60);
    expect((p.finish - NOW) / 60_000).toBeLessThan(150);
  });
  it('never plans a late arrival before they get there, and front-loads someone leaving early', () => {
    const base = planNight(night({}, true), NOW);
    const lastEnd = (p: ReturnType<typeof planNight>, pid: string) => Math.max(...p.items.filter((i) => i.p1 === pid || i.p2 === pid).map((i) => i.end));
    const p = planNight(night({ schedule: { start: '19:00', legMins: 4, restMins: 5, players: { A: { arrive: '19:45' }, E: { leave: '19:50' } } } }, true), NOW);
    const aMatches = p.items.filter((i) => i.p1 === 'A' || i.p2 === 'A');
    expect(Math.min(...aMatches.map((i) => i.start))).toBeGreaterThanOrEqual(new Date(2026, 11, 4, 19, 45).getTime());
    expect(lastEnd(p, 'E')).toBeLessThan(lastEnd(base, 'E'));
    // once A is marked here, the arrival time no longer holds them back
    const here = planNight(night({ schedule: { start: '19:00', legMins: 4, players: { A: { arrive: '19:45', here: true } } } }, true), NOW);
    expect(Math.min(...here.items.filter((i) => i.p1 === 'A' || i.p2 === 'A').map((i) => i.start))).toBe(NOW);
  });
  it('warns when the night runs past the finish time, or a leaver can’t fit, and suggests fixes', () => {
    const d = night({ schedule: { start: '19:00', finishBy: '20:30', legMins: 4, restMins: 5, players: { E: { leave: '19:20' } } } }, true);
    const p = planNight(d, NOW);
    expect(p.overBy).toBeGreaterThan(0);
    expect(p.warnings.map((w) => w.text).join(' ')).toMatch(/Planned finish .* after your 20:30 finish/);
    expect(p.warnings.some((w) => w.players?.includes('E'))).toBe(true);
    const s = suggestions(d, NOW);
    expect(s.map((x) => x.id)).toEqual(expect.arrayContaining(['group', 'board']));
    expect(s.every((x) => x.finish < p.finish)).toBe(true);
  });
  it('handles times after midnight', () => {
    const late = new Date(2026, 11, 4, 23, 30).getTime();
    const p = planNight(night({ schedule: { start: '23:30', finishBy: '00:15', legMins: 4 } }, true), late);
    expect(hm(p.items[0].start)).toBe('23:30');
    expect(p.overBy).toBeGreaterThan(0); // finish-by is 00:15 the next morning, not the morning before
    expect(p.overBy!).toBeLessThan(200);
  });
});

describe('planned flow follows the group schedule, spaced out', () => {
  it('one board: fixture order, nobody plays twice in a row, attendance first', () => {
    const d = night({ boards: ['1'], schedule: { start: '19:00', legMins: 4, restMins: 0 } }, true);
    const p = planNight(d, NOW);
    const seq = p.items.filter((i) => i.stage === 'group').map((i) => d.matches.find((m) => m.id === i.id)!);
    for (let i = 1; i < seq.length; i++) {
      const prev = [seq[i - 1].player1_id, seq[i - 1].player2_id];
      expect(prev.includes(seq[i].player1_id) || prev.includes(seq[i].player2_id)).toBe(false);
    }
    // close to the schedule: no match moves more than 2 places
    seq.forEach((m, i) => expect(Math.abs(m.order_no - 1 - i)).toBeLessThanOrEqual(2));
    // someone leaving early still goes first, then the schedule carries on
    const leaver = planNight(night({ boards: ['1'], schedule: { start: '19:00', legMins: 4, restMins: 0, players: { H: { leave: '19:45' } } } }, true), NOW);
    const first = leaver.items[0];
    expect(first.p1 === 'H' || first.p2 === 'H').toBe(true);
  });
  it('several boards: a player gets at least one match off between games when possible', () => {
    const p = planNight(night({ boards: ['1', '2'], schedule: { start: '19:00', legMins: 4, restMins: 0 } }, true), NOW);
    for (const pid of P) {
      const mine = p.items.filter((i) => i.stage === 'group' && (i.p1 === pid || i.p2 === pid)).sort((a, b) => a.start - b.start);
      for (let i = 1; i < mine.length; i++) expect(mine[i].start - mine[i - 1].end).toBeGreaterThan(0);
    }
  });
});

describe('predictions from history and tonight', () => {
  const hist = (pid: string, opp: string, won: number, lost: number, dWon: number, conc: number, avg: number, i: number) => {
    const darts = (won + lost) * 20;
    return { match_id: 'h' + i + pid, tournament_id: 'old', player_id: pid, opponent_id: opp, completed_at: new Date(Date.UTC(2026, 10, 1, 20, i)).toISOString(), best_of: 3, valid: true,
      legs_won: won, legs_lost: lost, darts_won: won * dWon, darts_lost: lost * 20, conceded_darts: lost * conc, points: (avg / 3) * darts, darts, co_hits: won, co_att: won * 3, visits: Math.round(darts / 3), duration_s: Math.round(darts / 3) * 2 * 15, changeover_s: 120 };
  };
  it('a mismatch is planned shorter than an even match', () => {
    const rows = [];
    for (let i = 0; i < 20; i++) rows.push(hist('A', 'X', 2, 0, 15, 0, 95, i), hist('B', 'X', 0, 2, 27, 15, 40, 100 + i), hist('C', 'X', 2, 1, 21, 21, 60, 200 + i), hist('D', 'X', 1, 2, 21, 21, 60, 300 + i));
    const d = night({}, true);
    const m = modelFor(d, rows as any, NOW);
    expect(m.field.changeover).toBe(120); // learned from history
    const p = planNight(d, NOW, {}, m);
    const len = (a: string, b: string) => { const i = p.items.find((x) => (x.p1 === a && x.p2 === b) || (x.p1 === b && x.p2 === a))!; return i.end - i.start; };
    expect(len('A', 'B')).toBeLessThan(len('C', 'D'));
  });
  it('tonight’s finished matches teach it tonight’s pace', () => {
    const d = night({}, true);
    const before = planNight(d, NOW);
    // two matches tonight took 20 minutes each for a 2–1 (much slower than 4 min a leg)
    for (const m of d.matches.slice(0, 2)) Object.assign(m, { status: 'complete', winner_id: m.player1_id, p1_legs: 2, p2_legs: 1, bull_up_winner_id: m.player1_id, started_at: new Date(NOW - 40 * 60_000).toISOString(), completed_at: new Date(NOW - 20 * 60_000).toISOString() });
    let n = 0;
    for (const m of d.matches.slice(0, 2)) for (const leg of [1, 2, 3]) {
      const w = leg === 2 ? m.player2_id! : m.player1_id!, l = w === m.player1_id ? m.player2_id! : m.player1_id!;
      const first = leg === 2 ? m.player2_id! : m.player1_id!; // alternate starts
      const seqs = first === w ? [w, l, w, l, w] : [l, w, l, w, l, w];
      let seq = 0, rem = 501;
      for (const pid of seqs) { const t = pid === w ? (rem > 180 ? 180 : rem) : 26; if (pid === w) rem -= t; d.visits.push({ id: 'x' + n++, match_id: m.id, tournament_id: 't', leg_no: leg, seq: seq++, player_id: pid, darts: null, total: t, darts_used: 3, dbl_attempts: pid === w && rem === 0 ? 1 : 0 }); }
    }
    const after = planNight(d, NOW);
    expect(after.model.learnedFrom.tonight).toBe(2);
    expect(after.finish - NOW).toBeGreaterThan((before.finish - NOW) * 1.3);
    expect(after.accuracy?.n).toBe(2);
  });
});

describe('planning a night later today (testing early in the morning)', () => {
  it('at 04:28 a 16:00 start means this afternoon – even with a match already started at 04:00', () => {
    const now = new Date(2026, 11, 2, 4, 28).getTime();
    const d = night({ schedule: { start: '16:00', finishBy: '22:00', legMins: 4, restMins: 5, players: { A: { arrive: '16:30' } } } }, true);
    const m = d.matches.find((x) => x.player1_id === 'B' || x.player2_id === 'B')!;
    Object.assign(m, { status: 'live', board: '1', bull_up_winner_id: m.player1_id, started_at: new Date(2026, 11, 2, 4, 0).toISOString() });
    const p = planNight(d, now);
    const at = (h: number, mi = 0) => new Date(2026, 11, 2, h, mi).getTime();
    expect(p.start).toBe(at(16));
    expect(p.items.filter((i) => i.status === 'planned').every((i) => i.start >= at(16))).toBe(true);
    expect(Math.min(...p.items.filter((i) => i.p1 === 'A' || i.p2 === 'A').map((i) => i.start))).toBeGreaterThanOrEqual(at(16, 30));
    expect(p.finish).toBeLessThan(at(22));
    expect(p.overBy).toBeNull();
  });
  it('at 00:30 a 19:00 start means last night', () => {
    const now = new Date(2026, 11, 3, 0, 30).getTime();
    const p = planNight(night({ schedule: { start: '19:00', finishBy: '01:00', legMins: 4 } }, true), now);
    expect(p.start).toBe(now); // the night is under way: plan from now
    expect(p.overBy).toBeGreaterThan(0); // finish-by is 01:00 tonight, 30 min away
    expect(p.overBy!).toBeLessThan(180);
  });
});

describe('a set date', () => {
  it('pins the night to that date: start, arrivals and finish-by (past midnight too)', () => {
    const now = new Date(2026, 11, 2, 17, 19).getTime(); // Wed 2 Dec, 17:19
    const at = (dd: number, h: number, mi = 0) => new Date(2026, 11, dd, h, mi).getTime();
    const d = night({ schedule: { date: '2026-12-05', start: '19:00', finishBy: '00:30', legMins: 4, players: { A: { arrive: '19:30' } } } }, true);
    const p = planNight(d, now);
    expect(p.start).toBe(at(5, 19));
    expect(Math.min(...p.items.filter((i) => i.p1 === 'A' || i.p2 === 'A').map((i) => i.start))).toBeGreaterThanOrEqual(at(5, 19, 30));
    expect(p.overBy).toBeNull(); // 00:30 is Sunday morning, after the night ends
    // without a date, the same times mean tonight
    const tonight = planNight(night({ schedule: { start: '19:00', legMins: 4 } }, true), now);
    expect(tonight.start).toBe(at(2, 19));
  });
});

describe('groups by arrival', () => {
  // 12 players, 4 groups of 3; three arrive late (in different groups today)
  function twelve(times: Record<string, { arrive: string }>, started = false): TournamentData {
    const ids = 'ABCDEFGHIJKL'.split('');
    const groups: Group[] = [0, 1, 2, 3].map((i) => ({ id: 'g' + i, tournament_id: 't', name: 'Group ' + 'ABCD'[i], position: i }));
    const entrants = ids.map((p, i) => ({ tournament_id: 't', player_id: p, seed: i + 1, group_id: 'g' + (i % 4), group_pos: Math.floor(i / 4) }));
    const config = { ...defaultConfig(), numGroups: 4, playersPerGroup: 3, qualifiersPerGroup: 1, boards: ['1', '2'], schedule: { start: '19:00', legMins: 4, restMins: 5, players: times } };
    return { tournament: { id: 't', name: 'T', code: 'X', status: started ? 'groups' : 'setup', config, winner_id: null, created_at: '' }, players: ids.map((id) => ({ id, name: id })), groups, entrants,
      matches: started ? buildGroupFixtures('t', groups, entrants, 3) : [], legs: [], visits: [] };
  }
  const late = { B: { arrive: '20:30' }, G: { arrive: '20:30' }, L: { arrive: '20:30' } };
  it('puts the late arrivals together and plans an earlier finish than keeping or spreading them', () => {
    const opts = groupOptions(twelve(late), NOW);
    const best = opts[0];
    expect(best.id === 'balanced' || best.id === 'together').toBe(true);
    expect(best.groups.some((g) => ['B', 'G', 'L'].every((p) => g.includes(p)))).toBe(true);
    const cur = opts.find((o) => o.id === 'current')!, spread = opts.find((o) => o.id === 'spread');
    expect(best.finish).toBeLessThan(cur.finish);
    if (spread) expect(best.finish).toBeLessThanOrEqual(spread.finish);
    for (const o of opts) expect(o.groups.flat().sort().join('')).toBe('ABCDEFGHIJKL'); // everyone exactly once
  });
  it('is locked once any group match has started', () => {
    const d = twelve(late, true);
    expect(regroupBlocked(d)).toBeNull();
    d.matches[0].bull_up_winner_id = d.matches[0].player1_id;
    expect(regroupBlocked(d)).toMatch(/1 group match has already started/);
    expect(regroupBlocked({ ...twelve(late, true), matches: [...twelve(late, true).matches, { ...d.matches[0], stage: 'ko' }] })).toMatch(/knockout/);
  });
});

describe('as fast as possible', () => {
  it('never finishes later than spreading games out, and plays back-to-back freely', () => {
    for (const boards of [['1'], ['1', '2'], ['1', '2', '3']]) {
      const spread = planNight(night({ boards, schedule: { start: '19:00', legMins: 4, restMins: 5 } }, true), NOW);
      const fast = planNight(night({ boards, schedule: { start: '19:00', legMins: 4, restMins: 5, style: 'fast' } }, true), NOW);
      expect(fast.finish).toBeLessThanOrEqual(spread.finish);
      // no rest: a board never waits while a game could be played
      for (const b of boards) {
        const g = fast.items.filter((i) => i.board === b && i.stage === 'group').sort((x, y) => x.start - y.start);
        for (let i = 1; i < g.length; i++) expect(g[i].start).toBe(g[i - 1].end + fast.model.field.changeover * 1000);
      }
    }
  });
  it('the caller puts on the game of whoever has most games left, even if they just played', () => {
    const d = night({}, true);
    // A and B have just played each other (finished a moment ago); everyone else has 3 games left, A and B 2
    const ab = d.matches.find((m) => [m.player1_id, m.player2_id].sort().join() === 'A,B')!;
    Object.assign(ab, { status: 'complete', winner_id: 'A', completed_at: new Date(NOW).toISOString() });
    const first = (fast: boolean) => d.matches.find((m) => m.id === callMatches(d.matches, ['1'], undefined, { fast })[0].id)!;
    const f = first(true);
    expect([f.player1_id, f.player2_id].some((p) => p === 'A' || p === 'B')).toBe(false); // they have fewer left
    const ord = [...d.matches].filter((m) => m.status === 'pending').sort((a, b) => a.order_no - b.order_no);
    expect(first(false).id).not.toBe(undefined);
    expect(ord.length).toBeGreaterThan(0);
  });
});

describe('adjusts through the night', () => {
  const co = (p: ReturnType<typeof planNight>) => p.model.field.changeover * 1000;
  it('a game finishing early brings the next one on that board forward; a slow one pushes it back', () => {
    const d = night({ boards: ['1', '2'] }, true);
    const p0 = planNight(d, NOW);
    const first = p0.items.find((i) => i.board === '1')!;
    const m = d.matches.find((x) => x.id === first.id)!;
    const nextOn1 = (p: ReturnType<typeof planNight>) => p.items.filter((i) => i.board === '1' && i.status === 'planned').sort((a, b) => a.start - b.start)[0];
    // board 2's first game started at the same time and is still going
    const other = d.matches.find((x) => x.id === p0.items.find((i) => i.board === '2')!.id)!;
    Object.assign(other, { board: '2', status: 'live', bull_up_winner_id: other.player1_id, started_at: new Date(NOW).toISOString() });
    // 5 minutes in, board 1's game is already over (quick 2–0)
    const t = NOW + 5 * 60_000;
    Object.assign(m, { board: '1', status: 'complete', winner_id: m.player1_id, p1_legs: 2, p2_legs: 0, bull_up_winner_id: m.player1_id, started_at: new Date(NOW).toISOString(), completed_at: new Date(t).toISOString() });
    const quick = planNight(d, t);
    expect(nextOn1(quick).start).toBe(t + co(quick)); // straight after the changeover
    // compared with the same moment if that game were still going, everything after it comes forward
    const stillOn = planNight({ ...d, matches: d.matches.map((x) => (x.id === m.id ? { ...x, status: 'live' as const, winner_id: null, p1_legs: 0, p2_legs: 0, completed_at: null } : x)) }, t);
    expect(nextOn1(quick).start).toBeLessThan(nextOn1(stillOn).start);
    expect(quick.finish).toBeLessThanOrEqual(stillOn.finish);
    // instead: still going 25 minutes in at 1–1 – the board stays busy past now
    Object.assign(m, { status: 'live', winner_id: null, p1_legs: 1, p2_legs: 1, completed_at: null });
    const late = NOW + 25 * 60_000;
    const slow = planNight(d, late);
    const live = slow.items.find((i) => i.id === m.id)!;
    expect(live.status).toBe('live');
    expect(live.end).toBeGreaterThan(late);
    expect(nextOn1(slow).start).toBeGreaterThanOrEqual(live.end + co(slow));
  });
  it('a game called by hand, or scored away from the boards, is planned as it is (not twice)', () => {
    const d = night({ boards: ['1', '2'] }, true);
    const pick = d.matches[d.matches.length - 1]; // the last fixture, called early by hand
    Object.assign(pick, { board: '2' });
    const p = planNight(d, NOW);
    const it2 = p.items.find((i) => i.id === pick.id)!;
    expect(it2.status).toBe('called');
    expect(it2.board).toBe('2');
    expect(it2.start).toBe(NOW);
    // a game being scored with no board: its players are busy, it isn't planned again, no board is used
    const off = d.matches[0];
    Object.assign(off, { status: 'live', bull_up_winner_id: off.player1_id, started_at: new Date(NOW).toISOString() });
    const q = planNight(d, NOW);
    expect(q.items.filter((i) => i.id === off.id)).toHaveLength(1);
    const offItem = q.items.find((i) => i.id === off.id)!;
    for (const pid of [off.player1_id, off.player2_id]) {
      const next = q.items.filter((i) => i.id !== off.id && (i.p1 === pid || i.p2 === pid)).sort((a, b) => a.start - b.start)[0];
      expect(next.start).toBeGreaterThanOrEqual(offItem.end);
    }
  });
});

describe('fidelity: undo, reset and reopen', () => {
  it('follows the match as it is now, whatever happened to it', () => {
    const d = night({ boards: ['1', '2'] }, true);
    const m = d.matches[0];
    const at = NOW + 30 * 60_000;
    // finished on board 1 …
    Object.assign(m, { board: '1', status: 'complete', winner_id: m.player1_id, p1_legs: 2, p2_legs: 1, bull_up_winner_id: m.player1_id, started_at: new Date(NOW).toISOString(), completed_at: new Date(NOW + 12 * 60_000).toISOString() });
    expect(planNight(d, at).accuracy?.n).toBe(1);
    // … then reopened (winning visit undone): live again at 1–1, board 1 busy, not in tonight's accuracy
    Object.assign(m, { status: 'live', winner_id: null, p1_legs: 1, completed_at: null });
    const reopened = planNight(d, at, {}, modelFor(d, [], at, new Set([m.id])));
    const it1 = reopened.items.find((i) => i.id === m.id)!;
    expect(it1.status).toBe('live');
    expect(it1.end).toBeGreaterThan(at);
    expect(reopened.items.filter((i) => i.board === '1' && i.id !== m.id).every((i) => i.start >= it1.end)).toBe(true);
    // re-finished later: its stretched clock is kept out of accuracy and learning
    Object.assign(m, { status: 'complete', winner_id: m.player1_id, p1_legs: 2, completed_at: new Date(at).toISOString() });
    const refinished = planNight(d, at, {}, modelFor(d, [], at, new Set([m.id])));
    expect(refinished.accuracy).toBeNull();
    // … or reset completely: back to a called game on board 1 that starts now
    Object.assign(m, { status: 'pending', winner_id: null, p1_legs: 0, p2_legs: 0, bull_up_winner_id: null, started_at: null, completed_at: null });
    const reset = planNight(d, at);
    const it2 = reset.items.find((i) => i.id === m.id)!;
    expect(it2.status).toBe('called');
    expect(it2.start).toBe(at);
    expect(reset.items.filter((i) => i.id === m.id)).toHaveLength(1);
  });
});

describe("a group whose next game is waiting on someone", () => {
  // Conor's night, 2 Dec 2026: 1 board, 4 groups of 3, Andy (Group A) arrives last at 18:30.
  // Group A's list was Dixie v Andy, Lawlor v Andy, Dixie v Lawlor – Dixie and Lawlor (here from 17:00)
  // used to wait until 19:57 for the one game they could play.
  function night2(): TournamentData {
    const G = [['Dixie', 'Andy', 'Lawlor'], ['Bradley', 'Gary', 'Doyle'], ['Aaron', 'Jared', 'Oisin'], ['Ronan', 'Donal', 'Rian']];
    const arrive: Record<string, string> = { Aaron: '16:00', Donal: '16:00', Ronan: '16:00', Andy: '18:30', Doyle: '18:00', Rian: '17:30', Bradley: '17:00', Dixie: '17:00', Gary: '17:00', Jared: '17:00', Lawlor: '17:00', Oisin: '17:00' };
    const groups: Group[] = G.map((_, i) => ({ id: 'g' + i, tournament_id: 't', name: 'Group ' + 'ABCD'[i], position: i }));
    const entrants = G.flatMap((g, gi) => g.map((p, pi) => ({ tournament_id: 't', player_id: p, seed: gi * 3 + pi, group_id: 'g' + gi, group_pos: pi })));
    const config = { ...defaultConfig(), numGroups: 4, playersPerGroup: 3, qualifiersPerGroup: 1, boards: ['1'], schedule: { date: '2026-12-05', start: '16:45', legMins: 4, players: Object.fromEntries(Object.entries(arrive).map(([p, a]) => [p, { arrive: a }])) } };
    const d: TournamentData = { tournament: { id: 't', name: 'T', code: 'X', status: 'groups', config, winner_id: null, created_at: '' }, players: Object.keys(arrive).map((id) => ({ id, name: id })), groups, entrants, matches: buildGroupFixtures('t', groups, entrants, 3), legs: [], visits: [] };
    const seq = ['Ronan v Donal', 'Aaron v Jared', 'Bradley v Gary', 'Jared v Oisin', 'Rian v Ronan', 'Gary v Doyle', 'Dixie v Andy', 'Bradley v Doyle', 'Lawlor v Andy', 'Rian v Donal', 'Oisin v Aaron', 'Dixie v Lawlor'];
    for (const m of d.matches) m.order_no = seq.findIndex((x) => x.split(' v ').sort().join() === [m.player1_id, m.player2_id].sort().join()) + 1;
    return d;
  }
  it('the group’s playable game takes its turn instead of waiting for its place in the list', () => {
    const d = night2();
    const p = planNight(d, new Date(2026, 11, 2, 19, 17).getTime());
    const dl = p.items.find((i) => [i.p1, i.p2].sort().join() === 'Dixie,Lawlor')!;
    expect(dl.start).toBeLessThan(new Date(2026, 11, 5, 18, 30).getTime()); // before Andy even arrives
    const groupGames = p.items.filter((i) => i.stage === 'group');
    expect(groupGames[groupGames.length - 1].id).not.toBe(dl.id);
  });
  it('the board caller does the same', () => {
    const d = night2();
    // everyone's here except Andy; Group A's turn comes first
    for (const m of d.matches) m.order_no = m.player1_id === 'Andy' || m.player2_id === 'Andy' ? 1 : m.order_no + 10;
    const call = callMatches(d.matches, ['1'], undefined, { away: new Set(['Andy']) })[0];
    const m = d.matches.find((x) => x.id === call.id)!;
    expect([m.player1_id, m.player2_id].sort().join()).toBe('Dixie,Lawlor');
  });
});

describe('gone home', () => {
  it('their matches leave the plan with a warning, and the caller never calls them', () => {
    const d = night({ schedule: { start: '19:00', legMins: 4, players: { A: { gone: true, leave: '19:00' } } } }, true);
    const p = planNight(d, NOW);
    expect(p.items.some((i) => i.p1 === 'A' || i.p2 === 'A')).toBe(false);
    expect(p.warnings.some((w) => /A has gone home with 3 matches left/.test(w.text))).toBe(true);
    const calls = callMatches(d.matches, ['1', '2'], undefined, { away: new Set(['A']) });
    expect(calls.every((c) => { const m = d.matches.find((x) => x.id === c.id)!; return m.player1_id !== 'A' && m.player2_id !== 'A'; })).toBe(true);
  });
});

describe('board caller with arrivals and leavers', () => {
  it("doesn't call someone who isn't here yet, and calls an early leaver's match first", () => {
    const d = night({}, true);
    const away = new Set(['A']);
    const leave = new Map([['G', NOW + 60 * 60_000]]);
    const calls = callMatches(d.matches, ['1', '2'], undefined, { away, leave });
    const called = calls.map((c) => d.matches.find((m) => m.id === c.id)!);
    expect(called.some((m) => m.player1_id === 'A' || m.player2_id === 'A')).toBe(false);
    expect(called[0].player1_id === 'G' || called[0].player2_id === 'G').toBe(true);
  });
});
