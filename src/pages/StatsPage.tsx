import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { TournamentStore } from '../lib/store';
import { fmt, statsToCsv, type PlayerStats } from '../lib/stats';
import { BOARDS, LeaderCard, useTournamentStats } from '../components/Leaderboard';
import { Button, Card, SectionTitle, cx } from '../components/ui';
import { SummaryCardButton } from '../components/SummaryCard';

export function downloadFile(name: string, text: string, type = 'text/csv') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const COLS: [string, (p: PlayerStats) => number, (p: PlayerStats) => string][] = [
  ['Avg', (p) => p.avg, (p) => fmt(p.avg)],
  ['F9', (p) => p.first9, (p) => fmt(p.first9)],
  ['P', (p) => p.matchesPlayed, (p) => String(p.matchesPlayed)],
  ['W', (p) => p.matchesWon, (p) => String(p.matchesWon)],
  ['Legs', (p) => p.legsWon, (p) => `${p.legsWon}/${p.legsPlayed}`],
  ['HC', (p) => p.highestCheckout, (p) => String(p.highestCheckout || '–')],
  ['CO%', (p) => p.checkoutPct, (p) => (p.checkoutAttempts ? fmt(p.checkoutPct, 1) : '–')],
  ['180', (p) => p.n180, (p) => String(p.n180)],
  ['140+', (p) => p.n140, (p) => String(p.n140)],
  ['100+', (p) => p.n100, (p) => String(p.n100)],
  ['80+', (p) => p.n80, (p) => String(p.n80)],
  ['Best leg', (p) => -(p.bestLeg ?? 999), (p) => (p.bestLeg ? String(p.bestLeg) : '–')],
  ['High', (p) => p.highestVisit, (p) => String(p.highestVisit)],
  ['Darts', (p) => p.darts, (p) => String(p.darts)],
];

export default function StatsPage({ s }: { s: TournamentStore }) {
  const stats = useTournamentStats(s);
  const [sort, setSort] = useState(0);
  const rows = [...stats].sort((a, b) => COLS[sort][1](b) - COLS[sort][1](a));
  return (
    <div>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {BOARDS.map((b) => <LeaderCard key={b.title} board={b} stats={stats} name={s.name} />)}
      </div>
      <SummaryCardButton s={s} className="mt-3 w-full" />
      <SectionTitle right={<Button className="px-3 py-1.5 text-xs" onClick={() => downloadFile(`${s.t.name}-stats.csv`, statsToCsv(rows, s.name))}>Export CSV</Button>}>All players</SectionTitle>
      <Card className="overflow-x-auto">
        <table className="w-full text-sm tabular">
          <thead className="text-[11px] uppercase text-white/45">
            <tr>
              <th className="sticky left-0 bg-board-900 px-3 py-2 text-left">Player</th>
              {COLS.map(([h], i) => (
                <th key={h} className={cx('cursor-pointer whitespace-nowrap px-2 py-2', sort === i && 'text-oche-400')} onClick={() => setSort(i)}>{h}{sort === i ? ' ▾' : ''}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.playerId} className="border-t border-white/5">
                <td className="sticky left-0 bg-board-900 px-3 py-2 font-medium"><Link to={`/players/${p.playerId}`} className="hover:text-oche-400">{s.name(p.playerId)}</Link></td>
                {COLS.map(([h, , show], i) => <td key={h} className={cx('px-2 text-center', sort === i && 'font-semibold text-white')}>{show(p)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      {s.cfg.handicaps && Object.keys(s.cfg.handicaps).length > 0 && <p className="mt-2 text-[11px] text-amber-200/70">Matches involving a handicapped player aren't included in these stats or in ratings (results still count in tables and brackets).</p>}
      <p className="mt-2 text-[11px] text-white/35">All figures are calculated from the darts entered. Avg = points ÷ darts × 3 (busts count as darts thrown). 140+ excludes 180s; 100+ excludes 140+. CO% = checkouts ÷ darts at a finishing double.</p>
    </div>
  );
}
