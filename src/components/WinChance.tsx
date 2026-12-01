import { START_RATING, winChance } from '../lib/ratings';
import type { Rating } from '../lib/ratings';
import { cx } from './ui';

/** "Andy 64% · Dixie 36%" bar from current ratings. Hidden until both have played a rated match. */
export function WinChance({ ratings, p1, p2, name, className, big }: { ratings: Map<string, Rating> | null; p1: string; p2: string; name: (id: string) => string; className?: string; big?: boolean }) {
  if (!ratings) return null;
  const a = ratings.get(p1), b = ratings.get(p2);
  if (!a?.played && !b?.played) return null;
  const pa = winChance(a?.rating ?? START_RATING, b?.rating ?? START_RATING);
  const pct = Math.round(pa * 100);
  return (
    <div className={cx('w-full', className)} aria-label={`Win chance ${name(p1)} ${pct}%, ${name(p2)} ${100 - pct}%`}>
      <div className={cx('mb-1 flex justify-between font-semibold', big ? 'text-lg' : 'text-xs')}>
        <span className="text-oche-400">{name(p1)} {pct}%</span>
        <span className="text-white/40">win chance</span>
        <span className="text-sky-300">{100 - pct}% {name(p2)}</span>
      </div>
      <div className={cx('flex overflow-hidden rounded-full bg-board-700', big ? 'h-3' : 'h-1.5')}>
        <div className="bg-oche-500" style={{ width: `${pct}%` }} />
        <div className="flex-1 bg-sky-400/70" />
      </div>
    </div>
  );
}
