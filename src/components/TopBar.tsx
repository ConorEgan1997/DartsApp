import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

export function TopBar({ title, back, right, sub }: { title: ReactNode; back?: string; right?: ReactNode; sub?: ReactNode }) {
  return (
    <header className="sticky top-0 z-30 bg-board-950/90 backdrop-blur border-b border-white/5">
      <div className="mx-auto flex max-w-5xl items-center gap-3 px-4 py-3">
        {back && <Link to={back} className="-ml-2 rounded-lg px-2 py-1 text-xl text-white/70 hover:bg-white/5" aria-label="Back">‹</Link>}
        <div className="min-w-0 flex-1">
          <div className="truncate font-display text-xl font-bold leading-tight">{title}</div>
          {sub && <div className="truncate text-xs text-white/50">{sub}</div>}
        </div>
        {right}
      </div>
    </header>
  );
}
