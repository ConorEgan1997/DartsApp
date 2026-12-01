import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { backend, type Career } from '../lib/backend';
import { computeStats, fmt, headToHead } from '../lib/stats';
import { useRatings } from '../lib/useRatings';
import { finalMatch, roundLabel } from '../lib/tournament';
import type { Match, Player } from '../lib/types';
import { TopBar } from '../components/TopBar';
import { Card, Empty, Input, Pill, SectionTitle, Spinner } from '../components/ui';

export default function Players() {
  const [list, setList] = useState<Player[] | null>(null);
  const [q, setQ] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => { backend.init().then(() => backend.listPlayers()).then(setList).catch((e) => setErr(e.message)); }, []);
  return (
    <div className="board-bg min-h-screen">
      <TopBar title="Players" back="/" />
      <div className="mx-auto max-w-xl px-4 pb-16">
        <Input placeholder="Search players" value={q} onChange={(e) => setQ(e.target.value)} />
        {err && <p className="mt-3 text-flight-400">{err}</p>}
        {!list ? <Spinner /> : (
          <div className="mt-3 grid grid-cols-2 gap-2">
            {list.filter((p) => p.name.toLowerCase().includes(q.toLowerCase())).map((p) => (
              <Link key={p.id} to={`/players/${p.id}`} className="rounded-xl border border-white/5 bg-board-900 px-4 py-3 font-semibold hover:border-oche-500/40">{p.name}</Link>
            ))}
            {list.length === 0 && <div className="col-span-2"><Empty>No players yet. They appear once added to a tournament.</Empty></div>}
          </div>
        )}
      </div>
    </div>
  );
}

function resultIn(t: Career['tournaments'][number], ms: Match[], pid: string): { label: string; tone: 'green' | 'amber' | 'default' } | null {
  const tm = ms.filter((m) => m.tournament_id === t.id);
  if (t.winner_id === pid) return { label: 'Champion', tone: 'green' };
  const f = finalMatch(tm.length ? tm : [], 'ko');
  const plate = finalMatch(tm, 'plate');
  if (plate && plate.status === 'complete' && plate.winner_id === pid) return { label: 'Plate winner', tone: 'amber' };
  const ko = tm.filter((m) => m.stage === 'ko' && (m.player1_id === pid || m.player2_id === pid) && m.round !== '3P' && m.player1_id && m.player2_id);
  if (!ko.length) return t.status === 'setup' ? null : { label: t.status === 'complete' ? 'Group stage' : 'In progress', tone: 'default' };
  const deepest = ko.sort((a, b) => b.round_index - a.round_index)[0];
  if (deepest.status !== 'complete') return { label: `In ${roundLabel(deepest.round)}`, tone: 'default' };
  if (deepest.winner_id === pid) return { label: 'In progress', tone: 'default' };
  if (f && deepest.id === f.id) return { label: 'Runner-up', tone: 'amber' };
  const third = tm.find((m) => m.round === '3P' && m.status === 'complete' && m.winner_id === pid);
  if (third) return { label: 'Third place', tone: 'amber' };
  return { label: deepest.round === 'SF' ? 'Semi-finalist' : deepest.round === 'QF' ? 'Quarter-finalist' : `Lost ${roundLabel(deepest.round)}`, tone: 'default' };
}

export function PlayerProfile() {
  const { pid = '' } = useParams();
  const [career, setCareer] = useState<Career | null>(null);
  const [name, setName] = useState('');
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [err, setErr] = useState('');
  useEffect(() => {
    backend.init().then(async () => {
      const [c, ps] = await Promise.all([backend.career(pid), backend.listPlayers()]);
      setCareer(c); setName(ps.find((p) => p.id === pid)?.name ?? 'Player');
      setNames(new Map(ps.map((p) => [p.id, p.name])));
    }).catch((e) => setErr(e.message));
  }, [pid]);

  const { overall, perT, h2h } = useMemo(() => {
    if (!career) return { overall: null, perT: [] as any[], h2h: [] as ReturnType<typeof headToHead> };
    const tById = new Map(career.tournaments.map((t) => [t.id, t]));
    const inputs = career.matches.filter((m) => tById.has(m.tournament_id)).map((match) => ({ match, tournament: tById.get(match.tournament_id)! }));
    const overall = computeStats(inputs, career.legs, career.visits, [pid]).get(pid)!;
    const perT = [...career.tournaments].sort((a, b) => b.created_at.localeCompare(a.created_at)).map((t) => ({
      t, stats: computeStats(inputs.filter((i) => i.match.tournament_id === t.id), career.legs, career.visits, [pid]).get(pid)!, result: resultIn(t, career.matches, pid),
    }));
    return { overall, perT, h2h: headToHead(pid, inputs, career.legs, career.visits) };
  }, [career, pid]);

  const titles = perT.filter((x) => x.result?.label === 'Champion').length;
  const { ratings } = useRatings(undefined, true);
  const myRating = ratings?.get(pid);
  const rank = ratings ? [...ratings.values()].filter((r) => r.played > 0).sort((a, b) => b.rating - a.rating).findIndex((r) => r.playerId === pid) + 1 : 0;
  return (
    <div className="board-bg min-h-screen">
      <TopBar title={name || 'Player'} back="/players" sub={overall ? `${perT.length} tournament${perT.length === 1 ? '' : 's'}${titles ? ` · ${titles} title${titles > 1 ? 's' : ''} 🏆` : ''}` : undefined} />
      <div className="mx-auto max-w-3xl px-4 pb-16">
        {err && <p className="text-flight-400">{err}</p>}
        {!overall ? <Spinner /> : (
          <>
            {myRating && myRating.played > 0 && (
              <Card className="mb-2 flex items-center gap-4 p-4">
                <div><div className="text-[11px] uppercase tracking-wide text-white/45">Rating</div><div className="font-display text-4xl font-extrabold text-oche-400">{Math.round(myRating.rating)}</div></div>
                <div className="text-sm text-white/60">{rank ? <>Ranked <b className="text-white">#{rank}</b></> : null} · peak {Math.round(myRating.peak)}</div>
                <Sparkline values={[1500, ...myRating.history.map((h) => h.rating)]} className="ml-auto h-10 w-28" />
              </Card>
            )}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {([
                ['Average', fmt(overall.avg)], ['Matches', `${overall.matchesWon}W ${overall.matchesLost}L`], ['Win %', `${fmt(overall.matchWinPct, 0)}%`], ['Highest checkout', overall.highestCheckout || '–'],
                ['180s', overall.n180], ['Best leg', overall.bestLeg ? `${overall.bestLeg} darts` : '–'], ['Checkout %', overall.checkoutAttempts ? `${fmt(overall.checkoutPct, 1)}%` : '–'], ['First 9 avg', fmt(overall.first9)],
                ['140+', overall.n140], ['100+', overall.n100], ['Legs won', `${overall.legsWon}/${overall.legsPlayed}`], ['Best match avg', fmt(overall.highestMatchAvg)],
                ['Highest visit', overall.highestVisit], ['Most 180s in a row', overall.maxConsec180], ['Points scored', overall.points], ['Darts thrown', overall.darts],
              ] as [string, string | number][]).map(([k, v]) => (
                <Card key={k} className="p-3"><div className="text-[11px] uppercase tracking-wide text-white/45">{k}</div><div className="font-display text-2xl font-bold">{v}</div></Card>
              ))}
            </div>
            <SectionTitle>Head-to-head</SectionTitle>
            {h2h.length === 0 ? <Empty>No finished matches yet.</Empty> : (
              <Card className="divide-y divide-white/5">
                {h2h.map((h) => {
                  const ahead = h.won > h.lost, behind = h.won < h.lost;
                  return (
                    <Link key={h.opponentId} to={`/players/${h.opponentId}`} className="flex items-center gap-3 px-4 py-3 hover:bg-white/[0.03]">
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-semibold">v {names.get(h.opponentId) ?? 'Player'}</div>
                        <div className="text-xs text-white/45">
                          {h.played} {h.played === 1 ? 'match' : 'matches'} · legs {h.legsFor}–{h.legsAgainst} · avg {fmt(h.avg)} v {fmt(h.oppAvg)}
                          {h.lastWon !== null && <> · last: <span className={h.lastWon ? 'text-oche-400' : 'text-flight-400'}>{h.lastWon ? 'won' : 'lost'}</span></>}
                        </div>
                      </div>
                      <div className={ahead ? 'font-display text-2xl font-bold text-oche-400' : behind ? 'font-display text-2xl font-bold text-flight-400' : 'font-display text-2xl font-bold text-white/70'}>{h.won}–{h.lost}</div>
                    </Link>
                  );
                })}
              </Card>
            )}

            <SectionTitle>Tournament history</SectionTitle>
            {perT.length === 0 ? <Empty>No tournaments yet.</Empty> : (
              <div className="space-y-2">
                {perT.map(({ t, stats, result }) => (
                  <Card key={t.id} className="flex items-center gap-3 p-3">
                    <div className="flex-1">
                      <div className="font-semibold">{t.name}</div>
                      <div className="text-xs text-white/45">{new Date(t.created_at).toLocaleDateString()} · {stats.matchesWon}W {stats.matchesLost}L · avg {fmt(stats.avg)} · HC {stats.highestCheckout || '–'} · 180s {stats.n180}</div>
                    </div>
                    {result && <Pill tone={result.tone}>{result.label}</Pill>}
                  </Card>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function Sparkline({ values, className }: { values: number[]; className?: string }) {
  if (values.length < 2) return null;
  const min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 100},${30 - ((v - min) / span) * 28 - 1}`).join(' ');
  return <svg viewBox="0 0 100 30" preserveAspectRatio="none" className={className} aria-label="Rating over time"><polyline points={pts} fill="none" stroke="#22c55e" strokeWidth="2" vectorEffect="non-scaling-stroke" /></svg>;
}
