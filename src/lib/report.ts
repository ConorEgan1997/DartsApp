// End-of-night report: everything worth sharing about a tournament, as data and as WhatsApp text.
import { computeStats, fmt, nightSummary, type PlayerStats } from './stats';
import { groupTable, roundLabel } from './tournament';
import type { Match, TournamentData } from './types';

export interface NightReport {
  name: string; date: string; finished: boolean;
  champion: string | null; runnerUp: string | null; finalScore: string | null;
  numbers: { matches: number; legs: number; darts: number; n180: number; avg: number; tons: number };
  awards: { title: string; player: string; value: string }[];
  knockout: { round: string; results: string[] }[];
  plate: { round: string; results: string[] }[];
  groups: { name: string; rows: { player: string; p: number; w: number; l: number; diff: number; pts: number }[] }[];
  top: { player: string; s: PlayerStats }[];
}

export function buildReport(d: TournamentData): NightReport {
  const name = (id: string | null) => (id ? d.players.find((p) => p.id === id)?.name ?? '?' : 'TBC');
  const ns = nightSummary(d);
  const all = [...computeStats(d.matches.map((match) => ({ match, tournament: d.tournament })), d.legs, d.visits, d.entrants.map((e) => e.player_id)).values()];
  const pts = all.reduce((a, s) => a + s.points, 0), darts = all.reduce((a, s) => a + s.darts, 0);
  const res = (m: Match) => {
    const w = m.winner_id === m.player1_id ? [m.player1_id, m.p1_legs, m.player2_id, m.p2_legs] : [m.player2_id, m.p2_legs, m.player1_id, m.p1_legs];
    return m.result_type === 'walkover' ? `${name(w[0] as string)} w/o ${name(w[2] as string)}` : `${name(w[0] as string)} ${w[1]}–${w[3]} ${name(w[2] as string)}`;
  };
  const rounds = (stage: Match['stage']) => {
    const ms = d.matches.filter((m) => m.stage === stage && m.status === 'complete' && m.player1_id && m.player2_id);
    const order = [...new Set(ms.sort((a, b) => b.round_index - a.round_index || a.slot - b.slot).map((m) => m.round))];
    return order.map((r) => ({ round: r === '3P' ? 'Third place' : roundLabel(r), results: ms.filter((m) => m.round === r).map(res) }));
  };
  return {
    name: d.tournament.name, date: ns.date, finished: d.tournament.status === 'complete',
    champion: ns.champion ? name(ns.champion) : null, runnerUp: ns.runnerUp ? name(ns.runnerUp) : null, finalScore: ns.finalScore,
    numbers: { matches: ns.matches, legs: ns.legs, darts: ns.darts, n180: ns.n180, avg: darts ? (pts / darts) * 3 : 0, tons: all.reduce((a, s) => a + s.n100 + s.n140 + s.n180, 0) },
    awards: ns.awards.map((a) => ({ title: a.title, player: name(a.playerId), value: a.value })),
    knockout: rounds('ko'),
    plate: rounds('plate'),
    groups: [...d.groups].sort((a, b) => a.position - b.position).map((g) => ({
      name: g.name,
      rows: groupTable(g.id, d, d.tournament.config).map((r) => ({ player: name(r.playerId), p: r.played, w: r.won, l: r.lost, diff: r.legDiff, pts: r.points })),
    })),
    top: all.filter((s) => s.darts >= 9).sort((a, b) => b.avg - a.avg).slice(0, 10).map((s) => ({ player: name(s.playerId), s })),
  };
}

/** Plain text for WhatsApp / Messages. */
export function reportText(r: NightReport, link?: string) {
  const L: string[] = [];
  L.push(`🎯 *${r.name}*`, r.date, '');
  if (r.champion) L.push(`🏆 *Champion: ${r.champion}*`, `🥈 Runner-up: ${r.runnerUp}${r.finalScore ? ` (${r.finalScore} in the final)` : ''}`, '');
  else L.push('_Still in progress – results so far_', '');
  if (r.knockout.length) {
    L.push('*Knockout*');
    for (const k of r.knockout) L.push(`${k.round}: ${k.results.join(' · ')}`);
    L.push('');
  }
  if (r.awards.length) {
    L.push('*Awards*');
    for (const a of r.awards) L.push(`• ${a.title}: ${a.player} (${a.value})`);
    L.push('');
  }
  if (r.top.length) {
    L.push('*Top averages*');
    r.top.slice(0, 5).forEach((t, i) => L.push(`${i + 1}. ${t.player} – ${fmt(t.s.avg)}`));
    L.push('');
  }
  L.push(`📊 ${r.numbers.matches} matches · ${r.numbers.legs} legs · ${r.numbers.darts.toLocaleString()} darts · ${r.numbers.n180} × 180 · night average ${fmt(r.numbers.avg)}`);
  if (link) L.push('', `Full results: ${link}`);
  return L.join('\n');
}
