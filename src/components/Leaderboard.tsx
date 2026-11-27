import { useMemo } from 'react';
import type { TournamentStore } from '../lib/store';
import { computeStats, fmt, type PlayerStats } from '../lib/stats';
import { Card } from './ui';

export function useTournamentStats(s: TournamentStore) {
  return useMemo(() => {
    const d = s.data!;
    return [...computeStats(d.matches.map((match) => ({ match, tournament: d.tournament })), d.legs, d.visits, d.entrants.map((e) => e.player_id)).values()];
  }, [s.version]);
}

export interface Board { title: string; value: (p: PlayerStats) => number; show: (p: PlayerStats) => string; filter?: (p: PlayerStats) => boolean; asc?: boolean }

export const BOARDS: Board[] = [
  { title: '3-dart average', value: (p) => p.avg, show: (p) => fmt(p.avg), filter: (p) => p.darts > 0 },
  { title: 'Highest checkout', value: (p) => p.highestCheckout, show: (p) => String(p.highestCheckout), filter: (p) => p.highestCheckout > 0 },
  { title: 'Most 180s', value: (p) => p.n180, show: (p) => String(p.n180), filter: (p) => p.n180 > 0 },
  { title: 'Most 140+', value: (p) => p.n140, show: (p) => String(p.n140), filter: (p) => p.n140 > 0 },
  { title: 'Best leg', value: (p) => p.bestLeg ?? 999, show: (p) => `${p.bestLeg} darts`, filter: (p) => p.bestLeg !== null, asc: true },
  { title: 'Checkout %', value: (p) => p.checkoutPct, show: (p) => `${fmt(p.checkoutPct, 1)}%`, filter: (p) => p.checkoutAttempts > 0 },
  { title: 'First 9 average', value: (p) => p.first9, show: (p) => fmt(p.first9), filter: (p) => p.f9Darts > 0 },
  { title: 'Highest visit', value: (p) => p.highestVisit, show: (p) => String(p.highestVisit), filter: (p) => p.highestVisit > 0 },
];

export function LeaderCard({ board, stats, name, limit = 5 }: { board: Board; stats: PlayerStats[]; name: (id: string) => string; limit?: number }) {
  const rows = stats.filter(board.filter ?? (() => true)).sort((a, b) => (board.asc ? board.value(a) - board.value(b) : board.value(b) - board.value(a))).slice(0, limit);
  return (
    <Card className="p-4">
      <h3 className="mb-2 text-xs uppercase tracking-wide text-white/50">{board.title}</h3>
      {rows.length === 0 ? <p className="text-sm text-white/30">No data yet</p> : (
        <ol className="space-y-1">
          {rows.map((p, i) => (
            <li key={p.playerId} className="flex items-center gap-2 text-sm">
              <span className={i === 0 ? 'w-5 font-bold text-oche-400' : 'w-5 text-white/40'}>{i + 1}</span>
              <span className="flex-1 truncate">{name(p.playerId)}</span>
              <span className={i === 0 ? 'font-display text-lg font-bold text-oche-400 tabular' : 'font-display text-lg tabular'}>{board.show(p)}</span>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}
