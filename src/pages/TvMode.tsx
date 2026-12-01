// Big-screen view for a pub TV or laptop: cycles through live scores, tables, bracket and leaders.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { useRole, useTournament, type TournamentStore } from '../lib/store';
import { checkoutRoute, dartLabel } from '../lib/scoring';
import { fmt, matchPlayerStats } from '../lib/stats';
import { groupTable, roundLabel } from '../lib/tournament';
import type { Match } from '../lib/types';
import { BOARDS, LeaderCard, useTournamentStats } from '../components/Leaderboard';
import { Bracket } from './KnockoutPage';
import { Logo } from '../components/Logo';
import { Spinner, cx } from '../components/ui';

type Slide = 'live' | 'groups' | 'bracket' | 'leaders' | 'next' | 'champion';
const SLIDE_SECONDS = 15;
const LABEL: Record<Slide, string> = { live: 'Live', groups: 'Groups', bracket: 'Knockout', leaders: 'Leaders', next: 'Up next', champion: 'Champion' };

export default function TvMode() {
  const { id = '' } = useParams();
  const s = useTournament(id);
  const { canScore } = useRole(id);
  if (!canScore) return <Navigate to="/" replace />;
  if (s.loading || !s.data) return <Spinner />;
  return <Tv s={s} />;
}

function Tv({ s }: { s: TournamentStore }) {
  const d = s.data!;
  const live = d.matches.filter((m) => m.status === 'live' && m.player1_id && m.player2_id);
  const upcoming = d.matches.filter((m) => m.status === 'pending' && m.player1_id && m.player2_id).sort((a, b) => a.order_no - b.order_no);
  const hasKo = d.matches.some((m) => m.stage === 'ko');

  // live scores get every other slot while matches are being played
  const slides = useMemo<Slide[]>(() => {
    const rest: Slide[] = [];
    if (d.tournament.status === 'complete') rest.push('champion');
    if (d.groups.length && d.tournament.status !== 'setup') rest.push('groups');
    if (hasKo) rest.push('bracket');
    rest.push('leaders');
    if (upcoming.length) rest.push('next');
    return live.length ? rest.flatMap((r) => ['live' as Slide, r]) : rest;
  }, [live.length > 0, hasKo, upcoming.length > 0, d.tournament.status, d.groups.length]);

  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  useEffect(() => {
    if (paused) return;
    const t = setTimeout(() => setI((x) => (x + 1) % slides.length), SLIDE_SECONDS * 1000);
    return () => clearTimeout(t);
  }, [i, paused, slides.length]);
  const slide = slides[i % slides.length] ?? 'leaders';

  const full = () => { const el = document.documentElement; (document.fullscreenElement ? document.exitFullscreen() : el.requestFullscreen?.())?.catch?.(() => {}); };
  const joinUrl = `${location.origin}${location.pathname}#/join/${d.tournament.code}`;

  return (
    <div className="board-bg flex h-[100dvh] flex-col overflow-hidden text-[1.6vh] sm:text-[1.9vh]">
      <header className="flex items-center gap-[2vw] px-[2.5vw] py-[1.6vh]">
        <Logo size={44} />
        <div className="min-w-0 flex-1">
          <div className="truncate font-display text-[4.4vh] font-extrabold leading-none">{d.tournament.name}</div>
          <div className="text-[1.8vh] uppercase tracking-[0.3em] text-oche-400">{LABEL[slide]}</div>
        </div>
        <div className="text-right">
          <div className="text-[1.5vh] uppercase tracking-widest text-white/50">Join with code</div>
          <div className="font-display text-[5vh] font-extrabold leading-none tracking-[0.2em] text-oche-400">{d.tournament.code}</div>
        </div>
        <div className="hidden w-[9vw] text-right font-display text-[4vh] tabular sm:block">{new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}</div>
      </header>

      <main className="relative flex-1 overflow-hidden px-[2.5vw] pb-[1vh]" onClick={() => setI((x) => (x + 1) % slides.length)}>
        <div key={slide + i} className="animate-pop h-full">
          {slide === 'live' && <LiveSlide s={s} live={live} />}
          {slide === 'groups' && <GroupsSlide s={s} />}
          {slide === 'bracket' && <FitToScreen><Bracket s={s} stage="ko" /></FitToScreen>}
          {slide === 'leaders' && <LeadersSlide s={s} />}
          {slide === 'next' && <NextSlide s={s} upcoming={upcoming.slice(0, 8)} />}
          {slide === 'champion' && <ChampionSlide s={s} />}
        </div>
      </main>

      <footer className="flex items-center gap-3 px-[2.5vw] pb-[1.4vh] text-[1.6vh] text-white/40">
        <div className="flex flex-1 gap-1.5">
          {slides.map((x, k) => <button key={k} onClick={() => setI(k)} aria-label={LABEL[x]} className={cx('h-1.5 flex-1 rounded-full', k === i % slides.length ? 'bg-oche-500' : 'bg-white/10')} />)}
        </div>
        <button onClick={() => setPaused(!paused)} className="rounded-lg bg-board-800 px-3 py-1 text-white/70">{paused ? '▶ Play' : '❚❚ Pause'}</button>
        <button onClick={full} className="rounded-lg bg-board-800 px-3 py-1 text-white/70">⛶ Full screen</button>
        <Link to={`/t/${s.id}`} className="rounded-lg bg-board-800 px-3 py-1 text-white/70">Exit</Link>
        <span className="hidden truncate lg:inline">{joinUrl}</span>
      </footer>
    </div>
  );
}

/** Scales its content up (or down) to fill the slide area, keeping proportions. */
function FitToScreen({ children }: { children: React.ReactNode }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const fit = () => {
      if (!outer.current || !inner.current) return;
      const w = inner.current.scrollWidth, h = inner.current.scrollHeight;
      if (!w || !h) return;
      setScale(Math.min(outer.current.clientWidth / w, outer.current.clientHeight / h, 3));
    };
    fit();
    const ro = new ResizeObserver(fit);
    if (outer.current) ro.observe(outer.current);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={outer} className="flex h-full w-full items-center justify-center overflow-hidden">
      <div ref={inner} className="w-max shrink-0 [&_.overflow-x-auto]:overflow-visible" style={{ transform: `scale(${scale})`, transformOrigin: 'center' }}>{children}</div>
    </div>
  );
}

function LiveSlide({ s, live }: { s: TournamentStore; live: Match[] }) {
  const cols = live.length === 1 ? 'grid-cols-1' : live.length <= 4 ? 'grid-cols-2' : 'grid-cols-3';
  return (
    <div className={cx('grid h-full gap-[1.5vw]', cols)}>
      {live.slice(0, 6).map((m) => <LiveCard key={m.id} s={s} m={m} big={live.length === 1} />)}
    </div>
  );
}

function LiveCard({ s, m, big }: { s: TournamentStore; m: Match; big: boolean }) {
  const st = s.state(m);
  const leg = st.currentLeg;
  const stage = m.stage === 'group' ? s.data!.groups.find((g) => g.id === m.group_id)?.name : (m.stage === 'plate' ? 'Plate ' : '') + roundLabel(m.round);
  return (
    <div className="flex min-h-0 flex-col rounded-[2vh] border border-white/10 bg-board-900 p-[2vh]">
      <div className="mb-[1vh] flex justify-between text-[1.8vh] uppercase tracking-widest text-white/45">
        <span>{stage}{m.board ? ` · Board ${m.board}` : ''}</span>
        <span>{leg ? `Leg ${leg.legNo}` : ''} · first to {st.legsToWin}</span>
      </div>
      <div className="grid flex-1 grid-cols-2 gap-[1.5vh]">
        {[m.player1_id!, m.player2_id!].map((pid) => {
          const active = st.currentThrower === pid;
          const rem = leg?.remaining[pid];
          const route = active && rem ? checkoutRoute(rem, s.cfg.outRule) : null;
          const mine = leg?.visits.filter((v) => v.visit.player_id === pid) ?? [];
          const last = mine[mine.length - 1];
          return (
            <div key={pid} className={cx('flex flex-col items-center justify-center rounded-[1.5vh] border-2 p-[1vh]', active ? 'border-oche-500 bg-oche-500/10' : 'border-transparent bg-board-800/60')}>
              <div className="flex items-center gap-2 truncate font-semibold" style={{ fontSize: big ? '4.5vh' : '2.8vh' }}>
                {active && <span className="h-[1.2vh] w-[1.2vh] animate-pulse rounded-full bg-oche-400" />}{s.name(pid)}
              </div>
              <div className={cx('font-display font-extrabold leading-none tabular', active ? 'text-white' : 'text-white/55')} style={{ fontSize: big ? '26vh' : '11vh' }}>{rem ?? '–'}</div>
              <div className="h-[3.5vh] font-semibold text-oche-400" style={{ fontSize: big ? '3.4vh' : '2.2vh' }}>{route?.map(dartLabel).join(' ') ?? ''}</div>
              <div className="mt-[0.5vh] grid w-full grid-cols-3 text-center text-white/45" style={{ fontSize: big ? '2vh' : '1.5vh' }}>
                <div><div className="font-display font-bold text-white" style={{ fontSize: big ? '6vh' : '3.6vh' }}>{st.legsWon[pid]}</div>legs</div>
                <div><div className="font-display text-white/90 tabular" style={{ fontSize: big ? '5vh' : '3vh' }}>{fmt(matchPlayerStats(st, pid).avg, 1)}</div>avg</div>
                <div><div className="font-display text-white/90 tabular" style={{ fontSize: big ? '5vh' : '3vh' }}>{last ? (last.bust ? 'B' : last.scored) : '–'}</div>last</div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function GroupsSlide({ s }: { s: TournamentStore }) {
  const d = s.data!;
  const groups = [...d.groups].sort((a, b) => a.position - b.position);
  const cols = groups.length <= 2 ? 'grid-cols-2' : groups.length <= 4 ? 'grid-cols-2' : groups.length <= 6 ? 'grid-cols-3' : 'grid-cols-4';
  return (
    <div className={cx('grid h-full content-start gap-[1.5vw]', cols)}>
      {groups.map((g) => {
        const t = groupTable(g.id, d, d.tournament.config);
        return (
          <div key={g.id} className="rounded-[2vh] border border-white/10 bg-board-900 p-[1.5vh]">
            <div className="mb-[0.5vh] font-display text-[3.2vh] font-bold">{g.name}</div>
            <table className="w-full tabular" style={{ fontSize: groups.length > 4 ? '1.8vh' : '2.3vh' }}>
              <thead className="text-white/40"><tr><th className="text-left">Player</th><th>P</th><th>W</th><th>L</th><th>LD</th><th className="text-oche-400">Pts</th></tr></thead>
              <tbody>
                {t.map((r) => {
                  const q = r.position <= d.tournament.config.qualifiersPerGroup;
                  return (
                    <tr key={r.playerId} className={cx('border-t border-white/5', q && 'bg-oche-500/[0.07]')}>
                      <td className="py-[0.4vh] font-medium"><span className={cx('mr-2', q ? 'text-oche-400' : 'text-white/30')}>{r.position}</span>{s.name(r.playerId)}</td>
                      <td className="text-center">{r.played}</td><td className="text-center">{r.won}</td><td className="text-center">{r.lost}</td>
                      <td className="text-center">{r.legDiff > 0 ? '+' : ''}{r.legDiff}</td><td className="text-center font-bold text-oche-400">{r.points}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        );
      })}
    </div>
  );
}

function LeadersSlide({ s }: { s: TournamentStore }) {
  const stats = useTournamentStats(s);
  return (
    <div className="grid h-full grid-cols-3 content-start gap-[1.5vw] text-[2.2vh] [&_.text-lg]:text-[3vh] [&_.text-sm]:text-[2.2vh] [&_h3]:text-[1.8vh]">
      {BOARDS.slice(0, 6).map((b) => <LeaderCard key={b.title} board={b} stats={stats} name={s.name} limit={5} />)}
    </div>
  );
}

function NextSlide({ s, upcoming }: { s: TournamentStore; upcoming: Match[] }) {
  return (
    <div className="grid h-full grid-cols-2 content-start gap-[1.5vw]">
      {upcoming.map((m) => (
        <div key={m.id} className="flex items-center gap-[1.5vw] rounded-[2vh] border border-white/10 bg-board-900 px-[2vw] py-[2vh]">
          <div className="w-[6vw] text-center">
            <div className="text-[1.5vh] uppercase text-white/40">{m.board ? 'Board' : 'Match'}</div>
            <div className="font-display text-[5vh] font-bold leading-none text-oche-400">{m.board ?? m.order_no}</div>
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[1.6vh] uppercase tracking-widest text-white/45">{m.stage === 'group' ? s.data!.groups.find((g) => g.id === m.group_id)?.name : roundLabel(m.round)} · best of {m.best_of}</div>
            <div className="truncate font-display text-[4vh] font-bold">{s.name(m.player1_id)} <span className="text-white/30">v</span> {s.name(m.player2_id)}</div>
          </div>
        </div>
      ))}
    </div>
  );
}

function ChampionSlide({ s }: { s: TournamentStore }) {
  const d = s.data!;
  return (
    <div className="flex h-full flex-col items-center justify-center text-center">
      <div className="text-[14vh]">🏆</div>
      <div className="text-[2.5vh] uppercase tracking-[0.5em] text-oche-400">Champion</div>
      <div className="font-display text-[16vh] font-extrabold leading-none">{s.name(d.tournament.winner_id)}</div>
    </div>
  );
}
