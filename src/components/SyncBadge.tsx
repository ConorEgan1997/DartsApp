import type { TournamentStore } from '../lib/store';
import { cx } from './ui';

/** Shows unsaved changes: amber when offline (scores are safe on this phone and will send later). */
export function SyncBadge({ s, className }: { s: TournamentStore; className?: string }) {
  const n = s.outbox.size;
  if (!n && !s.outbox.offline) return null;
  const offline = s.outbox.offline;
  return (
    <span role="status" aria-live="polite" title={offline ? 'No connection. Scores are saved on this phone and will send automatically.' : 'Saving'}
      className={cx('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-semibold',
        offline ? 'bg-amber-500/20 text-amber-300' : 'bg-white/10 text-white/60', className)}>
      <span className={cx('h-1.5 w-1.5 rounded-full', offline ? 'bg-amber-300' : 'animate-pulse bg-oche-400')} />
      {offline ? `Offline · ${n} waiting` : 'Saving…'}
    </span>
  );
}
