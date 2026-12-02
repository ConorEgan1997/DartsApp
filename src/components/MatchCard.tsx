import { Link } from 'react-router-dom';
import type { TournamentStore } from '../lib/store';
import { roundLabel } from '../lib/tournament';
import type { Match } from '../lib/types';
import { Pill, cx } from './ui';

export function MatchCard({ s, m, showRound, compact }: { s: TournamentStore; m: Match; showRound?: boolean; compact?: boolean }) {
  const ready = !!m.player1_id && !!m.player2_id;
  const st = m.status === 'live' && ready ? s.state(m) : null;
  const rem = st?.currentLeg?.remaining;
  const row = (pid: string | null, legs: number) => {
    const won = m.status === 'complete' && m.winner_id === pid && !!pid;
    const throwing = st?.currentThrower === pid;
    return (
      <div className={cx('flex items-center gap-2', m.status === 'complete' && !won && 'text-white/45')}>
        <span className={cx('h-1.5 w-1.5 rounded-full', throwing ? 'bg-oche-400' : 'bg-transparent')} />
        <span className={cx('flex-1 truncate', won && 'font-semibold text-white')}>{s.name(pid)}</span>
        {rem && pid && <span className="font-display text-sm text-white/50 tabular w-9 text-right">{rem[pid]}</span>}
        <span className={cx('w-6 text-right font-display text-xl tabular', won && 'text-oche-400')}>{m.status === 'pending' || m.result_type === 'void' ? '' : legs}</span>
      </div>
    );
  };
  const body = (
    <div className={cx('rounded-xl border bg-board-900 px-3', compact ? 'py-2' : 'py-2.5', m.status === 'live' ? 'border-oche-500/50' : 'border-white/5', ready && 'hover:border-oche-500/40')}>
      <div className="mb-1 flex items-center gap-2 text-[11px] text-white/40">
        <span>#{m.order_no}</span>
        {showRound && <span>{m.stage === 'plate' ? 'Plate · ' : ''}{m.stage === 'group' ? s.data!.groups.find((g) => g.id === m.group_id)?.name : roundLabel(m.round)}</span>}
        <span>Bo{m.best_of}</span>
        {m.board && <span>· Board {m.board}</span>}
        <span className="flex-1" />
        {m.status !== 'complete' && s.markerFresh(m) && <span className="truncate text-white/50">✎ {s.isMarker(m) ? 'You' : m.marker_name}</span>}
        {m.status === 'live' && <Pill tone="green">Live</Pill>}
        {m.status === 'complete' && <Pill tone={m.result_type === 'walkover' || m.result_type === 'void' ? 'amber' : 'default'}>{m.result_type === 'walkover' ? 'Walkover' : m.result_type === 'void' ? 'Void' : 'Final'}</Pill>}
      </div>
      {row(m.player1_id, m.p1_legs)}
      {row(m.player2_id, m.p2_legs)}
    </div>
  );
  return ready ? <Link to={`/t/${s.id}/match/${m.id}`} className="block">{body}</Link> : body;
}
