// Player ratings (Elo), win chances and the season Order of Merit.
import { finalMatch, roundName } from './tournament';
import { notPlayed, type Match, type Tournament } from './types';

export const START_RATING = 1500;
export type ResultMatch = Pick<Match, 'id' | 'tournament_id' | 'stage' | 'round' | 'round_index' | 'player1_id' | 'player2_id' | 'winner_id' | 'p1_legs' | 'p2_legs' | 'status' | 'completed_at' | 'best_of' | 'order_no' | 'result_type'> & { handicap?: boolean };
export type ResultTournament = Pick<Tournament, 'id' | 'name' | 'status' | 'winner_id' | 'created_at'>;
export interface Results { tournaments: ResultTournament[]; matches: ResultMatch[]; players: { id: string; name: string }[] }

/** Chance that a player rated `a` beats one rated `b`. */
export const winChance = (a: number, b: number) => 1 / (1 + 10 ** ((b - a) / 400));

export interface Rating { playerId: string; rating: number; played: number; history: { at: string; rating: number }[]; peak: number }

/**
 * Elo over every finished match in time order. New players move faster (K 40 for their first
 * 10 matches, then 24). Each match is one result; the leg score doesn't change the swing.
 * Handicap matches are left out.
 */
export function computeRatings(matches: ResultMatch[]): Map<string, Rating> {
  const out = new Map<string, Rating>();
  const get = (id: string) => { if (!out.has(id)) out.set(id, { playerId: id, rating: START_RATING, played: 0, history: [], peak: START_RATING }); return out.get(id)!; };
  const done = matches
    .filter((m) => m.status === 'complete' && m.player1_id && m.player2_id && m.winner_id && !m.handicap && !notPlayed(m)) // handicap matches, walkovers and voids don't move ratings
    .sort((a, b) => (a.completed_at ?? '').localeCompare(b.completed_at ?? '') || a.order_no - b.order_no);
  for (const m of done) {
    const a = get(m.player1_id!), b = get(m.player2_id!);
    const ea = winChance(a.rating, b.rating);
    const sa = m.winner_id === a.playerId ? 1 : 0;
    const ka = a.played < 10 ? 40 : 24, kb = b.played < 10 ? 40 : 24;
    a.rating += ka * (sa - ea);
    b.rating += kb * ((1 - sa) - (1 - ea));
    for (const p of [a, b]) { p.played++; p.peak = Math.max(p.peak, p.rating); p.history.push({ at: m.completed_at ?? '', rating: p.rating }); }
  }
  return out;
}

// ---------------------------------------------------------------- Order of Merit
export const OOM_POINTS: { key: string; label: string; points: number }[] = [
  { key: 'W', label: 'Champion', points: 100 },
  { key: 'RU', label: 'Runner-up', points: 65 },
  { key: '3', label: 'Third place', points: 45 },
  { key: 'SF', label: 'Semi-final', points: 40 },
  { key: 'QF', label: 'Quarter-final', points: 25 },
  { key: 'R16', label: 'Last 16', points: 15 },
  { key: 'R32', label: 'Last 32', points: 10 },
  { key: 'G', label: 'Group stage', points: 5 },
  { key: 'PW', label: 'Plate winner (bonus)', points: 10 },
];
const pts = (k: string) => OOM_POINTS.find((p) => p.key === k)?.points ?? OOM_POINTS.find((p) => p.key === 'R32')!.points;

/** Where each player finished in one completed tournament, and the points it earns. */
export function finishes(t: ResultTournament, matches: ResultMatch[]): Map<string, { place: string; points: number }> {
  const ms = matches.filter((m) => m.tournament_id === t.id);
  const out = new Map<string, { place: string; points: number }>();
  const players = new Set(ms.flatMap((m) => [m.player1_id, m.player2_id]).filter(Boolean) as string[]);
  for (const p of players) out.set(p, { place: 'G', points: pts('G') });
  const ko = ms.filter((m) => m.stage === 'ko' && m.round !== '3P' && m.status === 'complete' && m.player1_id && m.player2_id);
  for (const m of ko) {
    const loser = m.winner_id === m.player1_id ? m.player2_id! : m.player1_id!;
    out.set(loser, { place: m.round, points: pts(m.round) });
  }
  const f = finalMatch(ms as Match[]);
  if (f && f.status === 'complete' && f.winner_id) {
    out.set(f.winner_id, { place: 'W', points: pts('W') });
    const ru = f.winner_id === f.player1_id ? f.player2_id : f.player1_id;
    if (ru) out.set(ru, { place: 'RU', points: pts('RU') });
  }
  const third = ms.find((m) => m.round === '3P' && m.status === 'complete' && m.winner_id);
  if (third) out.set(third.winner_id!, { place: '3', points: pts('3') });
  const plate = finalMatch(ms as Match[], 'plate');
  if (plate && plate.status === 'complete' && plate.winner_id) {
    const cur = out.get(plate.winner_id)!;
    out.set(plate.winner_id, { place: cur.place, points: cur.points + pts('PW') });
  }
  return out;
}

export interface MeritRow { playerId: string; points: number; events: number; titles: number; best: string; results: { tournamentId: string; place: string; points: number }[] }

/** Season table across completed tournaments (optionally one year). */
export function orderOfMerit(results: Results, year?: number): MeritRow[] {
  const rows = new Map<string, MeritRow>();
  const order = OOM_POINTS.map((p) => p.key);
  const rank = (place: string) => { const i = order.indexOf(place); return i < 0 ? order.indexOf('R32') : i; };
  for (const t of results.tournaments) {
    if (t.status !== 'complete') continue;
    if (year && new Date(t.created_at).getFullYear() !== year) continue;
    for (const [pid, f] of finishes(t, results.matches)) {
      if (!rows.has(pid)) rows.set(pid, { playerId: pid, points: 0, events: 0, titles: 0, best: 'G', results: [] });
      const r = rows.get(pid)!;
      r.points += f.points; r.events++;
      if (f.place === 'W') r.titles++;
      if (rank(f.place) < rank(r.best)) r.best = f.place;
      r.results.push({ tournamentId: t.id, place: f.place, points: f.points });
    }
  }
  return [...rows.values()].sort((a, b) => b.points - a.points || b.titles - a.titles || rank(a.best) - rank(b.best));
}

export const placeLabel = (k: string) => OOM_POINTS.find((p) => p.key === k)?.label ?? (k.startsWith('R') ? `Last ${k.slice(1)}` : k);
export { roundName };
