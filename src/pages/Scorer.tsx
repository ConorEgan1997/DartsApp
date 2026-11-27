import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useRole, useTournament, type TournamentStore } from '../lib/store';
import { canFinishOneDart, checkoutRoute, dartLabel, evalVisit, IMPOSSIBLE_VISITS, minDartsToFinish, type MatchState } from '../lib/scoring';
import { computeStats, fmt, matchPlayerStats } from '../lib/stats';
import { roundLabel } from '../lib/tournament';
import type { Dart, Match, Visit } from '../lib/types';
import { Button, Modal, Segmented, Spinner, cx, toastErr, useConfirm } from '../components/ui';

type Mode = 'total' | 'darts';
const MODE_KEY = 'oche-entry-mode';

function useWakeLock(active: boolean) {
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

export default function Scorer() {
  const { id = '', mid = '' } = useParams();
  const s = useTournament(id);
  const { canScore } = useRole(id);
  const nav = useNavigate();
  const m = s.data?.matches.find((x) => x.id === mid);
  useWakeLock(!!m && m.status === 'live');
  if (!canScore) { nav('/'); return null; }
  if (s.loading) return <Spinner />;
  if (!m || !s.data) return <div className="p-6 text-center">Match not found. <Link className="text-oche-400" to={`/t/${id}/matches`}>Back</Link></div>;
  if (!m.player1_id || !m.player2_id) return <div className="p-6 text-center">Players for this match aren't decided yet. <Link className="text-oche-400" to={`/t/${id}/knockout`}>Back</Link></div>;
  return <ScorerInner s={s} m={m} />;
}

function stageText(s: TournamentStore, m: Match) {
  if (m.stage === 'group') return s.data!.groups.find((g) => g.id === m.group_id)?.name ?? 'Group';
  return (m.stage === 'plate' ? 'Plate ' : '') + roundLabel(m.round);
}

function ScorerInner({ s, m }: { s: TournamentStore; m: Match }) {
  const st = s.state(m);
  const back = `/t/${s.id}/${m.stage === 'group' ? 'matches' : 'knockout'}`;
  if (st.needsBullUp) return <BullUp s={s} m={m} back={back} />;
  if (st.needsDecidingBullUp) return <BullUp s={s} m={m} back={back} deciding legNo={st.legs.length + 1} />;
  if (st.complete) return <Summary s={s} m={m} st={st} back={back} />;
  return <Live s={s} m={m} st={st} back={back} />;
}

// ------------------------------------------------------------------ bull-up
function BullUp({ s, m, back, deciding, legNo }: { s: TournamentStore; m: Match; back: string; deciding?: boolean; legNo?: number }) {
  const { isAdmin } = useRole(s.id);
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const pick = async (pid: string) => {
    setBusy(true);
    try { deciding ? await s.decidingBullUp(m.id, legNo!, pid) : await s.bullUp(m.id, pid); } catch { /* toasted */ }
    setBusy(false);
  };
  return (
    <div className="board-bg flex min-h-screen flex-col px-5 pb-8 pt-4">
      <div className="flex items-center justify-between">
        <Link to={back} className="text-2xl text-white/60">‹</Link>
        <span className="text-xs uppercase tracking-widest text-white/40">{stageText(s, m)} · Best of {m.best_of}{m.board ? ` · Board ${m.board}` : ''}</span>
        <span className="w-6" />
      </div>
      <div className="flex flex-1 flex-col items-center justify-center text-center">
        <div className="mb-2 text-xs uppercase tracking-[0.35em] text-oche-400">{deciding ? `Deciding leg ${legNo}` : 'Match'}</div>
        <div className="font-display text-4xl font-bold leading-tight">{s.name(m.player1_id)} <span className="text-white/30">vs</span> {s.name(m.player2_id)}</div>
        {deciding && <div className="mt-1 font-display text-2xl text-white/60">{m.p1_legs} – {m.p2_legs}</div>}
        <div className="my-10 flex h-28 w-28 items-center justify-center rounded-full border-4 border-flight-500 bg-board-900">
          <div className="h-10 w-10 rounded-full border-4 border-oche-500 bg-flight-500" />
        </div>
        <h2 className="font-display text-3xl font-bold">Who won the bull-up?</h2>
        <p className="mb-6 text-sm text-white/50">The winner throws first{deciding ? ' in the deciding leg' : ''}.</p>
        <div className="grid w-full max-w-md grid-cols-2 gap-3">
          {[m.player1_id!, m.player2_id!].map((pid) => (
            <button key={pid} disabled={busy} onClick={() => pick(pid)}
              className="rounded-2xl border-2 border-oche-500/50 bg-oche-500/10 px-3 py-8 font-display text-3xl font-bold active:scale-95 active:bg-oche-500 active:text-board-950">
              {s.name(pid)}
            </button>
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
  const route = active ? checkoutRoute(rem, s.cfg.outRule) : null;
  return (
    <div className={cx('relative flex flex-col items-center rounded-2xl border-2 px-2 pb-2 pt-2 transition', active ? 'border-oche-500 bg-oche-500/10' : 'border-transparent bg-board-900')}>
      <div className="flex w-full items-center justify-center gap-1.5">
        {active && <span className="h-2 w-2 animate-pulse rounded-full bg-oche-400" />}
        <span className="truncate font-semibold">{s.name(pid)}</span>
        {leg.starter === pid && <span title="Started this leg" className="text-[10px] text-white/40">●</span>}
      </div>
      <div className={cx('font-display font-extrabold leading-none tabular', active ? 'text-white' : 'text-white/60', rem >= 100 ? 'text-[4.5rem]' : 'text-[5rem]')}>{rem}</div>
      <div className="mt-0.5 h-5 text-sm font-semibold text-oche-400">{route ? route.map(dartLabel).join(' ') : ''}</div>
      <div className="mt-1 grid w-full grid-cols-3 text-center text-[11px] text-white/45">
        <div><div className="font-display text-xl font-bold text-white">{st.legsWon[pid]}</div>legs</div>
        <div><div className="font-display text-xl text-white/90 tabular">{fmt(ms.avg, 1)}</div>avg</div>
        <div><div className="font-display text-xl text-white/90 tabular">{last ? (last.bust ? 'B' : last.scored) : '–'}</div>last</div>
      </div>
    </div>
  );
}

function Live({ s, m, st, back }: { s: TournamentStore; m: Match; st: MatchState; back: string }) {
  const [mode, setModeState] = useState<Mode>(() => (localStorage.getItem(MODE_KEY) as Mode) || 'total');
  const setMode = (v: Mode) => { setModeState(v); localStorage.setItem(MODE_KEY, v); };
  const [entry, setEntry] = useState('');
  const [darts, setDarts] = useState<Dart[]>([]);
  const [mult, setMult] = useState<1 | 2 | 3>(1);
  const [prompt, setPrompt] = useState<null | { kind: 'checkout' | 'doubles'; total: number }>(null);
  const [history, setHistory] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const rule = s.cfg.outRule;
  const thrower = st.currentThrower!;
  const rem = st.currentLeg!.remaining[thrower];
  const legNo = st.currentLeg!.legNo;

  useEffect(() => { setDarts([]); setEntry(''); setMult(1); }, [thrower, legNo]);

  const submit = async (input: Parameters<TournamentStore['addVisit']>[1]) => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await s.addVisit(m.id, input);
      setEntry(''); setDarts([]); setMult(1); setPrompt(null);
      if (r.checkout) { setFlash('GAME SHOT'); setTimeout(() => setFlash(null), 1300); }
      else if (r.bust) { setFlash('BUST'); setTimeout(() => setFlash(null), 900); }
      else if (r.scored === 180) { setFlash('ONE HUNDRED AND EIGHTY!'); setTimeout(() => setFlash(null), 1500); }
    } catch { /* toasted */ }
    setBusy(false);
  };

  const needsDoublePrompt = (before: number, after: number, bust: boolean) =>
    rule !== 'straight' && (canFinishOneDart(before, rule) || (!bust && after > 0 && canFinishOneDart(after, rule) && minDartsToFinish(before, rule) <= 3));

  const submitTotal = (t: number) => {
    if (!Number.isInteger(t) || t < 0 || t > 180 || IMPOSSIBLE_VISITS.has(t)) return toastErr(`${t} isn't a possible score`);
    if (t === rem && minDartsToFinish(rem, rule) <= 3) return setPrompt({ kind: 'checkout', total: t });
    const r = evalVisit(rem, { darts: null, total: t, darts_used: 3, dbl_attempts: 0 }, rule);
    if (needsDoublePrompt(rem, r.after, r.bust)) return setPrompt({ kind: 'doubles', total: t });
    submit({ darts: null, total: t });
  };

  const addDart = (d: Dart) => {
    const next = [...darts, d];
    setMult(1);
    const r = evalVisit(rem, { darts: next, total: 0, darts_used: 3, dbl_attempts: 0 }, rule);
    if (r.bust || r.checkout || next.length === 3) { setDarts(next); submit({ darts: next }); }
    else setDarts(next);
  };

  const confirm = useConfirm();
  const undo = async () => {
    if (mode === 'darts' && darts.length) return setDarts(darts.slice(0, -1));
    if (mode === 'total' && entry) return setEntry('');
    const last = [...s.data!.visits].filter((v) => v.match_id === m.id).sort((a, b) => b.leg_no - a.leg_no || b.seq - a.seq)[0];
    if (!last) {
      if (await confirm({ title: 'Undo the bull-up?', body: 'Go back to the bull-up screen for this match.', confirm: 'Undo bull-up' })) s.undoVisit(m.id);
      return;
    }
    s.undoVisit(m.id);
  };

  const running = darts.reduce((a, d) => a + (d.s ? d.s * d.m : 0), 0);
  const legsToWin = st.legsToWin;

  return (
    <div className="flex h-[100dvh] flex-col bg-board-950">
      <div className="flex items-center gap-2 px-3 pt-2">
        <Link to={back} className="px-1 text-2xl text-white/60" aria-label="Back">‹</Link>
        <div className="flex-1 text-center text-xs uppercase tracking-widest text-white/45">
          {stageText(s, m)} · Leg {legNo} · First to {legsToWin}{m.board ? ` · Board ${m.board}` : ''}
        </div>
        <button onClick={() => setHistory(true)} className="rounded-lg bg-board-800 px-2.5 py-1 text-xs text-white/70">Visits</button>
      </div>

      <div className="grid grid-cols-2 gap-2 px-2 pt-2">
        <PlayerPanel s={s} m={m} st={st} pid={m.player1_id!} />
        <PlayerPanel s={s} m={m} st={st} pid={m.player2_id!} />
      </div>

      <div className="flex items-center justify-between px-4 py-2">
        <span className="text-sm text-white/50"><b className="text-white">{s.name(thrower)}</b> to throw</span>
        <div className="w-40"><Segmented value={mode} onChange={setMode} options={[{ value: 'total', label: 'Total' }, { value: 'darts', label: 'Darts' }]} /></div>
      </div>

      {mode === 'total' ? (
        <div className="flex flex-1 flex-col px-2 safe-bottom">
          <div className="mb-2 flex h-16 items-center justify-center rounded-2xl bg-board-900 font-display text-5xl font-bold tabular">
            {entry || <span className="text-white/20">Score</span>}
          </div>
          <div className="no-scrollbar mb-2 flex gap-1.5 overflow-x-auto">
            {[0, 26, 41, 45, 60, 81, 85, 100, 140, 180].map((q) => (
              <button key={q} disabled={busy} onClick={() => submitTotal(q)} className="min-w-[3.25rem] flex-1 rounded-xl bg-board-800 py-2.5 font-display text-lg font-semibold active:bg-oche-600">{q === 0 ? 'No sc.' : q}</button>
            ))}
          </div>
          <div className="grid flex-1 grid-cols-3 gap-1.5">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((k) => (
              <button key={k} onClick={() => setEntry((e) => (e + k).replace(/^0+(?=\d)/, '').slice(0, 3))} className="rounded-xl bg-board-800 font-display text-3xl font-semibold active:bg-board-600">{k}</button>
            ))}
            <button onClick={undo} className="rounded-xl bg-board-800 text-sm font-semibold text-amber-300 active:bg-board-600">{entry ? 'Clear' : 'Undo'}</button>
            <button onClick={() => setEntry((e) => (e + '0').replace(/^0+(?=\d)/, '').slice(0, 3))} className="rounded-xl bg-board-800 font-display text-3xl font-semibold active:bg-board-600">0</button>
            <button disabled={!entry || busy} onClick={() => submitTotal(parseInt(entry, 10))} className="rounded-xl bg-oche-500 font-display text-2xl font-bold text-board-950 active:bg-oche-400 disabled:opacity-40">Enter</button>
          </div>
        </div>
      ) : (
        <div className="flex flex-1 flex-col px-2 safe-bottom">
          <div className="mb-2 grid grid-cols-4 gap-1.5">
            {[0, 1, 2].map((i) => (
              <div key={i} className={cx('flex h-12 items-center justify-center rounded-xl font-display text-xl font-bold', darts[i] ? 'bg-board-700' : 'border border-dashed border-white/10 text-white/20')}>{darts[i] ? dartLabel(darts[i]) : `Dart ${i + 1}`}</div>
            ))}
            <div className="flex h-12 items-center justify-center rounded-xl bg-board-900 font-display text-2xl font-bold text-oche-400 tabular">{running}</div>
          </div>
          <div className="mb-1.5 grid grid-cols-2 gap-1.5">
            {([2, 3] as const).map((k) => (
              <button key={k} onClick={() => setMult(mult === k ? 1 : k)} className={cx('rounded-xl py-2.5 font-display text-lg font-bold', mult === k ? (k === 2 ? 'bg-oche-500 text-board-950' : 'bg-flight-500 text-white') : 'bg-board-800')}>{k === 2 ? 'DOUBLE' : 'TREBLE'}</button>
            ))}
          </div>
          <div className="grid flex-1 grid-cols-5 gap-1.5">
            {Array.from({ length: 20 }, (_, i) => i + 1).map((n) => (
              <button key={n} disabled={busy} onClick={() => addDart({ s: n, m: mult })} className={cx('rounded-xl font-display text-2xl font-semibold active:bg-board-600', mult === 2 ? 'bg-oche-500/15' : mult === 3 ? 'bg-flight-500/15' : 'bg-board-800')}>{mult > 1 ? (mult === 2 ? 'D' : 'T') : ''}{n}</button>
            ))}
            <button disabled={busy} onClick={() => addDart({ s: 25, m: 1 })} className="rounded-xl bg-board-800 font-display text-xl">25</button>
            <button disabled={busy} onClick={() => addDart({ s: 25, m: 2 })} className="rounded-xl bg-flight-500/25 font-display text-xl text-flight-400">BULL</button>
            <button disabled={busy} onClick={() => addDart({ s: 0, m: 1 })} className="rounded-xl bg-board-800 font-display text-xl text-white/60">MISS</button>
            <button onClick={undo} className="col-span-2 rounded-xl bg-board-800 text-sm font-semibold text-amber-300">{darts.length ? 'Delete dart' : 'Undo visit'}</button>
          </div>
        </div>
      )}

      {flash && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-black/50">
          <div className={cx('animate-pop rounded-3xl px-8 py-6 text-center font-display text-5xl font-extrabold', flash === 'BUST' ? 'bg-flight-500' : 'bg-oche-500 text-board-950')}>{flash}</div>
        </div>
      )}

      <Modal open={prompt?.kind === 'checkout'} onClose={() => setPrompt(null)} title={`Checkout ${prompt?.total}?`}>
        {prompt?.kind === 'checkout' && <CheckoutPrompt rem={rem} rule={rule} onBust={() => submit({ darts: null, total: prompt.total, bust: true, dbl_attempts: canFinishOneDart(rem, rule) ? 3 : 1 })}
          onConfirm={(used, att) => submit({ darts: null, total: prompt.total, darts_used: used, dbl_attempts: att })} />}
      </Modal>
      <Modal open={prompt?.kind === 'doubles'} onClose={() => setPrompt(null)} title="Darts at a double?">
        {prompt?.kind === 'doubles' && (
          <>
            <p className="mb-3 text-sm text-white/50">For checkout percentage. {prompt.total} scored from {rem}.</p>
            <div className="grid grid-cols-4 gap-2">
              {[0, 1, 2, 3].map((n) => <Button key={n} variant={n ? 'secondary' : 'ghost'} className="py-4 font-display text-2xl" onClick={() => submit({ darts: null, total: prompt.total, dbl_attempts: n })}>{n}</Button>)}
            </div>
          </>
        )}
      </Modal>
      <Modal open={history} onClose={() => setHistory(false)} title="Visits"><History s={s} m={m} st={st} /></Modal>
    </div>
  );
}

function CheckoutPrompt({ rem, rule, onConfirm, onBust }: { rem: number; rule: 'double' | 'straight' | 'master'; onConfirm: (used: number, attempts: number) => void; onBust: () => void }) {
  const min = minDartsToFinish(rem, rule);
  const [used, setUsed] = useState(min);
  const [att, setAtt] = useState(1);
  return (
    <div className="space-y-4">
      <div>
        <div className="mb-1 text-xs uppercase tracking-wide text-white/50">Darts used</div>
        <div className="grid grid-cols-3 gap-2">
          {[1, 2, 3].map((n) => <Button key={n} disabled={n < min} variant={used === n ? 'primary' : 'secondary'} className="py-3 font-display text-2xl" onClick={() => { setUsed(n); setAtt((a) => Math.min(a, n)); }}>{n}</Button>)}
        </div>
      </div>
      {rule !== 'straight' && (
        <div>
          <div className="mb-1 text-xs uppercase tracking-wide text-white/50">Darts at a double (incl. the winner)</div>
          <div className="grid grid-cols-3 gap-2">
            {[1, 2, 3].map((n) => <Button key={n} disabled={n > used} variant={att === n ? 'primary' : 'secondary'} className="py-3 font-display text-2xl" onClick={() => setAtt(n)}>{n}</Button>)}
          </div>
        </div>
      )}
      <Button variant="primary" className="w-full py-4 font-display text-2xl" onClick={() => onConfirm(used, rule === 'straight' ? 1 : att)}>Game shot ✓</Button>
      <Button variant="danger" className="w-full" onClick={onBust}>No – it was a bust</Button>
    </div>
  );
}

// ------------------------------------------------------------------ history & correction
function History({ s, m, st }: { s: TournamentStore; m: Match; st: MatchState }) {
  const [edit, setEdit] = useState<Visit | null>(null);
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
              <button key={v.visit.id} onClick={() => setEdit(v.visit)}
                className={cx('flex items-center justify-between rounded-lg px-2 py-1.5 text-left text-sm hover:bg-white/10', v.visit.player_id === m.player1_id ? 'col-start-1 bg-board-800' : 'col-start-2 bg-board-800')}>
                <span className={cx('font-display text-lg font-bold tabular', v.bust && 'text-flight-400', v.checkout && 'text-oche-400', v.scored >= 100 && !v.checkout && 'text-amber-300')}>{v.bust ? 'BUST' : v.scored}</span>
                <span className="text-[11px] text-white/40">{v.visit.darts ? v.visit.darts.map(dartLabel).join(' ') : ''}</span>
                <span className="font-display text-white/60 tabular">{v.after}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
      <p className="text-xs text-white/40">Tap a visit to correct it. Every total and statistic is recalculated.</p>
      <Modal open={!!edit} onClose={() => setEdit(null)} title="Correct visit">{edit && <EditVisit s={s} v={edit} onDone={() => setEdit(null)} />}</Modal>
    </div>
  );
}

function EditVisit({ s, v, onDone }: { s: TournamentStore; v: Visit; onDone: () => void }) {
  const [total, setTotal] = useState(String(v.darts ? v.darts.reduce((a, d) => a + d.s * d.m, 0) : v.total));
  const [used, setUsed] = useState(v.darts_used || 3);
  const [att, setAtt] = useState(v.dbl_attempts || 0);
  const [bust, setBust] = useState(!!v.bust);
  const save = async () => {
    const t = parseInt(total || '0', 10);
    try { await s.editVisit(v.id, { darts: null, total: t, darts_used: used, dbl_attempts: att, bust }); onDone(); }
    catch (e: any) { toastErr(e.message); }
  };
  return (
    <div className="space-y-3">
      <p className="text-sm text-white/50">{s.name(v.player_id)} · leg {v.leg_no}{v.darts ? ` · was ${v.darts.map(dartLabel).join(', ')}` : ''}</p>
      <input value={total} onChange={(e) => setTotal(e.target.value.replace(/\D/g, '').slice(0, 3))} inputMode="numeric"
        className="w-full rounded-xl bg-board-800 py-3 text-center font-display text-5xl font-bold outline-none" />
      <div className="grid grid-cols-2 gap-3 text-sm">
        <label>Darts used (if checkout)<select value={used} onChange={(e) => setUsed(+e.target.value)} className="mt-1 w-full rounded-lg bg-board-800 p-2">{[1, 2, 3].map((n) => <option key={n}>{n}</option>)}</select></label>
        <label>Darts at double<select value={att} onChange={(e) => setAtt(+e.target.value)} className="mt-1 w-full rounded-lg bg-board-800 p-2">{[0, 1, 2, 3].map((n) => <option key={n}>{n}</option>)}</select></label>
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={bust} onChange={(e) => setBust(e.target.checked)} /> Mark as bust</label>
      <Button variant="primary" className="w-full" onClick={save}>Save correction</Button>
    </div>
  );
}

// ------------------------------------------------------------------ summary
function Summary({ s, m, st, back }: { s: TournamentStore; m: Match; st: MatchState; back: string }) {
  const confirm = useConfirm();
  const nav = useNavigate();
  const { isAdmin } = useRole(s.id);
  const [history, setHistory] = useState(false);
  const stats = useMemo(() => computeStats([{ match: m, tournament: s.t }], s.data!.legs, s.data!.visits.filter((v) => v.match_id === m.id)), [s.version]);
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
        <Link to={back} className="text-2xl text-white/60">‹</Link>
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
        <div className="mt-6 space-y-2">
          {next && <Button variant="primary" className="w-full py-3" onClick={() => nav(`/t/${s.id}/match/${next.id}`)}>Next match: {s.name(next.player1_id)} v {s.name(next.player2_id)}</Button>}
          <Button className="w-full" onClick={() => nav(back)}>Back to {m.stage === 'group' ? 'matches' : 'bracket'}</Button>
          {!downstreamStarted && (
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
      <Modal open={history} onClose={() => setHistory(false)} title="Visits"><History s={s} m={m} st={st} /></Modal>
    </div>
  );
}
