// Big-screen view for a pub TV or laptop: cycles through live scores, tables, bracket and leaders.
import { modelFor, planNight } from '../lib/schedule';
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
import { QR, joinLink } from '../components/QR';
import { useRatings } from '../lib/useRatings';
import { START_RATING, winChance } from '../lib/ratings';

const hhmm = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
type Slide = 'live' | 'groups' | 'bracket' | 'leaders' | 'next' | 'champion' | 'join';
const SLIDE_SECONDS = 15;
const LABEL: Record<Slide, string> = { join: 'Follow live', live: 'Live', groups: 'Groups', bracket: 'Knockout', leaders: 'Leaders', next: 'Up next', champion: 'Champion' };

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
  // the night plan (worked out here, updated each minute and with every result): when games are likely
  const minute = Math.floor(Date.now() / 60_000);
  const plan = useMemo(() => (d.tournament.status === 'setup' || d.tournament.status === 'complete' ? null : planNight(d, Date.now(), {}, modelFor(d, s.modelData?.rows ?? [], Date.now(), s.untimedIds))), [d.matches, d.tournament.config, d.entrants, minute]);
  const planned = new Map(plan?.items.map((x) => [x.id, x.start]) ?? []);
  const upcoming = d.matches.filter((m) => m.status === 'pending' && m.player1_id && m.player2_id)
    .sort((a, b) => (a.board ? 0 : 1) - (b.board ? 0 : 1) || (planned.get(a.id) ?? Infinity) - (planned.get(b.id) ?? Infinity) || a.order_no - b.order_no); // called first, then as planned
  const hasKo = d.matches.some((m) => m.stage === 'ko');

  // live scores get every other slot while matches are being played
  const slides = useMemo<Slide[]>(() => {
    const rest: Slide[] = [];
    if (d.tournament.status === 'complete') rest.push('champion');
    if (d.groups.length && d.tournament.status !== 'setup') rest.push('groups');
    if (hasKo) rest.push('bracket');
    rest.push('leaders');
    if (upcoming.length) rest.push('next');
    if (d.tournament.status !== 'complete') rest.push('join');
    return live.length ? rest.flatMap((r) => ['live' as Slide, r]) : rest;
  }, [live.length > 0, hasKo, upcoming.length > 0, d.tournament.status, d.groups.length]);
  const portrait = usePortrait();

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
  const perPage = portrait ? 2 : 4;
  const livePages = Math.max(1, Math.ceil(live.length / perPage));
  // each time the live slide comes round, show the next page of games
  const [liveTurn, setLiveTurn] = useState(0);
  const lastLiveI = useRef(-1);
  useEffect(() => { if (slide === 'live' && lastLiveI.current !== i) { lastLiveI.current = i; setLiveTurn((t) => t + 1); } }, [i, slide]);
  const livePage = livePages > 1 ? Math.max(0, liveTurn - 1) % livePages : 0;
  // board order so each page is stable: by board number, then match number
  const liveSorted = [...live].sort((a, b) => (a.board ?? '~').localeCompare(b.board ?? '~', undefined, { numeric: true }) || a.order_no - b.order_no);

  const full = () => { const el = document.documentElement; (document.fullscreenElement ? document.exitFullscreen() : el.requestFullscreen?.())?.catch?.(() => {}); };
  const joinUrl = `${location.origin}${location.pathname}#/join/${d.tournament.code}`;

  return (
    <div className="board-bg flex h-[100dvh] flex-col overflow-hidden" style={{ ['--u' as any]: portrait ? 'min(1vh, 1.15vw)' : 'min(1vh, 0.5625vw)', fontSize: 'max(13px, calc(var(--u)*1.9))' }}>
      <header className="flex items-center gap-[2vw] px-[2.5vw] py-[calc(var(--u)*1.6)]">
        <Logo size={44} />
        <div className="min-w-0 flex-1">
          <div className="truncate font-display text-[calc(var(--u)*4.4)] font-extrabold leading-none">{d.tournament.name}</div>
          <div className="text-[max(12px,calc(var(--u)*1.8))] uppercase tracking-[0.3em] text-oche-400">{slide === 'live' && livePages > 1 ? `Live · ${live.length} games · ${livePage + 1}/${livePages}` : LABEL[slide]}</div>
        </div>
        <div className="text-right">
          <div className="text-[max(12px,calc(var(--u)*1.5))] uppercase tracking-widest text-white/50">Join with code</div>
          <div className="font-display text-[calc(var(--u)*5)] font-extrabold leading-none tracking-[0.2em] text-oche-400">{d.tournament.code}</div>
        </div>
        <div className="rounded-[calc(var(--u)*0.8)] bg-white p-[calc(var(--u)*0.4)]" title="Scan to join"><QR text={joinLink(d.tournament.code)} size={0} className="h-[calc(var(--u)*11)] w-[calc(var(--u)*11)] min-h-[64px] min-w-[64px]" /></div>
        <div className="hidden text-right sm:block">
          <div className="font-display text-[calc(var(--u)*4)] tabular">{hhmm(now)}</div>
          {plan && <div className="text-[max(11px,calc(var(--u)*1.5))] uppercase tracking-widest text-white/50" data-testid="tv-finish">Finish ~{hhmm(plan.finish)}</div>}
        </div>
      </header>

      <main className="relative flex-1 overflow-y-auto px-[2.5vw] pb-[calc(var(--u)*1)]" onClick={() => setI((x) => (x + 1) % slides.length)}>
        <div key={slide + i} className="animate-pop h-full">
          {slide === 'live' && <LiveSlide s={s} live={liveSorted.slice(livePage * perPage, livePage * perPage + perPage)} page={livePage} pages={livePages} total={live.length} />}
          {slide === 'groups' && <GroupsSlide s={s} />}
          {slide === 'bracket' && <FitToScreen><Bracket s={s} stage="ko" /></FitToScreen>}
          {slide === 'leaders' && <LeadersSlide s={s} />}
          {slide === 'next' && <NextSlide s={s} upcoming={upcoming.slice(0, 8)} planned={planned} />}
          {slide === 'champion' && <ChampionSlide s={s} />}
          {slide === 'join' && (
            <div className="flex h-full items-center justify-center gap-[5vw]">
              <div className="rounded-[calc(var(--u)*2)] bg-white p-[calc(var(--u)*1.5)]"><QR text={joinLink(d.tournament.code)} size={0} className="h-[calc(var(--u)*58)] w-[calc(var(--u)*58)]" /></div>
              <div>
                <div className="font-display text-[calc(var(--u)*7)] font-extrabold leading-none">Scan to follow live</div>
                <p className="mt-[calc(var(--u)*2)] text-[max(14px,calc(var(--u)*2.6))] text-white/60">Scores, tables, stats – and mark a match from your phone.</p>
                <div className="mt-[calc(var(--u)*3)] text-[max(12px,calc(var(--u)*2))] uppercase tracking-[0.3em] text-white/45">or enter code</div>
                <div className="font-display text-[calc(var(--u)*12)] font-extrabold leading-none tracking-[0.15em] text-oche-400">{d.tournament.code}</div>
              </div>
            </div>
          )}
        </div>
      </main>

      <footer className="flex items-center gap-3 px-[2.5vw] pb-[calc(var(--u)*1.4)] text-[max(12px,calc(var(--u)*1.6))] text-white/40">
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

function usePortrait() {
  const q = () => typeof window !== 'undefined' && window.innerHeight > window.innerWidth;
  const [p, setP] = useState(q);
  useEffect(() => { const h = () => setP(q()); window.addEventListener('resize', h); return () => window.removeEventListener('resize', h); }, []);
  return p;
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

function LiveSlide({ s, live, page, pages, total }: { s: TournamentStore; live: Match[]; page: number; pages: number; total: number }) {
  const portrait = usePortrait();
  const cols = live.length === 1 || portrait ? 'grid-cols-1' : 'grid-cols-2';
  return (
    <div className={cx('grid h-full gap-[1.5vw]', cols)}>
      {live.map((m) => <LiveCard key={m.id} s={s} m={m} big={total === 1 && !portrait} />)}

    </div>
  );
}

function LiveCard({ s, m, big }: { s: TournamentStore; m: Match; big: boolean }) {
  const st = s.state(m);
  const { ratings } = useRatings(s);
  const ra = ratings?.get(m.player1_id!), rb = ratings?.get(m.player2_id!);
  const chance = ra?.played || rb?.played ? Math.round(winChance(ra?.rating ?? START_RATING, rb?.rating ?? START_RATING) * 100) : null;
  const leg = st.currentLeg;
  const stage = m.stage === 'group' ? s.data!.groups.find((g) => g.id === m.group_id)?.name : (m.stage === 'plate' ? 'Plate ' : '') + roundLabel(m.round);
  return (
    <div className="flex min-h-0 flex-col rounded-[calc(var(--u)*2)] border border-white/10 bg-board-900 p-[calc(var(--u)*2)]">
      <div className="mb-[calc(var(--u)*1)] flex justify-between text-[max(12px,calc(var(--u)*1.8))] uppercase tracking-widest text-white/45">
        <span>{stage}{m.board ? ` · Board ${m.board}` : ''}{m.marker_name || m.marker_player_id ? <span className="normal-case tracking-normal text-white/50"> · ✎ {m.marker_name ?? s.name(m.marker_player_id)}</span> : null}</span>
        <span>{chance !== null && <span className="mr-[calc(var(--u)*1.5)] normal-case tracking-normal text-white/60">pre-match {chance}–{100 - chance}</span>}{leg ? `Leg ${leg.legNo}` : ''} · first to {st.legsToWin}</span>
      </div>
      <div className="grid flex-1 grid-cols-2 gap-[calc(var(--u)*1.5)]">
        {[m.player1_id!, m.player2_id!].map((pid) => {
          const active = st.currentThrower === pid;
          const rem = leg?.remaining[pid];
          const route = active && rem ? checkoutRoute(rem, s.cfg.outRule) : null;
          const mine = leg?.visits.filter((v) => v.visit.player_id === pid) ?? [];
          const last = mine[mine.length - 1];
          return (
            <div key={pid} className={cx('flex flex-col items-center justify-center rounded-[calc(var(--u)*1.5)] border-2 p-[calc(var(--u)*1)]', active ? 'border-oche-500 bg-oche-500/10' : 'border-transparent bg-board-800/60')}>
              <div className="flex items-center gap-2 truncate font-semibold" style={{ fontSize: big ? 'max(12px, calc(var(--u)*4.5))' : 'max(12px, calc(var(--u)*2.8))' }}>
                {active && <span className="h-[calc(var(--u)*1.2)] w-[calc(var(--u)*1.2)] animate-pulse rounded-full bg-oche-400" />}{s.name(pid)}
              </div>
              <div className={cx('font-display font-extrabold leading-none tabular', active ? 'text-white' : 'text-white/55')} style={{ fontSize: big ? 'calc(var(--u)*26)' : 'calc(var(--u)*11)' }}>{rem ?? '–'}</div>
              <div className="h-[calc(var(--u)*3.5)] font-semibold text-oche-400" style={{ fontSize: big ? 'max(12px, calc(var(--u)*3.4))' : 'max(12px, calc(var(--u)*2.2))' }}>{route?.map(dartLabel).join(' ') ?? ''}</div>
              <div className="mt-[calc(var(--u)*0.5)] grid w-full grid-cols-3 text-center text-white/45" style={{ fontSize: big ? 'max(12px, calc(var(--u)*2))' : 'max(12px, calc(var(--u)*1.5))' }}>
                <div><div className="font-display font-bold text-white" style={{ fontSize: big ? 'calc(var(--u)*6)' : 'calc(var(--u)*3.6)' }}>{st.legsWon[pid]}</div>legs</div>
                <div><div className="font-display text-white/90 tabular" style={{ fontSize: big ? 'calc(var(--u)*5)' : 'calc(var(--u)*3)' }}>{fmt(matchPlayerStats(st, pid).avg, 1)}</div>avg</div>
                <div><div className="font-display text-white/90 tabular" style={{ fontSize: big ? 'calc(var(--u)*5)' : 'calc(var(--u)*3)' }}>{last ? (last.bust ? 'B' : last.scored) : '–'}</div>last</div>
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
  const portrait = usePortrait();
  const tables = useMemo(() => new Map(groups.map((g) => [g.id, groupTable(g.id, d, d.tournament.config)])), [d.matches, d.entrants, d.tournament.config, d.tournament.config.tieBreakers.includes('avg') ? d.visits : null]);
  const cols = portrait ? (groups.length > 4 ? 'grid-cols-2' : 'grid-cols-1') : groups.length <= 4 ? 'grid-cols-2' : groups.length <= 6 ? 'grid-cols-3' : 'grid-cols-4';
  return (
    <div className={cx('grid h-full content-start gap-[1.5vw]', cols)}>
      {groups.map((g) => {
        const t = tables.get(g.id)!;
        return (
          <div key={g.id} className="rounded-[calc(var(--u)*2)] border border-white/10 bg-board-900 p-[calc(var(--u)*1.5)]">
            <div className="mb-[calc(var(--u)*0.5)] font-display text-[calc(var(--u)*3.2)] font-bold">{g.name}</div>
            <table className="w-full tabular" style={{ fontSize: groups.length > 4 ? 'max(12px, calc(var(--u)*1.8))' : 'max(13px, calc(var(--u)*2.3))' }}>
              <thead className="text-white/40"><tr><th className="text-left">Player</th><th>P</th><th>W</th><th>L</th><th>LD</th><th className="text-oche-400">Pts</th></tr></thead>
              <tbody>
                {t.map((r) => {
                  const q = r.position <= d.tournament.config.qualifiersPerGroup;
                  return (
                    <tr key={r.playerId} className={cx('border-t border-white/5', q && 'bg-oche-500/[0.07]')}>
                      <td className="py-[calc(var(--u)*0.4)] font-medium"><span className={cx('mr-2', q ? 'text-oche-400' : 'text-white/30')}>{r.position}</span>{s.name(r.playerId)}</td>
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
    <div className="grid h-full grid-cols-2 content-start gap-[1.5vw] landscape:grid-cols-3 text-[max(12px,calc(var(--u)*2.2))] [&_.text-lg]:text-[calc(var(--u)*3)] [&_.text-sm]:text-[max(12px,calc(var(--u)*2.2))] [&_h3]:text-[max(12px,calc(var(--u)*1.8))]">
      {BOARDS.slice(0, 6).map((b) => <LeaderCard key={b.title} board={b} stats={stats} name={s.name} limit={5} />)}
    </div>
  );
}

function NextSlide({ s, upcoming, planned }: { s: TournamentStore; upcoming: Match[]; planned: Map<string, number> }) {
  return (
    <div className="grid h-full grid-cols-1 content-start gap-[1.5vw] landscape:grid-cols-2">
      {upcoming.map((m) => (
        <div key={m.id} className="flex items-center gap-[1.5vw] rounded-[calc(var(--u)*2)] border border-white/10 bg-board-900 px-[2vw] py-[calc(var(--u)*2)]">
          <div className="w-[6vw] text-center">
            <div className="text-[max(12px,calc(var(--u)*1.5))] uppercase text-white/40">{m.board ? 'Board' : 'Match'}</div>
            <div className="font-display text-[calc(var(--u)*5)] font-bold leading-none text-oche-400">{m.board ?? m.order_no}</div>
          </div>
          <div className="min-w-0 flex-1">
            {m.board && <div className="mb-[calc(var(--u)*0.4)] inline-block rounded-full bg-amber-400/20 px-[calc(var(--u)*1)] text-[max(11px,calc(var(--u)*1.5))] font-bold uppercase tracking-widest text-amber-300">Now calling</div>}
            <div className="text-[max(12px,calc(var(--u)*1.6))] uppercase tracking-widest text-white/45">{m.stage === 'group' ? s.data!.groups.find((g) => g.id === m.group_id)?.name : roundLabel(m.round)} · best of {m.best_of}</div>
            <div className="truncate font-display text-[calc(var(--u)*4)] font-bold">{s.name(m.player1_id)} <span className="text-white/30">v</span> {s.name(m.player2_id)}</div>
            {m.marker_player_id && <div className="text-[max(12px,calc(var(--u)*1.8))] text-white/55">✎ Marker: <b className="text-white/80">{s.name(m.marker_player_id)}</b></div>}
          </div>
          {!m.board && planned.has(m.id) && (
            <div className="text-right">
              <div className="text-[max(11px,calc(var(--u)*1.4))] uppercase tracking-widest text-white/40">about</div>
              <div className="font-display text-[calc(var(--u)*3.6)] font-bold tabular text-white/80">{hhmm(planned.get(m.id)!)}</div>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function ChampionSlide({ s }: { s: TournamentStore }) {
  const d = s.data!;
  return (
    <div className="flex h-full flex-col items-center justify-center text-center">
      <div className="text-[calc(var(--u)*14)]">🏆</div>
      <div className="text-[max(12px,calc(var(--u)*2.5))] uppercase tracking-[0.5em] text-oche-400">Champion</div>
      <div className="font-display text-[calc(var(--u)*16)] font-extrabold leading-none">{s.name(d.tournament.winner_id)}</div>
    </div>
  );
}
