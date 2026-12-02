// Command centre: the organiser's cockpit for running a night.
// Laptop: board wall + queue + alerts + players + results on one screen. Tablet: two columns. Phone: tabs.
import { useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { useRole, useTournament, type TournamentStore } from '../lib/store';
import { buildAlerts, buildQueue, playerRows, progress, type Alert, type PlayerState, type QueueItem } from '../lib/control';
import { computeStats, fmt } from '../lib/stats';
import { roundLabel } from '../lib/tournament';
import type { Match } from '../lib/types';
import { BoardCallSheet, boardStatus } from '../components/Boards';
import { SyncBadge } from '../components/SyncBadge';
import { SummaryCardButton } from '../components/SummaryCard';
import { Logo } from '../components/Logo';
import { Button, Card, Modal, Pill, Segmented, Select, Spinner, cx, toastOk, useConfirm } from '../components/ui';
import { MatchEditor } from './MatchesPage';
import { InviteSheet } from './TournamentLayout';
import { QR } from '../components/QR';
import { modelFor, planNight } from '../lib/schedule';
import { boardLink } from '../lib/kiosk';

/** True on phone-width screens (only one layout is rendered, never both). */
function useNarrow() {
  const q = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches;
  const [n, setN] = useState(q);
  useEffect(() => { const mq = window.matchMedia('(max-width: 767px)'); const h = () => setN(mq.matches); mq.addEventListener('change', h); return () => mq.removeEventListener('change', h); }, []);
  return n;
}

const ago = (iso: string | null | undefined, now: number) => {
  if (!iso) return '';
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  return m < 600 ? `${Math.floor(m / 60)}h ${m % 60}m` : '10h+';
};
const stageOf = (s: TournamentStore, m: Match) => (m.stage === 'group' ? s.data!.groups.find((g) => g.id === m.group_id)?.name ?? 'Group' : (m.stage === 'plate' ? 'Plate ' : '') + roundLabel(m.round));

export default function CommandCentre() {
  const { id = '' } = useParams();
  const s = useTournament(id);
  const { isAdmin } = useRole(id);
  if (!isAdmin) return <Navigate to={`/t/${id}`} replace />;
  if (s.loading || !s.data) return <Spinner />;
  return <Centre s={s} />;
}

function Centre({ s }: { s: TournamentStore }) {
  const d = s.data!;
  const nav = useNavigate();
  const confirm = useConfirm();
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 5000); return () => clearInterval(t); }, []);
  const [tab, setTab] = useState<'boards' | 'queue' | 'players' | 'results'>('boards');
  const phone = useNarrow();
  const [editBoard, setEditBoard] = useState<string | null>(null);
  const [editMatch, setEditMatch] = useState<Match | null>(null);
  const [invite, setInvite] = useState(false);
  const [ipads, setIpads] = useState(false);

  // tidy up matches left "called" on boards that have since been removed
  useEffect(() => { if (!s.loading && s.data) { const n = s.releaseOrphanCalls(); if (n) toastOk(`${n} match${n > 1 ? 'es' : ''} on removed boards put back in the queue`); } }, [s.loading, (s.cfg.boards ?? []).join(',')]);
  const queue = useMemo(() => buildQueue(d), [s.version]);
  const rows = useMemo(() => playerRows(d), [s.version]);
  const alerts = useMemo(() => buildAlerts(d, now, { offline: s.outbox.offline, waiting: s.outbox.size }), [s.version, now]);
  const prog = progress(d);
  useEffect(() => { s.loadModelData(); }, []);
  const planFinish = useMemo(() => (d.tournament.status === 'complete' ? null : new Date(planNight(d, now, {}, modelFor(d, s.modelData?.rows ?? [], now, s.reopenedIds)).finish).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })), [d.matches, d.tournament.config, d.entrants, s.modelData, Math.floor(now / 60_000)]);
  const boards = boardStatus(s);
  const freeBoards = boards.filter((b) => !b.live && !b.called).map((b) => b.board);

  const callAll = () => { const n = s.callBoards(); toastOk(n ? `Called ${n} match${n > 1 ? 'es' : ''}` : 'Nothing to call right now'); };
  const toggleAuto = () => { s.updateConfig({ autoCall: !s.cfg.autoCall }); toastOk(s.cfg.autoCall ? 'Auto-call off' : 'Auto-call on'); };
  const genKo = async () => { if (await confirm({ title: 'Generate the knockout?', body: `Top ${s.cfg.qualifiersPerGroup} from each group qualify.`, confirm: 'Generate' })) { await s.generateKnockout(); toastOk('Knockout ready'); } };
  const runAlert = (a: Alert) => {
    if (a.action === 'call' && a.board) { const n = s.callBoards([a.board]); toastOk(n ? `Board ${a.board} called` : 'Nothing ready for that board'); }
    else if (a.action === 'knockout') genKo();
    else if (a.action === 'groups') nav(`/t/${s.id}/groups`);
    else if (a.action === 'skip' && a.matchId) { s.skipCall(a.matchId); toastOk(`Moved to the back of the queue${s.cfg.autoCall ? ` – Board ${a.board} called again` : ''}`); }
    else if (a.matchId) nav(`/t/${s.id}/match/${a.matchId}`);
  };

  // keyboard shortcuts on a laptop
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input,select,textarea') || e.metaKey || e.ctrlKey) return;
      if (e.key === 'c') callAll();
      if (e.key === 'a') toggleAuto();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });

  const noBoards = !(s.cfg.boards?.length);
  const pct = prog.total ? Math.round((prog.done / prog.total) * 100) : 0;

  const boardsPanel = <BoardWall s={s} boards={boards} queue={queue} now={now} onEdit={setEditBoard} />;
  const queuePanel = <QueuePanel s={s} queue={queue} freeBoards={freeBoards} onEdit={setEditMatch} />;
  const playersPanel = <PlayersPanel s={s} rows={rows} now={now} />;
  const resultsPanel = <ResultsPanel s={s} />;

  return (
    <div className="board-bg min-h-[100dvh] text-sm">
      <header className="sticky top-0 z-30 border-b border-white/5 bg-board-950/95 backdrop-blur">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2 lg:px-5">
          <Link to={`/t/${s.id}`} className="flex items-center gap-2" aria-label="Back to tournament"><span className="text-xl text-white/60">‹</span><Logo size={28} /></Link>
          <div className="min-w-0">
            <div className="truncate font-display text-xl font-bold leading-tight">{d.tournament.name}</div>
            <div className="text-[11px] uppercase tracking-widest text-oche-400">Command centre · {d.tournament.status}</div>
          </div>
          <div className="order-last w-full md:order-none md:w-56">
            <div className="flex justify-between text-[11px] text-white/50"><span>{prog.done}/{prog.total} matches · {prog.live} live</span><span>{pct}%</span></div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-board-700"><div className="h-full bg-oche-500 transition-all" style={{ width: `${pct}%` }} /></div>
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <SyncBadge s={s} />
            {!noBoards && (
              <>
                <button onClick={toggleAuto} title="Shortcut: A" className={cx('rounded-lg px-3 py-1.5 font-semibold', s.cfg.autoCall ? 'bg-oche-500/20 text-oche-400' : 'bg-board-700 text-white/60')}>Auto-call {s.cfg.autoCall ? 'on' : 'off'}</button>
                <Button variant="primary" className="px-3 py-1.5" onClick={callAll} title="Shortcut: C">Call free boards</Button>
              </>
            )}
            <Button className="px-3 py-1.5" onClick={() => setInvite(true)}>Invite & TV</Button>
            {!noBoards && <Button className="px-3 py-1.5" onClick={() => setIpads(true)}>Board iPads</Button>}
            <Link to={`/t/${s.id}/plan`} className="rounded-lg bg-board-700 px-3 py-1.5 hover:bg-board-600">Plan{planFinish ? ` · ${planFinish}` : ''}</Link>
            <Link to={`/t/${s.id}/tv`} title="TV mode" className="hidden rounded-lg bg-board-700 px-3 py-1.5 hover:bg-board-600 md:inline-block">📺</Link>
            <span className="hidden font-display text-lg tabular text-white/70 lg:inline">{new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}</span>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-[1600px] px-3 py-3 lg:px-5">
        {noBoards && (
          <Card className="mb-3 border-amber-400/30 p-3 text-amber-200">Set up your boards in <Link className="underline" to={`/t/${s.id}/admin`}>Admin → Board caller</Link> to use the board wall and automatic calling.</Card>
        )}
        <AlertsStrip alerts={alerts} onRun={runAlert} />
        {d.tournament.status === 'complete' && <div className="mb-3"><SummaryCardButton s={s} className="w-full md:w-auto" /></div>}

        {/* phone: tabs */}
        {phone ? <div>
          <Segmented value={tab} onChange={setTab} options={[
            { value: 'boards', label: 'Boards' }, { value: 'queue', label: `Queue ${queue.length}` },
            { value: 'players', label: 'Players' }, { value: 'results', label: 'Results' },
          ]} />
          <div className="mt-3">{tab === 'boards' ? boardsPanel : tab === 'queue' ? queuePanel : tab === 'players' ? playersPanel : resultsPanel}</div>
        </div> : (

        /* tablet & laptop */
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-12">
          <section className="col-span-2 xl:col-span-8">{boardsPanel}</section>
          <section className="xl:col-span-4 xl:row-span-2">{queuePanel}</section>
          <section className="xl:col-span-5">{playersPanel}</section>
          <section className="xl:col-span-3">{resultsPanel}</section>
        </div>)}
        <p className="mt-4 hidden text-center text-[11px] text-white/30 lg:block">Shortcuts: <b>C</b> call free boards · <b>A</b> auto-call on/off</p>
      </div>

      <Modal open={!!editBoard} onClose={() => setEditBoard(null)} title={editBoard ? `Board ${editBoard}` : ''}>
        {editBoard && <BoardCallSheet s={s} board={editBoard} onDone={() => setEditBoard(null)} />}
      </Modal>
      <Modal open={!!editMatch} onClose={() => setEditMatch(null)} title={editMatch ? `${s.name(editMatch.player1_id)} v ${s.name(editMatch.player2_id)}` : ''}>
        {editMatch && <MatchEditor s={s} m={editMatch} onClose={() => setEditMatch(null)} />}
      </Modal>
      <Modal open={invite} onClose={() => setInvite(false)} title="Invite & TV"><InviteSheet code={d.tournament.code} name={d.tournament.name} /></Modal>
      <Modal open={ipads} onClose={() => setIpads(false)} title="Board iPads"><BoardDevices s={s} /></Modal>
    </div>
  );
}

function Panel({ title, right, children, className }: { title: string; right?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <Card className={cx('flex min-h-0 flex-col p-3', className)}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="font-display text-lg font-bold uppercase tracking-wide text-white/90">{title}</h2>
        {right}
      </div>
      {children}
    </Card>
  );
}

function AlertsStrip({ alerts, onRun }: { alerts: Alert[]; onRun: (a: Alert) => void }) {
  if (!alerts.length) return <div className="mb-3 rounded-xl border border-oche-500/20 bg-oche-500/5 px-3 py-2 text-oche-400">✓ All running smoothly</div>;
  return (
    <div className="mb-3 grid gap-2 lg:grid-cols-2">
      {alerts.map((a) => (
        <div key={a.id} className={cx('flex items-center gap-3 rounded-xl border px-3 py-2',
          a.level === 'warn' ? 'border-flight-500/40 bg-flight-500/10 text-flight-400' : a.level === 'action' ? 'border-amber-400/30 bg-amber-400/10 text-amber-200' : 'border-white/10 bg-board-900 text-white/70')}>
          <span>{a.level === 'warn' ? '⚠︎' : a.level === 'action' ? '➜' : 'ℹ︎'}</span>
          <span className="min-w-0 flex-1">{a.text}</span>
          {(a.action || a.matchId) && a.action !== 'summary' && (
            <button onClick={() => onRun(a)} className="shrink-0 rounded-lg bg-white/10 px-2.5 py-1 text-xs font-semibold text-white hover:bg-white/20">
              {a.action === 'call' ? 'Call now' : a.action === 'knockout' ? 'Generate' : a.action === 'groups' ? 'Open groups' : a.action === 'skip' ? 'Skip' : 'Open'}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

function BoardWall({ s, boards, queue, now, onEdit }: { s: TournamentStore; boards: ReturnType<typeof boardStatus>; queue: QueueItem[]; now: number; onEdit: (b: string) => void }) {
  const liveOff = s.data!.matches.filter((m) => m.status === 'live' && (!m.board || !boards.some((b) => b.board === m.board)));
  return (
    <Panel title="Boards" right={<span className="text-xs text-white/40">{boards.filter((b) => b.live).length} live · {boards.filter((b) => b.called).length} called · {boards.filter((b) => !b.live && !b.called).length} free</span>}>
      {boards.length === 0 && liveOff.length === 0 && <p className="text-white/40">No boards set up yet.</p>}
      <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))' }}>
        {boards.map(({ board, live, called }) => <BoardTile key={board} s={s} board={board} live={live} called={called} queue={queue} now={now} onEdit={() => onEdit(board)} />)}
        {liveOff.map((m) => <BoardTile key={m.id} s={s} board={null} live={m} queue={queue} now={now} onEdit={() => {}} />)}
      </div>
    </Panel>
  );
}

function BoardTile({ s, board, live, called, queue, now, onEdit }: { s: TournamentStore; board: string | null; live?: Match; called?: Match; queue: QueueItem[]; now: number; onEdit: () => void }) {
  const m = live ?? called;
  const [pick, setPick] = useState('');
  const out = !!board && !!s.cfg.boardsOut?.includes(board);
  const ready = queue.filter((q) => q.ready);
  const st = live ? s.state(live) : null;
  const silent = live?.marker_seen_at ? now - Date.parse(live.marker_seen_at) > 120_000 : false;
  const markerText = live ? (live.marker_id ? `${live.marker_name ?? 'a phone'}${silent ? ` · silent ${ago(live.marker_seen_at, now)}` : ''}` : 'nobody yet') : called?.marker_player_id ? s.name(called.marker_player_id) : '—';
  return (
    <div data-board={board ?? ''} className={cx('rounded-xl border p-3', live ? (silent || !live.marker_id ? 'border-flight-500/50 bg-flight-500/5' : 'border-oche-500/50 bg-oche-500/5') : called ? 'border-amber-400/40 bg-amber-400/5' : 'border-dashed border-white/15 bg-board-950/40')}>
      <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1 whitespace-nowrap">
        <span className="font-display text-2xl font-extrabold leading-none text-oche-400">{board ?? '–'}</span>
        <span className="text-[10px] uppercase tracking-widest text-white/40">{board ? 'Board' : 'No board'}</span>
        <span className="flex-1" />
        {live ? <Pill tone="green">Live {ago(live.started_at, now)}</Pill> : called ? <Pill tone="amber">Called{called.called_at ? ` ${ago(called.called_at, now)}` : ''}</Pill> : out ? <Pill tone="red">Out of use</Pill> : <Pill>Free</Pill>}
        {called && (
          <button onClick={() => { s.uncall(called.id); toastOk(`Board ${board} uncalled`); }}
            className="rounded-md bg-board-700 px-2 py-0.5 text-[11px] text-white/70 hover:text-white">Uncall</button>
        )}
        {board && !live && (
          <button onClick={() => { s.setBoardOut(board, !out); toastOk(out ? `Board ${board} back in use` : `Board ${board} out of use – the caller will skip it`); }}
            className="rounded-md bg-board-700 px-2 py-0.5 text-[11px] text-white/70 hover:text-white">{out ? 'Back in use' : 'Out of use'}</button>
        )}
        {board && <button onClick={onEdit} className="rounded-md bg-board-700 px-2 py-0.5 text-[11px] text-white/70 hover:text-white">Change</button>}
      </div>
      {m ? (
        <Link to={`/t/${s.id}/match/${m.id}`} className="block">
          <div className="text-[11px] text-white/45">{stageOf(s, m)} · Bo{m.best_of}</div>
          {[m.player1_id!, m.player2_id!].map((pid, i) => (
            <div key={pid} className="flex items-center gap-2">
              <span className={cx('h-1.5 w-1.5 rounded-full', st?.currentThrower === pid ? 'bg-oche-400' : 'bg-transparent')} />
              <span className="min-w-0 flex-1 truncate font-semibold">{s.name(pid)}</span>
              {st?.currentLeg && <span className="font-display text-lg text-white/60 tabular">{st.currentLeg.remaining[pid]}</span>}
              {live && <span className="w-5 text-right font-display text-xl font-bold tabular">{i ? m.p2_legs : m.p1_legs}</span>}
            </div>
          ))}
          <div className={cx('mt-1 truncate text-xs', live && (silent || !live.marker_id) ? 'text-flight-400' : 'text-white/50')}>✎ {markerText}</div>
        </Link>
      ) : out ? (
        <p className="mt-1 text-xs text-white/40">Skipped by the board caller until it's back in use.</p>
      ) : board ? (
        <div className="mt-1 space-y-1.5">
          {ready.length ? (
            <>
              <Select className="w-full py-1.5 text-xs" value={pick} onChange={(e) => setPick(e.target.value)} aria-label={`Match for board ${board}`}>
                <option value="">Next in queue: {s.name(ready[0].match.player1_id)} v {s.name(ready[0].match.player2_id)}</option>
                {ready.slice(1).map((q) => <option key={q.match.id} value={q.match.id}>#{q.match.order_no} {s.name(q.match.player1_id)} v {s.name(q.match.player2_id)}</option>)}
              </Select>
              <button className="w-full rounded-lg bg-oche-500 py-1.5 text-xs font-semibold text-board-950" onClick={() => {
                if (!pick) { s.callBoards([board]); return; }
                const mm = s.match(pick)!;
                s.callTo(pick, board);
                toastOk(`Board ${board}: ${s.name(mm.player1_id)} v ${s.name(mm.player2_id)}`);
                setPick('');
              }}>Call to Board {board}</button>
            </>
          ) : <p className="text-xs text-white/40">Nothing ready – everyone left is busy.</p>}
        </div>
      ) : null}
    </div>
  );
}

function QueuePanel({ s, queue, freeBoards, onEdit }: { s: TournamentStore; queue: QueueItem[]; freeBoards: string[]; onEdit: (m: Match) => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? queue : queue.slice(0, 15);
  const move = (i: number, dir: -1 | 1) => {
    const a = queue[i], b = queue[i + dir];
    if (!a || !b) return;
    s.updateMatch(a.match.id, { order_no: b.match.order_no });
    s.updateMatch(b.match.id, { order_no: a.match.order_no });
  };
  return (
    <Panel title="Queue" right={<span className="text-xs text-white/40">{queue.filter((q) => q.ready).length} ready · {queue.length} to play</span>} className="xl:max-h-[calc(100dvh-170px)]">
      {queue.length === 0 ? <p className="text-white/40">Nothing waiting.</p> : (
        <ol className="-mx-1 space-y-1 overflow-y-auto px-1">
          {shown.map((q, i) => (
            <li key={q.match.id} className={cx('rounded-lg border px-2 py-1.5', q.ready ? 'border-white/10 bg-board-800' : 'border-transparent bg-board-950/40')}>
              <div className="flex items-center gap-2">
                <span className="w-7 text-[11px] text-white/35">#{q.match.order_no}</span>
                <button onClick={() => onEdit(q.match)} className="min-w-0 flex-1 truncate text-left font-medium hover:text-oche-400">{s.name(q.match.player1_id)} v {s.name(q.match.player2_id)}</button>
                <span className="hidden text-[11px] text-white/40 sm:inline">{stageOf(s, q.match)}</span>
                <button aria-label="Move up" className="px-1 text-white/50 hover:text-white disabled:opacity-20" disabled={i === 0} onClick={() => move(i, -1)}>▲</button>
                <button aria-label="Move down" className="px-1 text-white/50 hover:text-white disabled:opacity-20" disabled={i === queue.length - 1} onClick={() => move(i, 1)}>▼</button>
              </div>
              <div className="flex items-center gap-1.5 pl-9">
                {q.ready ? <span className="text-[11px] text-oche-400">Ready</span> : <span className="truncate text-[11px] text-white/40">Waiting: {q.reason}</span>}
                <span className="flex-1" />
                {q.ready && freeBoards.slice(0, 4).map((b) => (
                  <button key={b} onClick={() => { s.callTo(q.match.id, b); toastOk(`Called to Board ${b}`); }} className="rounded bg-oche-500/20 px-1.5 py-0.5 text-[11px] font-semibold text-oche-400 hover:bg-oche-500/30">→ {b}</button>
                ))}
              </div>
            </li>
          ))}
        </ol>
      )}
      {queue.length > 15 && <button className="mt-2 text-xs text-white/50 underline" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${queue.length}`}</button>}
    </Panel>
  );
}

const STATE_LABEL: Record<PlayerState, string> = { playing: 'Playing', called: 'Called', marking: 'Marking', waiting: 'Waiting', away: 'Not here', done: 'Finished' };
const STATE_TONE: Record<PlayerState, string> = { playing: 'bg-oche-500/20 text-oche-400', called: 'bg-amber-400/20 text-amber-200', marking: 'bg-sky-400/20 text-sky-300', waiting: 'bg-white/10 text-white/60', away: 'bg-flight-500/15 text-flight-400', done: 'bg-white/5 text-white/30' };

function PlayersPanel({ s, rows, now }: { s: TournamentStore; rows: ReturnType<typeof playerRows>; now: number }) {
  const [filter, setFilter] = useState<PlayerState | 'all'>('all');
  const [q, setQ] = useState('');
  const counts = rows.reduce((a, r) => ({ ...a, [r.state]: (a[r.state] ?? 0) + 1 }), {} as Record<string, number>);
  const order: PlayerState[] = ['playing', 'called', 'marking', 'waiting', 'away', 'done'];
  const list = rows
    .filter((r) => (filter === 'all' || r.state === filter) && s.name(r.playerId).toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state) || (a.lastFinished ?? '').localeCompare(b.lastFinished ?? '') || s.name(a.playerId).localeCompare(s.name(b.playerId)));
  return (
    <Panel title="Players" right={<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" className="w-28 rounded-lg bg-board-800 px-2 py-1 text-xs outline-none focus:ring-1 focus:ring-oche-500" />}>
      <div className="no-scrollbar mb-2 flex gap-1 overflow-x-auto">
        {(['all', ...order] as const).map((f) => (
          <button key={f} onClick={() => setFilter(f)} className={cx('whitespace-nowrap rounded-full px-2.5 py-1 text-xs', filter === f ? 'bg-oche-500 font-semibold text-board-950' : 'bg-board-700 text-white/70')}>
            {f === 'all' ? `All ${rows.length}` : `${STATE_LABEL[f]} ${counts[f] ?? 0}`}
          </button>
        ))}
      </div>
      <div className="grid max-h-[420px] gap-1 overflow-y-auto sm:grid-cols-2">
        {list.map((r) => r.state === 'away' ? (
          <div key={r.playerId} className="flex items-center gap-2 rounded-lg bg-board-800/60 px-2 py-1.5">
            <span className="min-w-0 flex-1 truncate font-medium">{s.name(r.playerId)}</span>
            <span className="text-[11px] text-white/40">{s.cfg.schedule?.players?.[r.playerId]?.gone ? 'gone home' : s.cfg.schedule?.players?.[r.playerId]?.arrive ? `due ${s.cfg.schedule.players[r.playerId].arrive}` : ''}</span>
            <button onClick={() => { s.setPlayerStatus(r.playerId, 'here'); toastOk(`${s.name(r.playerId)} is here`); }} className="rounded-full bg-oche-500 px-2.5 py-0.5 text-[11px] font-semibold text-board-950">Here ✓</button>
          </div>
        ) : (
          <Link key={r.playerId} to={r.matchId ? `/t/${s.id}/match/${r.matchId}` : `/players/${r.playerId}`} className="flex items-center gap-2 rounded-lg bg-board-800/60 px-2 py-1.5 hover:bg-board-800">
            <span className="min-w-0 flex-1 truncate font-medium">{s.name(r.playerId)}</span>
            <span className={cx('rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase', STATE_TONE[r.state])}>{STATE_LABEL[r.state]}{r.board ? ` ${r.board}` : ''}</span>
            <span className="w-16 text-right text-[11px] text-white/40">{r.state === 'waiting' ? (r.lastFinished ? `rested ${ago(r.lastFinished, now)}` : 'not played') : r.state === 'done' ? '' : `${r.left} left`}</span>
          </Link>
        ))}
      </div>
    </Panel>
  );
}

function ResultsPanel({ s }: { s: TournamentStore }) {
  const d = s.data!;
  // finished matches don't change with each dart elsewhere: recompute only when the matches do
  const recent = useMemo(() => d.matches.filter((m) => m.status === 'complete' && m.player1_id && m.player2_id && m.completed_at).sort((a, b) => b.completed_at!.localeCompare(a.completed_at!)).slice(0, 8)
    .map((m) => ({ m, st: computeStats([{ match: m, tournament: d.tournament }], d.legs, s.visitsOf(m.id), undefined, { includeHandicap: true }) })), [d.matches, d.legs, d.tournament]);
  return (
    <Panel title="Latest results">
      {recent.length === 0 ? <p className="text-white/40">No results yet.</p> : (
        <div className="space-y-1">
          {recent.map(({ m, st }) => {
            const a = st.get(m.player1_id!), b = st.get(m.player2_id!);
            const n180 = (a?.n180 ?? 0) + (b?.n180 ?? 0);
            const hc = Math.max(a?.highestCheckout ?? 0, b?.highestCheckout ?? 0);
            const w = m.winner_id === m.player1_id;
            return (
              <Link key={m.id} to={`/t/${s.id}/match/${m.id}`} className="block rounded-lg bg-board-800/60 px-2 py-1.5 hover:bg-board-800">
                <div className="flex items-center gap-2">
                  <span className={cx('min-w-0 flex-1 truncate', w ? 'font-semibold' : 'text-white/60')}>{s.name(m.player1_id)}</span>
                  <span className="font-display text-lg font-bold tabular">{m.p1_legs}–{m.p2_legs}</span>
                  <span className={cx('min-w-0 flex-1 truncate text-right', !w ? 'font-semibold' : 'text-white/60')}>{s.name(m.player2_id)}</span>
                </div>
                <div className="text-[11px] text-white/40">{stageOf(s, m)} · avg {fmt(a?.avg ?? 0, 1)} v {fmt(b?.avg ?? 0, 1)}{n180 ? ` · ${n180}×180` : ''}{hc >= 100 ? ` · ${hc} checkout` : ''}</div>
              </Link>
            );
          })}
        </div>
      )}
    </Panel>
  );
}

/** Pair a tablet to each board: it scans the QR (or opens the link) and becomes that board's scorer. */
function BoardDevices({ s }: { s: TournamentStore }) {
  const boards = s.cfg.boards ?? [];
  const [b, setB] = useState(boards[0] ?? '');
  const link = boardLink(s.t.code, b);
  const ms = s.data!.matches;
  const onBoard = (x: string) => ms.find((m) => m.board === x && m.status === 'live' && m.marker_id && (m.marker_name ?? '') === `Board ${x}`);
  return (
    <div className="space-y-3 text-sm">
      <p className="text-white/60">Each board can have its own iPad (or any tablet) that stays at the board and does all the scoring there. Open this on the tablet once; it locks to that board until someone enters the admin PIN.</p>
      <div className="flex flex-wrap gap-1.5">
        {boards.map((x) => (
          <button key={x} onClick={() => setB(x)} className={cx('rounded-lg px-3 py-1.5 font-semibold', x === b ? 'bg-oche-500 text-board-950' : 'bg-board-700 text-white/70')}>
            {x}{onBoard(x) ? ' ●' : ''}
          </button>
        ))}
      </div>
      {b && (
        <div className="flex flex-col items-center gap-2 rounded-xl bg-board-800 p-3">
          <div className="font-display text-xl font-bold">Board {b}</div>
          <QR text={link} size={200} />
          <button className="break-all text-xs text-oche-400 underline" onClick={() => { navigator.clipboard?.writeText(link); toastOk('Link copied'); }}>{link}</button>
        </div>
      )}
      <ul className="list-disc space-y-1 pl-5 text-xs text-white/50">
        <li>● = that board's iPad is scoring a live match right now.</li>
        <li>On iPad: add it to the Home Screen, set Auto-Lock to Never, and use Guided Access (Settings → Accessibility) so it stays in the app.</li>
        <li>If an iPad dies, open the same link on a spare: the match carries on from the last saved score (an admin may need to take over the marking).</li>
        <li>Phones can still watch every board live; while the iPad is marking, they can't score that match.</li>
      </ul>
    </div>
  );
}
