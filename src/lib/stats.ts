// Player statistics, computed only from stored visits/darts.
import { replayMatch, threeDartAvg, type MatchState } from './scoring';
import type { LegRow, Match, Tournament, Visit } from './types';

export interface PlayerStats {
  playerId: string;
  points: number; darts: number; avg: number;
  f9Points: number; f9Darts: number; first9: number;
  highestCheckout: number; checkoutAttempts: number; checkouts: number; checkoutPct: number;
  highestVisit: number; n180: number; n140: number; n100: number; n80: number;
  maxConsec180: number;
  legsPlayed: number; legsWon: number; legWinPct: number;
  bestLeg: number | null; // fewest darts in a won leg
  matchesPlayed: number; matchesWon: number; matchesLost: number; matchWinPct: number;
  highestMatchAvg: number;
}

export const emptyStats = (playerId: string): PlayerStats => ({
  playerId, points: 0, darts: 0, avg: 0, f9Points: 0, f9Darts: 0, first9: 0,
  highestCheckout: 0, checkoutAttempts: 0, checkouts: 0, checkoutPct: 0,
  highestVisit: 0, n180: 0, n140: 0, n100: 0, n80: 0, maxConsec180: 0,
  legsPlayed: 0, legsWon: 0, legWinPct: 0, bestLeg: null,
  matchesPlayed: 0, matchesWon: 0, matchesLost: 0, matchWinPct: 0, highestMatchAvg: 0,
});

export interface MatchInput { match: Match; tournament: Pick<Tournament, 'config'> }

export function stateFor(match: Match, t: Pick<Tournament, 'config'>, legs: LegRow[], visits: Visit[]): MatchState {
  const c = t.config;
  return replayMatch(match, legs, visits, c.startScore, c.outRule, { alternateStart: c.alternateStart, decidingLegBullUp: c.decidingLegBullUp });
}

/** Per-match per-player numbers (used for match averages and the scoreboard). */
export function matchPlayerStats(state: MatchState, playerId: string) {
  let points = 0, darts = 0;
  for (const leg of state.legs) for (const v of leg.visits) if (v.visit.player_id === playerId) { points += v.scored; darts += v.darts; }
  return { points, darts, avg: threeDartAvg(points, darts) };
}

/**
 * Aggregate statistics across matches. Matches without both players (byes) are ignored.
 * Only completed matches count toward match W/L, but every visit thrown counts toward averages.
 */
export function computeStats(inputs: MatchInput[], legs: LegRow[], visits: Visit[], playerIds?: string[]): Map<string, PlayerStats> {
  const out = new Map<string, PlayerStats>();
  const get = (id: string) => { if (!out.has(id)) out.set(id, emptyStats(id)); return out.get(id)!; };
  playerIds?.forEach(get);
  const visitsByMatch = new Map<string, Visit[]>();
  for (const v of visits) { if (!visitsByMatch.has(v.match_id)) visitsByMatch.set(v.match_id, []); visitsByMatch.get(v.match_id)!.push(v); }
  const consec = new Map<string, number>();

  for (const { match, tournament } of inputs) {
    if (!match.player1_id || !match.player2_id) continue;
    const mv = visitsByMatch.get(match.id) ?? [];
    if (!mv.length && match.status !== 'complete') continue;
    const st = stateFor(match, tournament, legs, mv);
    for (const pid of [match.player1_id, match.player2_id]) {
      const s = get(pid);
      consec.set(pid, 0);
      for (const leg of st.legs) {
        const mine = leg.visits.filter((v) => v.visit.player_id === pid);
        if (leg.winner) s.legsPlayed++;
        if (leg.winner === pid) {
          s.legsWon++;
          const d = mine.reduce((a, v) => a + v.darts, 0);
          if (s.bestLeg === null || d < s.bestLeg) s.bestLeg = d;
        }
        for (const v of mine) {
          s.points += v.scored; s.darts += v.darts;
          if (v.visitNoInLeg <= 3) { s.f9Points += v.scored; s.f9Darts += v.darts; }
          s.checkoutAttempts += v.dblAttempts;
          if (v.checkout) { s.checkouts++; s.highestCheckout = Math.max(s.highestCheckout, v.scored); }
          s.highestVisit = Math.max(s.highestVisit, v.scored);
          if (v.scored === 180) s.n180++;
          else if (v.scored >= 140) s.n140++;
          else if (v.scored >= 100) s.n100++;
          else if (v.scored >= 80) s.n80++;
          const c = v.scored === 180 ? (consec.get(pid) ?? 0) + 1 : 0;
          consec.set(pid, c);
          s.maxConsec180 = Math.max(s.maxConsec180, c);
        }
      }
      if (match.status === 'complete' && match.winner_id) {
        s.matchesPlayed++;
        if (match.winner_id === pid) s.matchesWon++; else s.matchesLost++;
        const ms = matchPlayerStats(st, pid);
        s.highestMatchAvg = Math.max(s.highestMatchAvg, ms.avg);
      }
    }
  }
  for (const s of out.values()) {
    s.avg = threeDartAvg(s.points, s.darts);
    s.first9 = threeDartAvg(s.f9Points, s.f9Darts);
    s.checkoutPct = s.checkoutAttempts ? (s.checkouts / s.checkoutAttempts) * 100 : 0;
    s.legWinPct = s.legsPlayed ? (s.legsWon / s.legsPlayed) * 100 : 0;
    s.matchWinPct = s.matchesPlayed ? (s.matchesWon / s.matchesPlayed) * 100 : 0;
  }
  return out;
}

export const fmt = (n: number, dp = 2) => (Number.isFinite(n) ? n.toFixed(dp) : '–');

export function statsToCsv(rows: PlayerStats[], nameOf: (id: string) => string) {
  const cols: [string, (s: PlayerStats) => string | number][] = [
    ['Player', (s) => nameOf(s.playerId)], ['Matches', (s) => s.matchesPlayed], ['Won', (s) => s.matchesWon], ['Lost', (s) => s.matchesLost],
    ['Match win %', (s) => fmt(s.matchWinPct, 1)], ['Legs played', (s) => s.legsPlayed], ['Legs won', (s) => s.legsWon], ['Leg win %', (s) => fmt(s.legWinPct, 1)],
    ['3-dart avg', (s) => fmt(s.avg)], ['First 9 avg', (s) => fmt(s.first9)], ['Highest match avg', (s) => fmt(s.highestMatchAvg)],
    ['Highest checkout', (s) => s.highestCheckout], ['Checkout %', (s) => fmt(s.checkoutPct, 1)], ['Checkout attempts', (s) => s.checkoutAttempts], ['Checkouts', (s) => s.checkouts],
    ['Highest visit', (s) => s.highestVisit], ['180s', (s) => s.n180], ['140+', (s) => s.n140], ['100+', (s) => s.n100], ['80+', (s) => s.n80],
    ['Most consecutive 180s', (s) => s.maxConsec180], ['Best leg (darts)', (s) => s.bestLeg ?? ''], ['Total points', (s) => s.points], ['Total darts', (s) => s.darts],
  ];
  const esc = (v: string | number) => { const t = String(v); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  return [cols.map((c) => c[0]).join(','), ...rows.map((r) => cols.map((c) => esc(c[1](r))).join(','))].join('\n');
}

export interface HeadToHead {
  opponentId: string;
  played: number; won: number; lost: number;
  legsFor: number; legsAgainst: number;
  avg: number; oppAvg: number;          // both players' 3-dart averages in these meetings
  lastPlayed: string | null;
  lastWon: boolean | null;
}

/** Record against every opponent, from completed matches only. Most-played first. */
export function headToHead(playerId: string, inputs: MatchInput[], legs: LegRow[], visits: Visit[]): HeadToHead[] {
  const byOpp = new Map<string, MatchInput[]>();
  for (const i of inputs) {
    const m = i.match;
    if (m.status !== 'complete' || !m.player1_id || !m.player2_id || !m.winner_id) continue;
    if (m.player1_id !== playerId && m.player2_id !== playerId) continue;
    const opp = m.player1_id === playerId ? m.player2_id : m.player1_id;
    if (!byOpp.has(opp)) byOpp.set(opp, []);
    byOpp.get(opp)!.push(i);
  }
  const out: HeadToHead[] = [];
  for (const [opp, ms] of byOpp) {
    const ids = new Set(ms.map((i) => i.match.id));
    const st = computeStats(ms, legs, visits.filter((v) => ids.has(v.match_id)), [playerId, opp]);
    let legsFor = 0, legsAgainst = 0;
    for (const { match: m } of ms) {
      const mine = m.player1_id === playerId;
      legsFor += mine ? m.p1_legs : m.p2_legs;
      legsAgainst += mine ? m.p2_legs : m.p1_legs;
    }
    const last = [...ms].sort((a, b) => (b.match.completed_at ?? '').localeCompare(a.match.completed_at ?? '') || b.match.order_no - a.match.order_no)[0].match;
    const won = ms.filter((i) => i.match.winner_id === playerId).length;
    out.push({
      opponentId: opp, played: ms.length, won, lost: ms.length - won, legsFor, legsAgainst,
      avg: st.get(playerId)!.avg, oppAvg: st.get(opp)!.avg,
      lastPlayed: last.completed_at, lastWon: last.winner_id === playerId,
    });
  }
  return out.sort((a, b) => b.played - a.played || b.won - a.won);
}
