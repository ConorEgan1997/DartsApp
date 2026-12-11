import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useRole, useTournament, type TournamentStore } from '../lib/store';
import { canFinishOneDart, checkoutRoute, dartLabel, dartValue, evalVisit, IMPOSSIBLE_VISITS, maxDoubleAttempts, minDartsToFinish, type MatchState } from '../lib/scoring';
import { computeStats, fmt, isHandicapMatch, matchPlayerStats } from '../lib/stats';
import { roundLabel } from '../lib/tournament';
import type { Dart, Match, Visit } from '../lib/types';
import { SyncBadge } from '../components/SyncBadge';
import { WinChance } from '../components/WinChance';
import { LegChart } from '../components/LegChart';
import { useRatings } from '../lib/useRatings';
import { getMe } from '../lib/me';
import { useRematch } from './QuickGame';
import { Button, Input, Modal, Segmented, Spinner, cx, tapGuard, toastErr, useConfirm } from '../components/ui';

type Mode = 'total' | 'darts';
const MODE_KEY = 'oche-entry-mode';
const NAME_KEY = 'oche-marker-name';
const getName = () => { try { return localStorage.getItem(NAME_KEY) || ''; } catch { return ''; } };

/** Set when the scorer runs on a board iPad (kiosk): one board, no wandering off to other screens. */
export const KioskCtx = createContext<{ board: string; done: () => void } | null>(null);

/** The ‹ back arrow – hidden on a board iPad, which never leaves its board. */
function BackLink({ to, className }: { to: string; className: string }) {
  const kiosk = useContext(KioskCtx);
  return kiosk ? <span className="w-6" /> : <Link to={to} className={className} aria-label="Back">‹</Link>;
}

export function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return;
    let lock: any;
    const req = () => (navigator as any).wakeLock.request('screen').then((l: any) => (lock = l)).catch(() => {});
    req();
    const onVis = () => document.visibilityState === 'visible' && req();
    document.addEventListener('visibilitychange', onVis);
    return () => { document.removeEventListener('visibilitychange', onVis); lock?.release?.(); };
  }, [active]);
}

/** A key that fires on touch-down (no waiting for the finger to lift), with a short buzz. */
function Key({ onPress, className, children, disabled, label }: { onPress: () => void; className?: string; children: ReactNode; disabled?: boolean; label?: string }) {
  const [down, setDown] = useState(false);
  const fired = useRef(false);
  return (
    <button type="button" aria-label={label} disabled={disabled} data-pressed={down ? '1' : '0'}
      className={cx('key select-none rounded-xl disabled:opacity-30', className)}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        fired.current = true; setDown(true); tapGuard.keyDown();
        try { navigator.vibrate?.(8); } catch { /* not supported */ }
        onPress();
      }}
      onPointerUp={() => setDown(false)} onPointerLeave={() => setDown(false)} onPointerCancel={() => setDown(false)}
      onClick={() => { if (!fired.current) onPress(); fired.current = false; }}>
      {children}
    </button>
  );
}

export default function Scorer() {
  const { id = '', mid = '' } = useParams();
  const s = useTournament(id);
  const { canScore } = useRole(id);
  const nav = useNavigate();
  const m = s.data?.matches.find((x) => x.id === mid);
  useWakeLock(!!m && m.status !== 'complete' && !!s.data && s.isMarker(m));
  useEffect(() => { if (!canScore) nav('/'); }, [canScore]);
  if (!canScore) return null;
  if (s.loading) return <Spinner />;
  if (!m || !s.data) return <div className="p-6 text-center">Match not found. <Link className="text-oche-400" to={`/t/${id}/matches`}>Back</Link></div>;
  if (!m.player1_id || !m.player2_id) return <div className="p-6 text-center">Players for this match aren't decided yet. <Link className="text-oche-400" to={`/t/${id}/knockout`}>Back</Link></div>;
  return <ScorerInner s={s} m={m} />;
}

function stageText(s: TournamentStore, m: Match) {
  if (s.cfg.quick) return `${s.cfg.startScore}${s.cfg.inRule === 'double' ? ' · double in' : ''} · ${s.cfg.outRule === 'double' ? 'double out' : s.cfg.outRule === 'master' ? 'master out' : 'straight out'}`;
  if (m.stage === 'group') return s.data!.groups.find((g) => g.id === m.group_id)?.name ?? 'Group';
  return (m.stage === 'plate' ? 'Plate ' : '') + roundLabel(m.round);
}

export function ScorerInner({ s, m }: { s: TournamentStore; m: Match }) {
  const st = s.state(m);
  const kiosk = useContext(KioskCtx);
  const back = kiosk ? `/t/${s.id}/board/${encodeURIComponent(kiosk.board)}` : s.cfg.quick ? '/' : `/t/${s.id}/${m.stage === 'group' ? 'matches' : 'knockout'}`;
  const mine = s.isMarker(m);
  const { isAdmin } = useRole(s.id);
  const name = getName();

  // While marking: own the match (ignore our own realtime echoes) and keep the claim alive.
  useEffect(() => {
    if (!mine) return;
    s.owned.add(m.id);
    const t = setInterval(() => s.heartbeat(m.id, getName()), 45_000);
    return () => clearInterval(t);
  }, [mine, m.id]);
  // Free the match for others once it's finished and we leave.
  const doneRef = useRef(false);
  doneRef.current = m.status === 'complete';
  useEffect(() => () => { if (s.isMarker(s.match(m.id) ?? m) && doneRef.current) s.releaseMatch(m.id); }, [m.id]);

  if (m.result_type === 'walkover' || m.result_type === 'void') return <AwardedResult s={s} m={m} back={back} />;
  if (st.complete) return <Summary s={s} m={m} st={st} back={back} canEdit={mine || isAdmin} />;
  if (!mine) return <Spectate s={s} m={m} st={st} back={back} defaultName={name} />;
  if (st.needsBullUp) return <BullUp s={s} m={m} back={back} />;
  if (st.needsDecidingBullUp) return <BullUp s={s} m={m} back={back} deciding legNo={st.legs.length + 1} />;
  return <Live s={s} m={m} st={st} back={back} />;
}

// ------------------------------------------------------------------ claim / spectate
function Spectate({ s, m, st, back, defaultName }: { s: TournamentStore; m: Match; st: MatchState; back: string; defaultName: string }) {
  const { isAdmin } = useRole(s.id);
  const { ratings } = useRatings(s);
  const confirm = useConfirm();
  const [name, setName] = useState(defaultName);
  const [busy, setBusy] = useState(false);
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 10_000); return () => clearInterval(t); }, []);
  const taken = s.markerFresh(m);
  const kiosk = useContext(KioskCtx);
  // board iPad: claims its board's match by itself (unless a phone is already marking it)
  // …and so does the phone that started a one-off game (nobody else needs to mark it)
  useEffect(() => {
    if (!(kiosk || s.cfg.quick) || taken || busy || m.status === 'complete') return;
    setBusy(true);
    const who = kiosk ? `Board ${kiosk.board}` : (localStorage.getItem('oche-marker-name') || 'Scorer');
    s.claimMatch(m.id, who).catch((e) => toastErr(e.message)).finally(() => setBusy(false));
  }, [kiosk, taken, m.id]);
  const me = getMe(s.id);
  const assigned = m.marker_player_id && !m.marker_id ? m.marker_player_id : null;
  useEffect(() => { if (!name && me) setName(s.name(me)); }, [me]);
  const claim = async (force: boolean) => {
    if (!name.trim()) return toastErr('Enter your name first');
    if (!force && assigned && assigned !== me && !(await confirm({ title: `${s.name(assigned)} is down to mark this`, body: 'Mark it on this phone anyway? You can change the marker from the Boards panel.', confirm: 'Mark it here' }))) return;
    if (force && !(await confirm({ title: 'Take over marking?', body: `${m.marker_name ?? 'Another device'} will be locked out of this match. Only do this if their phone has died or they've handed over.`, confirm: 'Take over', danger: true }))) return;
    try { localStorage.setItem(NAME_KEY, name.trim()); } catch { /* ignore */ }
    setBusy(true);
    try {
      await s.claimMatch(m.id, name.trim(), force);
      // whoever actually marks counts as the marker (not if they're one of the two players)
      if (me && m.marker_player_id !== me && me !== m.player1_id && me !== m.player2_id) s.updateMatch(m.id, { marker_player_id: me });
    } catch (e: any) { toastErr(e.message); }
    setBusy(false);
  };
  return (
    <div className="board-bg flex min-h-[100dvh] flex-col">
      <div className="flex items-center gap-2 px-3 pt-2">
        <BackLink to={back} className="px-1 text-2xl text-white/60" />
        <div className="flex-1 text-center text-xs uppercase tracking-widest text-white/45">{stageText(s, m)} · Best of {m.best_of}{m.board ? ` · Board ${m.board}` : ''}</div>
        <span className="w-6" />
      </div>
      {st.currentLeg ? (
        <div className="grid grid-cols-2 gap-2 px-2 pt-2">
          <PlayerPanel s={s} m={m} st={st} pid={m.player1_id!} />
          <PlayerPanel s={s} m={m} st={st} pid={m.player2_id!} />
        </div>
      ) : (
        <div className="px-4 pt-10 text-center font-display text-4xl font-bold">{s.name(m.player1_id)} <span className="text-white/30">vs</span> {s.name(m.player2_id)}</div>
      )}
      <div className="mx-auto mt-6 w-full max-w-md flex-1 px-4">
        <div className="mb-4"><WinChance ratings={ratings} p1={m.player1_id!} p2={m.player2_id!} name={s.name} /></div>
        {taken ? (
          <div className="rounded-2xl border border-oche-500/30 bg-oche-500/10 p-4 text-center">
            <div className="text-xs uppercase tracking-widest text-oche-400">Live · watching</div>
            <div className="mt-1 text-lg">Being marked by <b>{m.marker_name ?? 'another device'}</b></div>
            <p className="mt-1 text-sm text-white/50">Only one marker per match. Scores update here as they're entered.</p>
            {isAdmin && <Button variant="danger" className="mt-4 w-full" disabled={busy} onClick={() => claim(true)}>Admin: take over marking</Button>}
          </div>
        ) : (
          <div className="rounded-2xl border border-white/10 bg-board-900 p-4">
            <div className="font-display text-2xl font-bold">{m.marker_id ? 'Marker has gone quiet' : assigned && assigned === me ? "You're marking this match" : 'Mark this match'}</div>
            {assigned && !m.marker_id && <div className="mb-1 text-sm text-sky-300">✎ Board caller asked {assigned === me ? 'you' : <b>{s.name(assigned)}</b>} to mark{m.board ? ` (Board ${m.board})` : ''}.</div>}
            <p className="mb-3 text-sm text-white/50">{m.marker_id ? `${m.marker_name ?? 'The previous marker'} hasn't been active for 2 minutes. You can take over.` : 'One phone marks each match. Everyone else can watch live.'}</p>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" />
            <Button variant="primary" className="mt-3 w-full py-3 text-base" disabled={busy || !name.trim()} onClick={() => claim(false)}>Start marking</Button>
          </div>
        )}
        {st.currentLeg && st.currentLeg.visits.length > 0 && (
          <div className="mt-4 rounded-2xl border border-white/5 bg-board-900 p-3"><LegChart st={st} name={s.name} start={(pid) => s.startFor(pid)} initialLeg={st.currentLeg.legNo} /></div>
        )}
        {st.currentLeg && <RecentVisits s={s} m={m} st={st} />}
      </div>
    </div>
  );
}

function RecentVisits({ s, m, st }: { s: TournamentStore; m: Match; st: MatchState }) {
  const visits = [...(st.currentLeg?.visits ?? [])].reverse().slice(0, 8);
  if (!visits.length) return null;
  return (
    <div className="mt-4">
      <div className="mb-1 text-xs uppercase tracking-wide text-white/40">Leg {st.currentLeg!.legNo}</div>
      <div className="space-y-1">
        {visits.map((v) => (
          <div key={v.visit.id} className="flex items-center justify-between rounded-lg bg-board-900 px-3 py-1.5 text-sm">
            <span className="w-24 truncate text-white/60">{s.name(v.visit.player_id)}</span>
            <span className={cx('font-display text-lg font-bold', v.bust && 'text-flight-400', v.checkout && 'text-oche-400')}>{v.bust ? 'BUST' : v.scored}</span>
            <span className="w-10 text-right font-display text-white/50">{v.after}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ bull-up
function BullUp({ s, m, back, deciding, legNo }: { s: TournamentStore; m: Match; back: string; deciding?: boolean; legNo?: number }) {
  const { isAdmin } = useRole(s.id);
  const { ratings } = useRatings(s);
  const confirm = useConfirm();
  const kiosk = useContext(KioskCtx);
  const pick = (pid: string) => (deciding ? s.decidingBullUp(m.id, legNo!, pid) : s.bullUp(m.id, pid));
  return (
    <div className="board-bg flex min-h-[100dvh] flex-col px-5 pb-8 pt-4">
      <div className="flex items-center justify-between">
        <BackLink to={back} className="text-2xl text-white/60" />
        <span className="text-xs uppercase tracking-widest text-white/40">{stageText(s, m)} · Best of {m.best_of}{m.board ? ` · Board ${m.board}` : ''}</span>
        {kiosk ? <span className="w-6" /> : <button className="text-xs text-white/40 underline" onClick={() => s.releaseMatch(m.id)}>Stop marking</button>}
      </div>
      <div className="flex flex-1 flex-col items-center justify-center text-center">
        {kiosk && m.marker_player_id && <div className="mb-4 rounded-full bg-sky-400/10 px-4 py-1.5 text-lg text-sky-200">✎ Marker: <b>{s.name(m.marker_player_id)}</b></div>}
        <div className="mb-2 text-xs uppercase tracking-[0.35em] text-oche-400">{deciding ? `Deciding leg ${legNo}` : 'Match'}</div>
        <div className="font-display text-4xl font-bold leading-tight">{s.name(m.player1_id)} <span className="text-white/30">vs</span> {s.name(m.player2_id)}</div>
        {deciding && <div className="mt-1 font-display text-2xl text-white/60">{m.p1_legs} – {m.p2_legs}</div>}
        {s.startFor(m.player1_id!) !== s.startFor(m.player2_id!) && (
          <div className="mt-2 rounded-full bg-amber-400/15 px-3 py-1 text-sm text-amber-200">Handicap: {s.name(m.player1_id)} starts {s.startFor(m.player1_id!)} · {s.name(m.player2_id)} starts {s.startFor(m.player2_id!)}</div>
        )}
        {!deciding && <div className="mt-5 w-full max-w-md"><WinChance ratings={ratings} p1={m.player1_id!} p2={m.player2_id!} name={s.name} /></div>}
        <div className="my-10 flex h-28 w-28 items-center justify-center rounded-full border-4 border-flight-500 bg-board-900">
          <div className="h-10 w-10 rounded-full border-4 border-oche-500 bg-flight-500" />
        </div>
        <h2 className="font-display text-3xl font-bold">Who won the bull-up?</h2>
        <p className="mb-6 text-sm text-white/50">The winner throws first{deciding ? ' in the deciding leg' : ''}.</p>
        <div className="grid w-full max-w-md grid-cols-2 gap-3">
          {[m.player1_id!, m.player2_id!].map((pid) => (
            <Key key={pid} onPress={() => pick(pid)} className="rounded-2xl border-2 border-oche-500/50 bg-oche-500/10 px-3 py-8 font-display text-3xl font-bold">
              {s.name(pid)}
            </Key>
          ))}
        </div>
        {isAdmin && !deciding && (
          <button className="mt-8 text-xs text-white/40 underline" onClick={async () => {
            if (await confirm({ title: 'Skip the bull-up?', body: `Admin override: ${s.name(m.player1_id)} will throw first and no bull-up winner is recorded.`, confirm: 'Skip bull-up' })) s.bullUp(m.id, null);
          }}>Admin: skip bull-up</button>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ live scoring
function PlayerPanel({ s, m, st, pid }: { s: TournamentStore; m: Match; st: MatchState; pid: string }) {
  const active = st.currentThrower === pid;
  const leg = st.currentLeg!;
  const rem = leg.remaining[pid];
  const ms = matchPlayerStats(st, pid);
  const mine = leg.visits.filter((v) => v.visit.player_id === pid);
  const last = mine[mine.length - 1];
  const route = active && leg.opened[pid] ? checkoutRoute(rem, s.cfg.outRule) : null;
  return (
    <div className={cx('relative flex flex-col items-center rounded-2xl border-2 px-2 pb-2 pt-2', active ? 'border-oche-500 bg-oche-500/10' : 'border-transparent bg-board-900')}>
      <div className="flex w-full items-center justify-center gap-1.5">
        {active && <span className="h-2 w-2 animate-pulse rounded-full bg-oche-400" />}
        <span className="truncate font-semibold">{s.name(pid)}</span>
        {leg.starter === pid && <span title="Started this leg" className="text-[10px] text-white/40">●</span>}
      </div>
      <div className={cx('font-display font-extrabold leading-none tabular', active ? 'text-white' : 'text-white/60', rem >= 100 ? 'text-[4.5rem]' : 'text-[5rem]')}>{rem}</div>
      <div className="mt-0.5 h-5 text-sm font-semibold text-oche-400">{!leg.opened[pid] ? <span className="text-amber-300">needs a double to start</span> : route ? route.map(dartLabel).join(' ') : ''}</div>
      <div className="mt-1 grid w-full grid-cols-3 text-center text-[11px] text-white/45">
        <div><div className="font-display text-xl font-bold text-white">{st.legsWon[pid]}</div>legs</div>
        <div><div className="font-display text-xl text-white/90 tabular">{fmt(ms.avg, 1)}</div>avg</div>
        <div><div className="font-display text-xl text-white/90 tabular">{last ? (last.bust ? 'B' : last.scored) : '–'}</div>last</div>
      </div>
    </div>
  );
}

/** Multiplier toggles + 1–20, 25, bull, miss. Used for live entry and for corrections. */
function DartPad({ onDart, extra, compact }: { onDart: (d: Dart) => void; extra?: ReactNode; compact?: boolean }) {
  const [mult, setMult] = useState<1 | 2 | 3>(1);
  const hit = (d: Dart) => { onDart(d); setMult(1); };
  const h = compact ? 'py-2.5' : '';
  return (
    <div className="flex flex-1 flex-col">
      <div className="mb-1.5 grid grid-cols-2 gap-1.5">
        {([2, 3] as const).map((k) => (
          <Key key={k} onPress={() => setMult(mult === k ? 1 : k)} className={cx('py-2.5 font-display text-lg font-bold', mult === k ? (k === 2 ? 'bg-oche-500 text-board-950' : 'bg-flight-500 text-white') : 'bg-board-800')}>{k === 2 ? 'DOUBLE' : 'TREBLE'}</Key>
        ))}
      </div>
      <div className="grid flex-1 grid-cols-5 gap-1.5">
        {Array.from({ length: 20 }, (_, i) => i + 1).map((n) => (
          <Key key={n} label={`${mult === 2 ? 'D' : mult === 3 ? 'T' : ''}${n}`} onPress={() => hit({ s: n, m: mult })} className={cx(h, 'font-display text-2xl font-semibold', mult === 2 ? 'bg-oche-500/15' : mult === 3 ? 'bg-flight-500/15' : 'bg-board-800')}>{mult > 1 ? (mult === 2 ? 'D' : 'T') : ''}{n}</Key>
        ))}
        <Key label="25" onPress={() => hit({ s: 25, m: 1 })} className={cx(h, 'bg-board-800 font-display text-xl')}>25</Key>
        <Key label="BULL" onPress={() => hit({ s: 25, m: 2 })} className={cx(h, 'bg-flight-500/25 font-display text-xl text-flight-400')}>BULL</Key>
        <Key label="MISS" onPress={() => hit({ s: 0, m: 1 })} className={cx(h, 'bg-board-800 font-display text-xl text-white/60')}>MISS</Key>
        {extra}
      </div>
    </div>
  );
}

function Live({ s, m, st, back }: { s: TournamentStore; m: Match; st: MatchState; back: string }) {
  const [mode, setModeState] = useState<Mode>(() => (localStorage.getItem(MODE_KEY) as Mode) || 'total');
  const setMode = (v: Mode) => { setModeState(v); try { localStorage.setItem(MODE_KEY, v); } catch { /* ignore */ } };
  const [entry, setEntry] = useState('');
  const [darts, setDarts] = useState<Dart[]>([]);
  const [prompt, setPrompt] = useState<null | { kind: 'checkout' | 'doubles'; total: number }>(null);
  const [history, setHistory] = useState(false);
  const [editing, setEditing] = useState<Visit | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const flashT = useRef<number>();
  const rule = s.cfg.outRule;
  const thrower = st.currentThrower!;
  const rem = st.currentLeg!.remaining[thrower];
  const needIn = !st.currentLeg!.opened[thrower]; // double-in: hasn't started scoring yet
  const legNo = st.currentLeg!.legNo;
  const last = s.lastVisit(m.id);
  const lastScored = last ? st.legs.flatMap((l) => l.visits).find((v) => v.visit.id === last.id) : undefined;

  useEffect(() => { setDarts([]); setEntry(''); }, [thrower, legNo]);

  const showFlash = (t: string, ms: number) => { clearTimeout(flashT.current); setFlash(t); flashT.current = window.setTimeout(() => setFlash(null), ms); };

  // Instant: the store updates local state synchronously; saving happens in the background.
  const submit = (input: Parameters<TournamentStore['addVisit']>[1]) => {
    try {
      const r = s.addVisit(m.id, input);
      setEntry(''); setDarts([]); setPrompt(null);
      if (r.checkout) showFlash('GAME SHOT', 900);
      else if (r.bust) showFlash('BUST', 600);
      else if (r.scored === 180) showFlash('180!', 900);
    } catch (e: any) { toastErr(e.message); }
  };

  const needsDoublePrompt = (before: number, after: number, bust: boolean) =>
    rule !== 'straight' && (canFinishOneDart(before, rule) || (!bust && after > 0 && canFinishOneDart(after, rule) && minDartsToFinish(before, rule) <= 3));

  const submitTotal = (t: number) => {
    if (!Number.isInteger(t) || t < 0 || t > 180 || IMPOSSIBLE_VISITS.has(t)) { setEntry(''); return toastErr(`${t} isn't a possible score`); }
    if (t === rem && minDartsToFinish(rem, rule) <= 3) return setPrompt({ kind: 'checkout', total: t });
    const r = evalVisit(rem, { darts: null, total: t, darts_used: 3, dbl_attempts: 0 }, rule, needIn);
    if (r.error) { setEntry(''); return toastErr(r.error); }
    if (!needIn && needsDoublePrompt(rem, r.after, r.bust)) return setPrompt({ kind: 'doubles', total: t });
    submit({ darts: null, total: t });
  };

  const addDart = (d: Dart) => {
    const next = [...darts, d];
    const r = evalVisit(rem, { darts: next, total: 0, darts_used: 3, dbl_attempts: 0 }, rule, needIn);
    if (r.bust || r.checkout || next.length === 3) submit({ darts: next });
    else setDarts(next);
  };

  const confirm = useConfirm();
  const undo = async () => {
    if (mode === 'darts' && darts.length) return setDarts(darts.slice(0, -1));
    if (mode === 'total' && entry) return setEntry((e) => e.slice(0, -1));
    if (!last) {
      if (await confirm({ title: 'Undo the bull-up?', body: 'Go back to the bull-up screen for this match.', confirm: 'Undo bull-up' })) s.undoVisit(m.id);
      return;
    }
    s.undoVisit(m.id);
  };
  const typeDigit = (k: string) => setEntry((e) => (e + k).replace(/^0+(?=\d)/, '').slice(0, 3));

  // physical keyboard (laptops / tablets with keyboards)
  const keyRef = useRef<(e: KeyboardEvent) => void>();
  keyRef.current = (e: KeyboardEvent) => {
    if (mode !== 'total' || prompt || history || editing || (e.target as HTMLElement)?.tagName === 'INPUT') return;
    if (/^\d$/.test(e.key)) typeDigit(e.key);
    else if (e.key === 'Backspace') undo();
    else if (e.key === 'Enter' && entry) submitTotal(parseInt(entry, 10));
  };
  useEffect(() => { const h = (e: KeyboardEvent) => keyRef.current?.(e); window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, []);

  const running = darts.reduce((a, d) => a + dartValue(d), 0);

  return (
    <div className="flex h-[100dvh] flex-col bg-board-950">
      <div className="flex items-center gap-2 px-3 pt-2">
        <BackLink to={back} className="px-1 text-2xl text-white/60" />
        <div className="flex-1 text-center text-xs uppercase tracking-widest text-white/45">
          {stageText(s, m)} · Leg {legNo} · First to {st.legsToWin}{m.board ? ` · Board ${m.board}` : ''}
        </div>
        <SyncBadge s={s} />
        <button onClick={() => setHistory(true)} className="rounded-lg bg-board-800 px-2.5 py-1 text-xs text-white/70">Visits</button>
      </div>

      <div className="grid grid-cols-2 gap-2 px-2 pt-2">
        <PlayerPanel s={s} m={m} st={st} pid={m.player1_id!} />
        <PlayerPanel s={s} m={m} st={st} pid={m.player2_id!} />
      </div>

      <div className="flex items-center gap-2 px-3 py-1.5">
        {lastScored ? (
          <button onClick={() => setEditing(last)} className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg bg-board-900 px-2.5 py-1.5 text-left text-xs">
            <span className="text-white/40">Last:</span>
            <span className="truncate">{s.name(last.player_id)}</span>
            <b className={cx('font-display text-base', lastScored.bust && 'text-flight-400', lastScored.checkout && 'text-oche-400')}>{lastScored.bust ? 'BUST' : lastScored.scored}</b>
            <span className="ml-auto text-amber-300">✎ Fix</span>
          </button>
        ) : <span className="flex-1 text-sm text-white/50"><b className="text-white">{s.name(thrower)}</b> to throw</span>}
        <div className="w-36"><Segmented value={mode} onChange={setMode} options={[{ value: 'total', label: 'Total' }, { value: 'darts', label: 'Darts' }]} /></div>
      </div>

      {mode === 'total' ? (
        <div className="flex flex-1 flex-col px-2 safe-bottom">
          <div className={cx('relative mb-1.5 flex h-14 items-center rounded-2xl bg-board-900 font-display text-5xl font-bold tabular', entry ? 'justify-start pl-5' : 'justify-center')}>
            {entry || <span className="text-2xl text-white/25">{s.name(thrower)} to throw</span>}
            {entry && <LeftPreview rem={rem} typed={parseInt(entry, 10)} rule={rule} needIn={needIn} />}
          </div>
          <div className="mb-1.5 grid grid-cols-5 gap-1.5">
            {[0, 26, 41, 45, 60, 81, 85, 100, 140, 180].map((q) => (
              <Key key={q} label={q === 0 ? 'No score' : String(q)} onPress={() => submitTotal(q)} className="bg-board-800 py-2 font-display text-lg font-semibold">{q === 0 ? 'NO' : q}</Key>
            ))}
          </div>
          <div className="grid flex-1 grid-cols-3 gap-1.5">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((k) => (
              <Key key={k} label={k} onPress={() => typeDigit(k)} className="bg-board-800 font-display text-3xl font-semibold">{k}</Key>
            ))}
            <Key label="Undo" onPress={undo} className="bg-board-800 text-sm font-semibold text-amber-300">{entry ? '⌫' : 'Undo'}</Key>
            <Key label="0" onPress={() => typeDigit('0')} className="bg-board-800 font-display text-3xl font-semibold">0</Key>
            <Key label="Enter" disabled={!entry} onPress={() => entry && submitTotal(parseInt(entry, 10))} className="bg-oche-500 font-display text-2xl font-bold text-board-950">Enter</Key>
          </div>
        </div>
      ) : (
        <div className="flex flex-1 flex-col px-2 safe-bottom">
          <div className="mb-1.5 grid grid-cols-4 gap-1.5">
            {[0, 1, 2].map((i) => (
              <div key={i} className={cx('flex h-11 items-center justify-center rounded-xl font-display text-xl font-bold', darts[i] ? 'bg-board-700' : 'border border-dashed border-white/10 text-white/20')}>{darts[i] ? dartLabel(darts[i]) : `Dart ${i + 1}`}</div>
            ))}
            <div className="flex h-11 items-center justify-center rounded-xl bg-board-900 font-display text-2xl font-bold text-oche-400 tabular">{rem - running}</div>
          </div>
          <DartPad onDart={addDart} extra={<Key label="Undo" onPress={undo} className="col-span-2 bg-board-800 text-sm font-semibold text-amber-300">{darts.length ? 'Delete dart' : 'Undo visit'}</Key>} />
        </div>
      )}

      {flash && (
        <div className="pointer-events-none fixed inset-x-0 top-1/3 z-40 flex justify-center">
          <div className={cx('animate-pop rounded-3xl px-8 py-5 text-center font-display text-5xl font-extrabold shadow-2xl', flash === 'BUST' ? 'bg-flight-500' : 'bg-oche-500 text-board-950')}>{flash}</div>
        </div>
      )}

      <Modal open={prompt?.kind === 'checkout'} onClose={() => setPrompt(null)} title={`Checkout ${prompt?.total}?`}>
        {prompt?.kind === 'checkout' && <CheckoutPrompt rem={rem} rule={rule} onBust={() => submit({ darts: null, total: prompt.total, bust: true, dbl_attempts: maxDoubleAttempts(rem, rule) })}
          onConfirm={(used, att) => submit({ darts: null, total: prompt.total, darts_used: used, dbl_attempts: att })} />}
      </Modal>
      <Modal open={prompt?.kind === 'doubles'} onClose={() => setPrompt(null)} title="Darts at a double?">
        {prompt?.kind === 'doubles' && (
          <>
            <p className="mb-3 text-sm text-white/50">For checkout %. {prompt.total} scored from {rem}.</p>
            <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${maxDoubleAttempts(rem, rule) + 1}, 1fr)` }}>
              {Array.from({ length: maxDoubleAttempts(rem, rule) + 1 }, (_, n) => n).map((n) => <Key key={n} label={`${n} at double`} onPress={() => submit({ darts: null, total: prompt.total, dbl_attempts: n })} className="bg-board-700 py-5 font-display text-3xl font-bold">{n}</Key>)}
            </div>
          </>
        )}
      </Modal>
      <Modal open={history} onClose={() => setHistory(false)} title="Visits"><History s={s} m={m} st={st} /></Modal>
      <Modal open={!!editing} onClose={() => setEditing(null)} title="Correct visit">{editing && <EditVisit s={s} v={editing} onDone={() => setEditing(null)} />}</Modal>
    </div>
  );
}
function CheckoutPrompt({ rem, rule, onConfirm, onBust }: { rem: number; rule: 'double' | 'straight' | 'master'; onConfirm: (used: number, attempts: number) => void; onBust: () => void }) {
  const min = minDartsToFinish(rem, rule);
  const [used, setUsed] = useState(min);
  const maxAtt = maxDoubleAttempts(rem, rule, used);
  const [att, setAtt] = useState(1);
  const attempts = Math.min(att, maxAtt);
  const usedOptions = [1, 2, 3].filter((n) => n >= min);
  const attOptions = Array.from({ length: maxAtt }, (_, i) => i + 1);
  return (
    <div className="space-y-4">
      {usedOptions.length > 1 ? (
        <div>
          <div className="mb-1 text-xs uppercase tracking-wide text-white/50">Darts used</div>
          <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${usedOptions.length}, 1fr)` }}>
            {usedOptions.map((n) => <Button key={n} variant={used === n ? 'primary' : 'secondary'} className="py-3 font-display text-2xl" onClick={() => setUsed(n)}>{n}</Button>)}
          </div>
        </div>
      ) : <p className="text-sm text-white/50">{rem} needs all 3 darts.</p>}
      {rule !== 'straight' && attOptions.length > 1 && (
        <div>
          <div className="mb-1 text-xs uppercase tracking-wide text-white/50">Darts at a double (incl. the winner)</div>
          <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${attOptions.length}, 1fr)` }}>
            {attOptions.map((n) => <Button key={n} variant={attempts === n ? 'primary' : 'secondary'} className="py-3 font-display text-2xl" onClick={() => setAtt(n)}>{n}</Button>)}
          </div>
        </div>
      )}
      <Button variant="primary" className="w-full py-4 font-display text-2xl" onClick={() => onConfirm(used, rule === 'straight' ? 1 : Math.max(1, attempts))}>Game shot ✓</Button>
      <Button variant="danger" className="w-full" onClick={onBust}>No – it was a bust</Button>
    </div>
  );
}

// ------------------------------------------------------------------ history & correction
function History({ s, m, st, canEdit = true }: { s: TournamentStore; m: Match; st: MatchState; canEdit?: boolean }) {
  const kiosk = useContext(KioskCtx);
  const [edit, setEdit] = useState<Visit | null>(null);
  const confirm = useConfirm();
  return (
    <div className="space-y-4">
      {[...st.legs].reverse().map((leg) => (
        <div key={leg.legNo}>
          <div className="mb-1 flex justify-between text-xs uppercase tracking-wide text-white/45">
            <span>Leg {leg.legNo} · {s.name(leg.starter)} threw first</span>
            {leg.winner && <span className="text-oche-400">Won by {s.name(leg.winner)}</span>}
          </div>
          <div className="grid grid-cols-2 gap-x-2 gap-y-1">
            {leg.visits.map((v) => (
              <button key={v.visit.id} disabled={!canEdit} onClick={() => setEdit(v.visit)}
                className={cx('flex items-center justify-between rounded-lg bg-board-800 px-2 py-1.5 text-left text-sm hover:bg-white/10', v.visit.player_id === m.player1_id ? 'col-start-1' : 'col-start-2')}>
                <span className={cx('font-display text-lg font-bold tabular', v.bust && 'text-flight-400', v.checkout && 'text-oche-400', v.scored >= 100 && !v.checkout && 'text-amber-300')}>{v.bust ? 'BUST' : v.scored}</span>
                <span className="truncate px-1 text-[11px] text-white/40">{v.visit.darts ? v.visit.darts.map(dartLabel).join(' ') : ''}</span>
                <span className="font-display text-white/60 tabular">{v.after}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
      {canEdit && <p className="text-xs text-white/40">Tap any visit to correct it. Remaining scores, legs and stats all recalculate.</p>}
      {canEdit && m.status !== 'complete' && !kiosk && (
        <Button variant="ghost" className="w-full text-xs text-white/50" onClick={async () => {
          if (await confirm({ title: 'Hand over marking?', body: 'This phone stops marking so another phone can pick the match up where it is.', confirm: 'Hand over' })) s.releaseMatch(m.id);
        }}>Hand over marking to another phone</Button>
      )}
      <Modal open={!!edit} onClose={() => setEdit(null)} title="Correct visit">{edit && <EditVisit s={s} v={edit} onDone={() => setEdit(null)} />}</Modal>
    </div>
  );
}

function EditVisit({ s, v, onDone }: { s: TournamentStore; v: Visit; onDone: () => void }) {
  const rule = s.cfg.outRule;
  const before = s.remainingBefore(v);
  const [mode, setMode] = useState<Mode>(v.darts ? 'darts' : 'total');
  const [total, setTotal] = useState(String(v.darts ? v.darts.reduce((a, d) => a + dartValue(d), 0) : v.total));
  const [darts, setDarts] = useState<Dart[]>(v.darts ?? []);
  const [used, setUsed] = useState(v.darts_used || 3);
  const [att, setAtt] = useState(v.dbl_attempts || 0);
  const [bust, setBust] = useState(!!v.bust);
  const t = parseInt(total || '0', 10);
  const patch: Partial<Visit> = mode === 'darts'
    ? { darts, total: 0, darts_used: 3, dbl_attempts: 0, bust: false }
    : { darts: null, total: t, darts_used: used, dbl_attempts: att, bust };
  const preview = evalVisit(before, { darts: patch.darts ?? null, total: patch.total ?? 0, darts_used: patch.darts_used ?? 3, dbl_attempts: patch.dbl_attempts ?? 0, bust: patch.bust }, rule, s.needsInBefore(v));
  const incomplete = mode === 'darts' && !preview.bust && !preview.checkout && darts.length < 3;
  const err = incomplete ? 'Enter all 3 darts (use MISS for a miss)' : preview.error;
  const save = () => {
    try { s.editVisit(v.id, patch); onDone(); } catch (e: any) { toastErr(e.message); }
  };
  const addDart = (d: Dart) => setDarts((ds) => {
    if (ds.length >= 3) return ds;
    const next = [...ds, d];
    return next;
  });
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between text-sm">
        <span className="text-white/60">{s.name(v.player_id)} · leg {v.leg_no} · on <b className="text-white">{before}</b></span>
        <div className="w-36"><Segmented value={mode} onChange={setMode} options={[{ value: 'total', label: 'Total' }, { value: 'darts', label: 'Darts' }]} /></div>
      </div>
      {mode === 'total' ? (
        <>
          <input value={total} onChange={(e) => setTotal(e.target.value.replace(/\D/g, '').slice(0, 3))} inputMode="numeric" autoFocus
            className="w-full rounded-xl bg-board-800 py-3 text-center font-display text-5xl font-bold outline-none focus:ring-2 focus:ring-oche-500" />
          {t === before && !bust && (
            <div className="grid grid-cols-2 gap-3 text-sm">
              <label>Darts used<select value={used} onChange={(e) => setUsed(+e.target.value)} className="mt-1 w-full rounded-lg bg-board-800 p-2">{[1, 2, 3].filter((n) => n >= minDartsToFinish(before, rule)).map((n) => <option key={n}>{n}</option>)}</select></label>
              <label>Darts at double<select value={Math.min(att, maxDoubleAttempts(before, rule, used))} onChange={(e) => setAtt(+e.target.value)} className="mt-1 w-full rounded-lg bg-board-800 p-2">{Array.from({ length: maxDoubleAttempts(before, rule, used) }, (_, i) => i + 1).map((n) => <option key={n}>{n}</option>)}</select></label>
            </div>
          )}
          {t !== before && rule !== 'straight' && maxDoubleAttempts(before, rule) > 0 && (
            <label className="block text-sm">Darts at a double<select value={Math.min(att, maxDoubleAttempts(before, rule))} onChange={(e) => setAtt(+e.target.value)} className="mt-1 w-full rounded-lg bg-board-800 p-2">{Array.from({ length: maxDoubleAttempts(before, rule) + 1 }, (_, i) => i).map((n) => <option key={n}>{n}</option>)}</select></label>
          )}
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={bust} onChange={(e) => setBust(e.target.checked)} /> It was a bust</label>
        </>
      ) : (
        <>
          <div className="grid grid-cols-4 gap-1.5">
            {[0, 1, 2].map((i) => (
              <button key={i} onClick={() => setDarts(darts.slice(0, i))} className={cx('flex h-11 items-center justify-center rounded-xl font-display text-xl font-bold', darts[i] ? 'bg-board-700' : 'border border-dashed border-white/10 text-white/20')}>{darts[i] ? dartLabel(darts[i]) : `Dart ${i + 1}`}</button>
            ))}
            <button onClick={() => setDarts([])} className="rounded-xl bg-board-800 text-xs text-amber-300">Clear</button>
          </div>
          <div className="h-[300px]"><DartPad compact onDart={addDart} /></div>
        </>
      )}
      <div className={cx('rounded-xl px-3 py-2 text-sm', err ? 'bg-flight-500/15 text-flight-400' : 'bg-board-800 text-white/70')}>
        {err ?? (preview.bust ? `Bust – stays on ${before}` : preview.checkout ? `Checkout ${preview.scored} in ${preview.darts} dart${preview.darts > 1 ? 's' : ''}` : `${preview.scored} scored – leaves ${preview.after}`)}
      </div>
      <Button variant="primary" className="w-full py-3" disabled={!!err} onClick={save}>Save correction</Button>
    </div>
  );
}

// ------------------------------------------------------------------ summary
function Summary({ s, m, st, back, canEdit }: { s: TournamentStore; m: Match; st: MatchState; back: string; canEdit: boolean }) {
  const confirm = useConfirm();
  const nav = useNavigate();
  const { isAdmin } = useRole(s.id);
  const kiosk = useContext(KioskCtx);
  const [history, setHistory] = useState(false);
  const stats = useMemo(() => computeStats([{ match: m, tournament: s.t }], s.data!.legs, s.visitsOf(m.id), undefined, { includeHandicap: true }), [m, s.data!.legs, s.visitsOf(m.id)]);
  const handicapped = isHandicapMatch(m, s.cfg);
  const p1 = stats.get(m.player1_id!)!, p2 = stats.get(m.player2_id!)!;
  const rows: [string, (x: typeof p1) => string][] = [
    ['3-dart average', (x) => fmt(x.avg)], ['First 9 average', (x) => fmt(x.first9)], ['180s', (x) => String(x.n180)], ['140+', (x) => String(x.n140)],
    ['100+', (x) => String(x.n100)], ['Highest visit', (x) => String(x.highestVisit)], ['Highest checkout', (x) => String(x.highestCheckout || '–')],
    ['Checkout %', (x) => (x.checkoutAttempts ? `${fmt(x.checkoutPct, 1)}% (${x.checkouts}/${x.checkoutAttempts})` : '–')], ['Best leg', (x) => (x.bestLeg ? `${x.bestLeg} darts` : '–')], ['Darts thrown', (x) => String(x.darts)],
  ];
  const next = s.data!.matches.filter((x) => x.status === 'pending' && x.player1_id && x.player2_id && x.id !== m.id).sort((a, b) => a.order_no - b.order_no)[0];
  const downstreamStarted = m.stage !== 'group' && s.data!.matches.some((x) => x.stage === m.stage && x.round_index > m.round_index && x.status !== 'pending' && (x.player1_id === m.winner_id || x.player2_id === m.winner_id));
  const isFinal = m.stage === 'ko' && s.t.status === 'complete' && s.t.winner_id === m.winner_id && m.round === 'F';
  return (
    <div className="board-bg min-h-screen px-4 pb-10 pt-3">
      <div className="flex items-center justify-between">
        <BackLink to={back} className="text-2xl text-white/60" />
        <span className="text-xs uppercase tracking-widest text-white/40">{stageText(s, m)} · Best of {m.best_of}</span>
        <button onClick={() => setHistory(true)} className="rounded-lg bg-board-800 px-2.5 py-1 text-xs text-white/70">Visits</button>
      </div>
      <div className="mx-auto max-w-md text-center">
        {isFinal && <div className="mt-6 text-5xl">🏆</div>}
        <div className="mt-4 text-xs uppercase tracking-[0.3em] text-oche-400">{isFinal ? 'Tournament champion' : 'Winner'}</div>
        <div className="font-display text-5xl font-extrabold">{s.name(m.winner_id)}</div>
        <div className="mt-3 flex items-center justify-center gap-4 font-display text-6xl font-bold tabular">
          <span className={m.winner_id === m.player1_id ? 'text-oche-400' : 'text-white/50'}>{m.p1_legs}</span><span className="text-white/20">–</span>
          <span className={m.winner_id === m.player2_id ? 'text-oche-400' : 'text-white/50'}>{m.p2_legs}</span>
        </div>
        {handicapped && <p className="mt-4 rounded-xl bg-amber-400/10 px-3 py-2 text-sm text-amber-200">Handicap match ({s.name(m.player1_id)} {s.startFor(m.player1_id!)} · {s.name(m.player2_id)} {s.startFor(m.player2_id!)}): the result counts, but these stats aren't added to anyone's player stats or rating.</p>}
        <div className="mt-6 overflow-hidden rounded-2xl border border-white/5 bg-board-900">
          <div className="grid grid-cols-[1fr_auto_1fr] bg-board-800 px-3 py-2 font-semibold">
            <span className="truncate text-left">{s.name(m.player1_id)}</span><span /><span className="truncate text-right">{s.name(m.player2_id)}</span>
          </div>
          {rows.map(([label, f]) => (
            <div key={label} className="grid grid-cols-[1fr_auto_1fr] border-t border-white/5 px-3 py-1.5 text-sm">
              <span className="text-left font-display text-lg tabular">{f(p1)}</span><span className="self-center text-[11px] uppercase text-white/40">{label}</span><span className="text-right font-display text-lg tabular">{f(p2)}</span>
            </div>
          ))}
        </div>
        <div className="mt-4 rounded-2xl border border-white/5 bg-board-900 p-3 text-left">
          <div className="mb-2 text-xs uppercase tracking-wide text-white/45">How each leg went</div>
          <LegChart st={st} name={s.name} start={(pid) => s.startFor(pid)} />
        </div>
        <div className="mt-6 space-y-2">
          {kiosk ? <Button variant="primary" className="w-full py-4 text-lg" onClick={kiosk.done}>Done – ready for the next match</Button> : s.cfg.quick ? <QuickAfter s={s} /> : <>
            {next && <Button variant="primary" className="w-full py-3" onClick={() => nav(`/t/${s.id}/match/${next.id}`)}>Next match: {s.name(next.player1_id)} v {s.name(next.player2_id)}</Button>}
            <Button className="w-full" onClick={() => nav(back)}>Back to {m.stage === 'group' ? 'matches' : 'bracket'}</Button>
          </>}
          {canEdit && !downstreamStarted && (
            <Button variant="ghost" className="w-full text-amber-300" onClick={async () => {
              if (await confirm({ title: 'Undo the winning visit?', body: 'The match reopens so the last visit can be re-entered.', confirm: 'Undo' })) s.undoVisit(m.id);
            }}>Undo last visit</Button>
          )}
          {isAdmin && !downstreamStarted && (
            <Button variant="danger" className="w-full" onClick={async () => {
              if (await confirm({ title: 'Reset this match?', body: 'All visits, the bull-up and the result will be deleted.', confirm: 'Reset', danger: true })) s.resetMatch(m.id);
            }}>Reset match</Button>
          )}
        </div>
      </div>
      <Modal open={history} onClose={() => setHistory(false)} title="Visits"><History s={s} m={m} st={st} canEdit={canEdit} /></Modal>
    </div>
  );
}

function AwardedResult({ s, m, back }: { s: TournamentStore; m: Match; back: string }) {
  const kiosk = useContext(KioskCtx);
  return (
    <div className="board-bg flex min-h-[100dvh] flex-col items-center justify-center px-6 text-center">
      <div className="text-xs uppercase tracking-[0.3em] text-amber-300">{m.result_type === 'void' ? 'Match void' : 'Walkover'}</div>
      <div className="mt-2 font-display text-4xl font-bold">{s.name(m.player1_id)} <span className="text-white/30">v</span> {s.name(m.player2_id)}</div>
      <p className="mt-3 text-white/60">{m.result_type === 'void' ? 'This match was voided by the organiser. It counts for nothing.' : `Awarded to ${s.name(m.winner_id)} by the organiser. It counts in the table, not in stats or ratings.`}</p>
      {kiosk ? <Button className="mt-6" onClick={kiosk.done}>Done</Button> : <Link to={back} className="mt-6 text-oche-400 underline">Back</Link>}
    </div>
  );
}

/** While a total is being typed: what would be left (and a way out), before Enter – for "what do I need?" */
function LeftPreview({ rem, typed, rule, needIn = false }: { rem: number; typed: number; rule: TournamentStore['cfg']['outRule']; needIn?: boolean }) {
  let text: string, tone = 'text-white/60';
  if (!Number.isInteger(typed) || typed > 180 || IMPOSSIBLE_VISITS.has(typed)) { text = 'not possible'; tone = 'text-flight-400'; }
  else {
    const r = evalVisit(rem, { darts: null, total: typed, darts_used: 3, dbl_attempts: 0 }, rule, needIn);
    if (needIn && typed === 0) { text = 'no double yet'; tone = 'text-amber-300'; }
    else if (r.error) { text = 'not possible'; tone = 'text-flight-400'; }
    else if (r.bust) { text = 'bust'; tone = 'text-flight-400'; }
    else if (r.after === 0) { text = 'game shot'; tone = 'text-oche-400'; }
    else {
      const route = checkoutRoute(r.after, rule);
      text = `${r.after} left${route ? ` · ${route.map(dartLabel).join(' ')}` : ''}`;
    }
  }
  return <span data-testid="left-preview" className={cx('absolute right-3 top-1/2 max-w-[58%] -translate-y-1/2 truncate text-right font-sans text-sm font-semibold', tone)}>{text}</span>;
}

/** After a one-off game: rematch (the other player throws first), a new game, or home. */
function QuickAfter({ s }: { s: TournamentStore }) {
  const nav = useNavigate();
  const rematch = useRematch(s.id);
  return (
    <>
      <Button variant="primary" className="w-full py-3" onClick={rematch}>Rematch</Button>
      <div className="grid grid-cols-2 gap-2">
        <Button onClick={() => nav('/quick')}>New game</Button>
        <Button onClick={() => nav('/')}>Home</Button>
      </div>
    </>
  );
}
