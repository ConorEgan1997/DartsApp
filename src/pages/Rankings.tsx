import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { computeRatings, OOM_POINTS, orderOfMerit, placeLabel } from '../lib/ratings';
import { useResults } from '../lib/useRatings';
import { TopBar } from '../components/TopBar';
import { Card, Empty, Segmented, Select, Spinner, cx } from '../components/ui';

export default function Rankings() {
  const [tab, setTab] = useState<'merit' | 'ratings'>('merit');
  const { results, error } = useResults(undefined, true);
  const ratings = useMemo(() => (results ? computeRatings(results.matches) : null), [results]);
  const years = useMemo(() => [...new Set((results?.tournaments ?? []).filter((t) => t.status === 'complete').map((t) => new Date(t.created_at).getFullYear()))].sort((a, b) => b - a), [results]);
  const [year, setYear] = useState<number | 0>(0);
  const name = (id: string) => results?.players.find((p) => p.id === id)?.name ?? '?';
  const merit = useMemo(() => (results ? orderOfMerit(results, year || undefined) : []), [results, year]);
  const rated = useMemo(() => [...(ratings?.values() ?? [])].filter((r) => r.played > 0).sort((a, b) => b.rating - a.rating), [ratings]);

  return (
    <div className="board-bg min-h-screen">
      <TopBar title="Rankings" back="/" sub="Across all your tournaments" />
      <div className="mx-auto max-w-2xl px-4 pb-16">
        <Segmented value={tab} onChange={setTab} options={[{ value: 'merit', label: 'Order of Merit' }, { value: 'ratings', label: 'Ratings' }]} />
        {error && <p className="mt-4 rounded-xl bg-flight-500/10 p-3 text-sm text-flight-400">{error}</p>}
        {!results && !error && <Spinner />}
        {results && tab === 'merit' && (
          <>
            <div className="mt-3 flex items-center justify-between gap-2">
              <p className="text-xs text-white/50">Points from every finished tournament{year ? ` in ${year}` : ''}.</p>
              <Select value={year} onChange={(e) => setYear(+e.target.value)}>
                <option value={0}>All time</option>
                {years.map((y) => <option key={y} value={y}>{y} season</option>)}
              </Select>
            </div>
            {merit.length === 0 ? <div className="mt-3"><Empty>Finish a tournament to start the Order of Merit.</Empty></div> : (
              <Card className="mt-3 divide-y divide-white/5">
                {merit.map((r, i) => (
                  <Link key={r.playerId} to={`/players/${r.playerId}`} className="flex items-center gap-3 px-4 py-3 hover:bg-white/[0.03]">
                    <span className={cx('w-6 font-display text-xl', i === 0 ? 'font-bold text-oche-400' : 'text-white/40')}>{i + 1}</span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-semibold">{name(r.playerId)} {r.titles > 0 && <span className="text-sm">{'🏆'.repeat(Math.min(r.titles, 5))}</span>}</div>
                      <div className="text-xs text-white/45">{r.events} event{r.events === 1 ? '' : 's'} · best: {placeLabel(r.best)}</div>
                    </div>
                    <div className="text-right"><div className="font-display text-2xl font-bold tabular">{r.points}</div><div className="text-[10px] uppercase text-white/40">pts</div></div>
                  </Link>
                ))}
              </Card>
            )}
            <details className="mt-3 text-sm text-white/60">
              <summary className="cursor-pointer text-white/50">How points work</summary>
              <ul className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1">{OOM_POINTS.map((p) => <li key={p.key} className="flex justify-between"><span>{p.label}</span><b className="text-white/80">{p.points}</b></li>)}</ul>
            </details>
          </>
        )}
        {results && tab === 'ratings' && (
          <>
            <p className="mt-3 text-xs text-white/50">Everyone starts at 1500. Beat a stronger player and you gain more; lose to a weaker one and you drop more. Used for the win chances shown before each match.</p>
            {rated.length === 0 ? <div className="mt-3"><Empty>Ratings appear once matches are finished.</Empty></div> : (
              <Card className="mt-3 divide-y divide-white/5">
                {rated.map((r, i) => {
                  const last = r.history.length > 1 ? r.rating - r.history[r.history.length - 2].rating : r.rating - 1500;
                  return (
                    <Link key={r.playerId} to={`/players/${r.playerId}`} className="flex items-center gap-3 px-4 py-3 hover:bg-white/[0.03]">
                      <span className={cx('w-6 font-display text-xl', i === 0 ? 'font-bold text-oche-400' : 'text-white/40')}>{i + 1}</span>
                      <div className="min-w-0 flex-1"><div className="truncate font-semibold">{name(r.playerId)}</div><div className="text-xs text-white/45">{r.played} matches · peak {Math.round(r.peak)}</div></div>
                      <span className={cx('text-xs font-semibold', last >= 0 ? 'text-oche-400' : 'text-flight-400')}>{last >= 0 ? '▲' : '▼'} {Math.abs(Math.round(last))}</span>
                      <div className="w-16 text-right font-display text-2xl font-bold tabular">{Math.round(r.rating)}</div>
                    </Link>
                  );
                })}
              </Card>
            )}
          </>
        )}
      </div>
    </div>
  );
}
