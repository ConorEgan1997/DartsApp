// Board iPad mode: a tablet that stays at one board and does all the scoring for it.
//  - pair once: …/#/board/CODE/3 (QR in the command centre) joins and locks this device to Board 3
//  - shows only its board: waiting → called match (with the marker's name) → bull-up → scoring → result → waiting
//  - claims the marking of its board's matches automatically and keeps the screen awake
//  - the admin PIN unlocks it
import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { backend, memberships } from '../lib/backend';
import { kiosk } from '../lib/kiosk';
import { useRole, useTournament, type TournamentStore } from '../lib/store';
import { koRound, roundLabel } from '../lib/tournament';
import type { Match } from '../lib/types';
import { KioskCtx, ScorerInner, useWakeLock } from './Scorer';
import { Button, Input, Modal, Spinner, toastErr } from '../components/ui';
import { Logo } from '../components/Logo';
import { SyncBadge } from '../components/SyncBadge';

const NAME_KEY = 'oche-marker-name';

/** Pairing link: join the tournament on this device, remember the board, open the kiosk. */
export function BoardPair() {
  const { code = '', board = '' } = useParams();
  const nav = useNavigate();
  const [err, setErr] = useState('');
  useEffect(() => {
    (async () => {
      try {
        await backend.init();
        const m = await backend.join(code.trim().toUpperCase());
        memberships.save(m);
        kiosk.set({ tid: m.id, code: m.code, board });
        nav(kiosk.path({ tid: m.id, board }), { replace: true });
      } catch (e: any) { setErr(e.message); }
    })();
  }, [code, board]);
  if (!err) return <Spinner />;
  return (
    <div className="board-bg flex min-h-screen flex-col items-center justify-center p-6 text-center">
      <p className="text-xl text-flight-400">{err}</p>
      <Link to="/" className="mt-4 text-oche-400 underline">Go to the home page</Link>
    </div>
  );
}

/** While this device is a paired board iPad, every other screen sends it back to its board. */
export function KioskGuard() {
  const loc = useLocation();
  const nav = useNavigate();
  useEffect(() => {
    const k = kiosk.get();
    if (!k) return;
    const home = kiosk.path(k);
    if (loc.pathname !== home && !loc.pathname.startsWith('/board/')) nav(home, { replace: true });
  }, [loc.pathname]);
  return null;
}

/** The match that belongs on this board right now: the live one, else the one called to it. */
export function boardMatch(ms: Match[], board: string) {
  const live = ms.find((m) => m.board === board && m.status === 'live' && m.player1_id && m.player2_id);
  if (live) return live;
  return ms.filter((m) => m.board === board && m.status === 'pending' && m.player1_id && m.player2_id).sort((a, b) => a.order_no - b.order_no)[0];
}

export default function Kiosk() {
  const { id = '', board: rawBoard = '' } = useParams();
  const board = decodeURIComponent(rawBoard);
  const s = useTournament(id);
  const { canScore } = useRole(id);
  const nav = useNavigate();
  useWakeLock(true);
  useEffect(() => {
    try { localStorage.setItem(NAME_KEY, `Board ${board}`); } catch { /* ignore */ }
    const k = kiosk.get();
    const code = memberships.get(id)?.code ?? k?.code ?? '';
    if (!k || k.tid !== id || k.board !== board) kiosk.set({ tid: id, code, board });
  }, [id, board]);
  useEffect(() => { if (!canScore) { kiosk.clear(); nav('/'); } }, [canScore]);

  // the match on screen sticks until its result has been seen ("Done"), even after the next one is called
  const [shown, setShown] = useState<string | null>(null);
  const ms = s.data?.matches ?? [];
  const current = useMemo(() => boardMatch(ms, board), [s.version, board]);
  const shownMatch = shown ? ms.find((m) => m.id === shown) : undefined;
  useEffect(() => {
    if (shown && (!shownMatch || (shownMatch.status === 'pending' && shownMatch.board !== board))) setShown(null); // skipped / moved / deleted
    else if (!shown && current) setShown(current.id);
  }, [shown, shownMatch?.status, shownMatch?.board, current?.id]);
  const done = () => {
    if (shownMatch && s.isMarker(shownMatch)) s.releaseMatch(shownMatch.id);
    setShown(null);
  };
  // a finished match goes back to the waiting screen by itself after 2 minutes
  const finished = shownMatch && shownMatch.status === 'complete';
  useEffect(() => {
    if (!finished) return;
    const t = setTimeout(done, 120_000);
    return () => clearTimeout(t);
  }, [finished, shown]);

  if (!canScore) return null;
  if (s.loading) return <Spinner />;
  if (!s.data) return <div className="p-6 text-center text-flight-400">{s.error ?? 'Not found'}</div>;
  if (shownMatch) return <KioskCtx.Provider value={{ board, done }}><ScorerInner s={s} m={shownMatch} /></KioskCtx.Provider>;
  return <Waiting s={s} board={board} />;
}

function Waiting({ s, board }: { s: TournamentStore; board: string }) {
  const [unlock, setUnlock] = useState(false);
  const out = s.cfg.boardsOut?.includes(board);
  const queued = s.data!.matches.filter((m) => m.status === 'pending' && !m.board && m.player1_id && m.player2_id)
    .sort((a, b) => (a.stage === 'group' ? 0 : 1) - (b.stage === 'group' ? 0 : 1) || koRound(a) - koRound(b) || a.order_no - b.order_no);
  const stage = (m: Match) => (m.stage === 'group' ? s.data!.groups.find((g) => g.id === m.group_id)?.name : (m.stage === 'plate' ? 'Plate ' : '') + roundLabel(m.round));
  return (
    <div className="board-bg flex min-h-[100dvh] flex-col px-6 py-5">
      <div className="flex items-center gap-3">
        <Logo size={30} />
        <div className="min-w-0 flex-1 truncate text-white/60">{s.t.name}</div>
        <SyncBadge s={s} />
        <button onClick={() => setUnlock(true)} className="rounded-lg bg-board-800 px-3 py-1.5 text-sm text-white/60" aria-label="Unlock">🔒 Admin</button>
      </div>
      <div className="flex flex-1 flex-col items-center justify-center text-center">
        <div className="text-sm uppercase tracking-[0.4em] text-white/45">Board</div>
        <div className="font-display text-[min(40vw,14rem)] font-extrabold leading-none text-oche-400" data-testid="kiosk-board">{board}</div>
        {out ? <div className="mt-4 text-2xl text-amber-300">Out of use</div>
          : s.t.status === 'complete' ? <div className="mt-4 text-2xl text-white/70">Tournament finished – thanks for playing!</div>
          : <div className="mt-4 text-2xl text-white/70">Waiting for the next match…</div>}
        {!out && !s.cfg.autoCall && queued.length > 0 && (
          <p className="mt-3 max-w-md text-white/45">The organiser calls matches to this board from the command centre.</p>
        )}
        {!out && queued.length > 0 && (
          <div className="mt-8 w-full max-w-md text-left">
            <div className="mb-2 text-xs uppercase tracking-widest text-white/40">Coming up</div>
            {queued.slice(0, 3).map((m) => (
              <div key={m.id} className="flex justify-between border-t border-white/5 py-2 text-lg">
                <span className="truncate">{s.name(m.player1_id)} v {s.name(m.player2_id)}</span>
                <span className="shrink-0 pl-3 text-sm text-white/40">{stage(m)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      <Modal open={unlock} onClose={() => setUnlock(false)} title={`Unlock Board ${board}`}><Unlock s={s} board={board} /></Modal>
    </div>
  );
}

function Unlock({ s, board }: { s: TournamentStore; board: string }) {
  const nav = useNavigate();
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const code = memberships.get(s.id)?.code ?? kiosk.get()?.code ?? s.t.code;
      const m = await backend.join(code, pin);
      if (m.role !== 'admin') throw new Error('Wrong admin PIN');
      memberships.save(m);
      kiosk.clear();
      nav(`/t/${s.id}`, { replace: true });
    } catch (e: any) { toastErr(e.message); }
    setBusy(false);
  };
  return (
    <div className="space-y-3">
      <p className="text-sm text-white/60">Enter the admin PIN to take this iPad off Board {board}. It will open the full app.</p>
      <Input type="password" inputMode="numeric" autoFocus value={pin} onChange={(e) => setPin(e.target.value)} placeholder="Admin PIN" onKeyDown={(e) => e.key === 'Enter' && pin && go()} />
      <Button variant="primary" className="w-full" disabled={!pin || busy} onClick={go}>Unlock</Button>
    </div>
  );
}
