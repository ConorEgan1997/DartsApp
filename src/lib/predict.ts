// Match-length prediction that keeps learning.
//
// Every finished match leaves a small summary per player (match_stats): legs won/lost, the darts they
// needed in the legs they won, the darts opponents needed to beat them, scoring, checkouts, how long
// the match took and how long the board stood between matches. From those:
//   • player profiles: recent legs count more (form), and players with few legs lean on the field average
//   • who wins a leg: from the players' averages and checkout rates (scale learned from real results),
//     blended with their head-to-head once they've met over enough legs
//   • how many legs: exact, from the leg-win chance and the match length (a mismatch is shorter)
//   • how long a leg: the winner's darts-to-win against how long the loser usually lasts
//   • pace: seconds per visit and changeover time, learned (tonight counts most)
//   • a correction factor from predicted-vs-actual on recent matches, so the whole thing self-corrects
// Only real matches count: played (not walkover/void), 501 double out, no handicap.
import type { MatchState } from './scoring';
import type { Match, TournamentConfig } from './types';

export interface MatchSummary {
  match_id: string; tournament_id: string; player_id: string; opponent_id: string;
  completed_at: string; best_of: number; valid: boolean;
  legs_won: number; legs_lost: number;
  darts_won: number;      // own darts in legs they won
  darts_lost: number;     // own darts in legs they lost
  conceded_darts: number; // opponent's darts in the legs the opponent won (how long this player lasts)
  points: number; darts: number; co_hits: number; co_att: number; visits: number;
  duration_s: number | null; changeover_s: number | null;
}

export interface PredictSettings {
  formHalfLife?: number; // legs: a leg this many legs ago counts half (default 50)
  shrinkLegs?: number;   // pseudo-legs of field average blended in (default 10)
  minH2HLegs?: number;   // legs between two players before head-to-head counts (default 10)
  months?: number;       // only use the last N months (0 = everything)
}
const D = { formHalfLife: 50, shrinkLegs: 10, minH2HLegs: 10, months: 0 };

/** Real match for learning: played to a result, 501 double out, nobody on a handicap. */
export function isRealMatch(m: Match, cfg: TournamentConfig) {
  if (m.status !== 'complete' || !m.player1_id || !m.player2_id || !m.winner_id) return false;
  if (m.result_type && m.result_type !== 'played') return false;
  if (cfg.startScore !== 501 || cfg.outRule !== 'double' || cfg.inRule === 'double' || cfg.quick) return false;
  const h = cfg.handicaps ?? {};
  return h[m.player1_id] === undefined && h[m.player2_id] === undefined;
}

/** The two summary rows for a finished match (empty if it isn't finished). */
export function summarise(m: Match, st: MatchState, cfg: TournamentConfig, sameBoard: Match[] = [], opts: { untimed?: boolean } = {}): MatchSummary[] {
  if (!st.complete || !m.player1_id || !m.player2_id || m.status !== 'complete' || (m.result_type && m.result_type !== 'played')) return [];
  const dur = m.started_at && m.completed_at ? (Date.parse(m.completed_at) - Date.parse(m.started_at)) / 1000 : null;
  // tapped-through test matches teach nothing: a real leg takes well over a minute to throw and mark
  const legsPlayed = st.legs.filter((l) => l.winner).length;
  const valid = isRealMatch(m, cfg) && dur !== null && dur >= 60 * legsPlayed;
  // the board was free from the previous match finishing until this one started
  const prev = m.board && m.started_at ? sameBoard.filter((x) => x.id !== m.id && x.board === m.board && x.completed_at && x.completed_at <= m.started_at!)
    .sort((a, b) => b.completed_at!.localeCompare(a.completed_at!))[0] : undefined;
  const change = prev ? (Date.parse(m.started_at!) - Date.parse(prev.completed_at!)) / 1000 : null;
  const row = (pid: string, opp: string): MatchSummary => {
    const r: MatchSummary = {
      match_id: m.id, tournament_id: m.tournament_id, player_id: pid, opponent_id: opp, completed_at: m.completed_at ?? new Date().toISOString(),
      best_of: m.best_of, valid, legs_won: 0, legs_lost: 0, darts_won: 0, darts_lost: 0, conceded_darts: 0,
      points: 0, darts: 0, co_hits: 0, co_att: 0, visits: 0,
      // a game that was reopened (winning visit undone) and finished again: its clock includes the time it
      // sat open, so its length and changeover aren't used – its darts still count
      duration_s: !opts.untimed && dur !== null && dur > 30 && dur < 3 * 3600 ? Math.round(dur) : null,
      changeover_s: !opts.untimed && change !== null && change >= 0 && change < 45 * 60 ? Math.round(change) : null,
    };
    for (const leg of st.legs) {
      if (!leg.winner) continue;
      const mine = leg.visits.filter((v) => v.visit.player_id === pid);
      const theirs = leg.visits.filter((v) => v.visit.player_id === opp);
      const myDarts = mine.reduce((a, v) => a + v.darts, 0);
      if (leg.winner === pid) { r.legs_won++; r.darts_won += myDarts; }
      else { r.legs_lost++; r.darts_lost += myDarts; r.conceded_darts += theirs.reduce((a, v) => a + v.darts, 0); }
      for (const v of mine) { r.points += v.scored; r.darts += v.darts; r.co_att += v.dblAttempts; if (v.checkout) r.co_hits++; r.visits++; }
    }
    return r;
  };
  return [row(m.player1_id, m.player2_id), row(m.player2_id, m.player1_id)];
}

// ------------------------------------------------------------------ the model
export interface Profile {
  playerId: string; legs: number; // weighted legs behind the numbers
  avg: number; winDarts: number; conceded: number; coPct: number; pace: number | null;
}
interface Acc { w: number; legs: number; won: number; dWon: number; lost: number; conc: number; pts: number; darts: number; coH: number; coA: number; paceS: number; paceW: number }
const acc = (): Acc => ({ w: 0, legs: 0, won: 0, dWon: 0, lost: 0, conc: 0, pts: 0, darts: 0, coH: 0, coA: 0, paceS: 0, paceW: 0 });

export interface Model {
  field: { avg: number; winDarts: number; conceded: number; coPct: number; pace: number; changeover: number };
  profiles: Map<string, Profile>;
  scale: number;          // leg-win logistic scale (points of average)
  factor: number;         // learned correction (actual ÷ predicted)
  learnedFrom: { matches: number; legs: number; players: number; tonight: number };
  settings: Required<PredictSettings>;
  h2h: Map<string, { won: number; lost: number }>;
  /** games whose clock isn't trusted (reopened after finishing) – left out of accuracy */
  untimed?: Set<string>;
}

const key = (a: string, b: string) => `${a}|${b}`;

/**
 * Build the model from match summaries (any tournaments). `tonight`: this tournament's id – its pace
 * and changeovers count three times as much. `fallbackLegMins` is used until there's any pace data.
 */
export function buildModel(rows: MatchSummary[], opts: PredictSettings & { tonight?: string; fallbackLegMins?: number; now?: number } = {}): Model {
  const s = { ...D, ...Object.fromEntries(Object.entries(opts).filter(([k, v]) => k in D && v !== undefined)) } as Required<PredictSettings>;
  const now = opts.now ?? Date.now();
  const cutoff = s.months > 0 ? now - s.months * 30.4 * 86400_000 : -Infinity;
  const real = rows.filter((r) => r.valid && Date.parse(r.completed_at) >= cutoff);

  // pace per match (both rows of a match give the visits)
  const byMatch = new Map<string, MatchSummary[]>();
  for (const r of rows) { const a = byMatch.get(r.match_id); if (a) a.push(r); else byMatch.set(r.match_id, [r]); }
  const paces: { v: number; w: number; t: string; players: string[] }[] = [];
  const changes: { v: number; w: number }[] = [];
  for (const [, rs] of byMatch) {
    const r = rs[0];
    const w = r.tournament_id === opts.tonight ? 3 : 1;
    const visits = rs.reduce((a, x) => a + x.visits, 0);
    if (r.duration_s && visits >= 4) { const v = r.duration_s / visits; if (v > 4 && v < 120) paces.push({ v, w, t: r.completed_at, players: rs.map((x) => x.player_id) }); }
    if (r.changeover_s !== null && r.changeover_s !== undefined) changes.push({ v: r.changeover_s, w });
  }
  const wMedian = (xs: { v: number; w: number }[]) => {
    if (!xs.length) return null;
    const a = [...xs].sort((p, q) => p.v - q.v); const tot = a.reduce((t, x) => t + x.w, 0);
    let c = 0; for (const x of a) { c += x.w; if (c >= tot / 2) return x.v; } return a[a.length - 1].v;
  };

  // per-player accumulation, newest first, each match weighted by how many legs ago it was
  const byPlayer = new Map<string, MatchSummary[]>();
  for (const r of real) { const a = byPlayer.get(r.player_id); if (a) a.push(r); else byPlayer.set(r.player_id, [r]); }
  const accs = new Map<string, Acc>();
  const h2h = new Map<string, { won: number; lost: number }>();
  const paceOf = new Map<string, { s: number; w: number }>();
  const medPace = wMedian(paces);
  // one odd game (left open, a long break) can't swing a player's pace: each game counts between ½× and 2× the typical pace
  const clip = (v: number) => (medPace ? Math.min(2 * medPace, Math.max(0.5 * medPace, v)) : v);
  for (const p of paces) for (const pid of p.players) { const x = paceOf.get(pid) ?? { s: 0, w: 0 }; x.s += clip(p.v) * p.w; x.w += p.w; paceOf.set(pid, x); }
  for (const [pid, list] of byPlayer) {
    list.sort((a, b) => b.completed_at.localeCompare(a.completed_at));
    const a = acc(); let legsAgo = 0;
    for (const r of list) {
      const w = Math.pow(0.5, legsAgo / s.formHalfLife);
      const legs = r.legs_won + r.legs_lost;
      a.w += w * legs; a.legs += legs;
      a.won += w * r.legs_won; a.dWon += w * r.darts_won; a.lost += w * r.legs_lost; a.conc += w * r.conceded_darts;
      a.pts += w * r.points; a.darts += w * r.darts; a.coH += w * r.co_hits; a.coA += w * r.co_att;
      legsAgo += legs;
      const k = key(pid, r.opponent_id); const h = h2h.get(k) ?? { won: 0, lost: 0 }; h.won += w * r.legs_won; h.lost += w * r.legs_lost; h2h.set(k, h);
    }
    accs.set(pid, a);
  }
  // field averages (unweighted by form: the typical player here)
  const tot = real.reduce((t, r) => ({ pts: t.pts + r.points, darts: t.darts + r.darts, won: t.won + r.legs_won, dWon: t.dWon + r.darts_won, lost: t.lost + r.legs_lost, conc: t.conc + r.conceded_darts, coH: t.coH + r.co_hits, coA: t.coA + r.co_att }),
    { pts: 0, darts: 0, won: 0, dWon: 0, lost: 0, conc: 0, coH: 0, coA: 0 });
  const fallbackPace = ((opts.fallbackLegMins ?? 4) * 60) / ((2 * (tot.won ? tot.dWon / tot.won : 24) - 1.5) / 3);
  const field = {
    avg: tot.darts ? (tot.pts / tot.darts) * 3 : 50,
    winDarts: tot.won ? tot.dWon / tot.won : 24,
    conceded: tot.lost ? tot.conc / tot.lost : 24,
    coPct: tot.coA ? tot.coH / tot.coA : 0.25,
    pace: wMedian(paces) ?? fallbackPace,
    changeover: wMedian(changes) ?? 150,
  };
  const K = s.shrinkLegs;
  const blend = (own: number, n: number, f: number) => (n > 0 ? (n * own + K * f) / (n + K) : f);
  const profiles = new Map<string, Profile>();
  for (const [pid, a] of accs) {
    const pp = paceOf.get(pid);
    profiles.set(pid, {
      playerId: pid, legs: a.w,
      avg: blend(a.darts ? (a.pts / a.darts) * 3 : field.avg, a.w, field.avg),
      winDarts: blend(a.won ? a.dWon / a.won : field.winDarts, a.won, field.winDarts),
      conceded: blend(a.lost ? a.conc / a.lost : field.conceded, a.lost, field.conceded),
      coPct: blend(a.coA ? a.coH / a.coA : field.coPct, a.coA / 3, field.coPct),
      pace: pp ? (pp.s + 5 * field.pace) / (pp.w + 5) : null,
    });
  }
  const model: Model = { field, profiles, scale: 12, factor: 1, h2h, settings: s, learnedFrom: { matches: byMatch.size, legs: real.reduce((t, r) => t + r.legs_won, 0), players: profiles.size, tonight: [...byMatch.values()].filter((r) => r[0].tournament_id === opts.tonight).length } };

  // learn the leg-win scale from real results (needs a reasonable number of legs)
  const pairs = [...byMatch.values()].filter((rs) => rs.length === 2 && rs[0].valid);
  if (pairs.reduce((t, rs) => t + rs[0].legs_won + rs[0].legs_lost, 0) >= 40) {
    let best = { s: 12, ll: Infinity };
    for (let sc = 5; sc <= 40; sc += 1) {
      let ll = 0;
      for (const [a, b] of pairs) { const p = Math.min(0.995, Math.max(0.005, legChance({ ...model, scale: sc }, a.player_id, b.player_id, false))); ll -= a.legs_won * Math.log(p) + a.legs_lost * Math.log(1 - p); }
      if (ll < best.ll) best = { s: sc, ll };
    }
    model.scale = best.s;
  }
  // learn the overall correction: how long recent real matches actually took vs what we'd have said
  const ratios: { v: number; w: number }[] = [];
  for (const rs of [...byMatch.values()].sort((a, b) => b[0].completed_at.localeCompare(a[0].completed_at)).slice(0, 60)) {
    if (rs.length !== 2 || !rs[0].valid || !rs[0].duration_s) continue;
    const pred = matchSeconds({ ...model, factor: 1 }, rs[0].player_id, rs[1].player_id, rs[0].best_of).mean;
    if (pred > 0) ratios.push({ v: rs[0].duration_s / pred, w: rs[0].tournament_id === opts.tonight ? 3 : 1 });
  }
  if (ratios.length >= 3) model.factor = Math.min(1.6, Math.max(0.6, wMedian(ratios)!));
  return model;
}

const profileOf = (m: Model, pid: string | null): Profile =>
  (pid && m.profiles.get(pid)) || { playerId: pid ?? '', legs: 0, avg: m.field.avg, winDarts: m.field.winDarts, conceded: m.field.conceded, coPct: m.field.coPct, pace: null };

/** Chance that A wins a leg against B. */
export function legChance(m: Model, a: string | null, b: string | null, useH2H = true) {
  const A = profileOf(m, a), B = profileOf(m, b);
  const strength = (p: Profile) => p.avg + 20 * (p.coPct - m.field.coPct); // 10 points of checkout % ≈ 2 points of average
  let p = 1 / (1 + Math.exp(-(strength(A) - strength(B)) / m.scale));
  if (useH2H && a && b) {
    const h = m.h2h.get(key(a, b));
    const n = h ? h.won + h.lost : 0;
    if (h && n >= m.settings.minH2HLegs) p = (n * (h.won / n) + 20 * p) / (n + 20);
  }
  return p;
}

/** Distribution of the number of legs in a best-of-N where A wins each leg with chance p. */
export function legsDistribution(bestOf: number, p: number, wonA = 0, wonB = 0) {
  const n = Math.ceil(bestOf / 2), q = 1 - p;
  const out = new Map<number, number>();
  // remaining legs needed by each; probability that the match ends after exactly k more legs
  const ra = n - wonA, rb = n - wonB;
  if (ra <= 0 || rb <= 0) return out.set(0, 1);
  const C = (x: number, y: number) => { let r = 1; for (let i = 1; i <= y; i++) r = (r * (x - y + i)) / i; return r; };
  for (let k = Math.min(ra, rb); k <= ra + rb - 1; k++) {
    let pr = 0;
    if (k >= ra) pr += C(k - 1, ra - 1) * Math.pow(p, ra) * Math.pow(q, k - ra);
    if (k >= rb) pr += C(k - 1, rb - 1) * Math.pow(q, rb) * Math.pow(p, k - rb);
    if (pr > 0) out.set(k, pr);
  }
  return out;
}

/** Expected match time in seconds (mean and spread). `won`: legs already won by each (a live match). */
export function matchSeconds(m: Model, a: string | null, b: string | null, bestOf: number, won: [number, number] = [0, 0]) {
  const p = legChance(m, a, b);
  const dist = legsDistribution(bestOf, p, won[0], won[1]);
  let eLegs = 0, e2 = 0; for (const [k, pr] of dist) { eLegs += k * pr; e2 += k * k * pr; }
  const varLegs = Math.max(0, e2 - eLegs * eLegs);
  const A = profileOf(m, a), B = profileOf(m, b);
  // a leg A wins lasts about as long as A takes to win, set against how long B usually lasts
  const winA = (A.winDarts + B.conceded) / 2, winB = (B.winDarts + A.conceded) / 2;
  const visitsPerLeg = (p * (2 * winA - 1.5) + (1 - p) * (2 * winB - 1.5)) / 3;
  const pace = A.pace && B.pace ? (A.pace + B.pace) / 2 : A.pace ?? B.pace ?? m.field.pace;
  const legS = visitsPerLeg * pace * m.factor;
  const mean = eLegs * legS;
  const sd = Math.sqrt(varLegs * legS * legS + eLegs * Math.pow(0.3 * legS, 2));
  return { mean, sd, legs: eLegs, p, legSeconds: legS };
}
