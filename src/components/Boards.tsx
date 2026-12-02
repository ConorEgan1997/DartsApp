import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { TournamentStore } from '../lib/store';
import { setMe, useMe } from '../lib/me';
import { roundLabel } from '../lib/tournament';
import type { Match } from '../lib/types';
import { Button, Card, Modal, Pill, SectionTitle, Select, cx, toastOk, useConfirm } from './ui';
import { useRole } from '../lib/store';
import { busyPlayers, chooseMarker } from '../lib/tournament';

const stageOf = (s: TournamentStore, m: Match) => (m.stage === 'group' ? s.data!.groups.find((g) => g.id === m.group_id)?.name : (m.stage === 'plate' ? 'Plate ' : '') + roundLabel(m.round));

/** What is happening on each board right now. */
export function boardStatus(s: TournamentStore) {
  const ms = s.data!.matches;
  return (s.cfg.boards ?? []).map((b) => {
    const live = ms.find((m) => m.board === b && m.status === 'live');
    const called = !live ? ms.filter((m) => m.board === b && m.status === 'pending' && m.player1_id && m.player2_id).sort((x, y) => x.order_no - y.order_no)[0] : undefined;
    return { board: b, live, called };
  });
}

export function BoardsPanel({ s }: { s: TournamentStore }) {
  const rows = boardStatus(s);
  const { isAdmin } = useRole(s.id);
  const [editing, setEditing] = useState<string | null>(null);
  if (!rows.length) return null;
  return (
    <>
      <SectionTitle>Boards</SectionTitle>
      <div className="grid gap-2 sm:grid-cols-2">
        {rows.map(({ board, live, called }) => {
          const m = live ?? called;
          const st = live ? s.state(live) : null;
          const markerLabel = live ? (live.marker_name ?? (live.marker_player_id ? s.name(live.marker_player_id) : null)) : called?.marker_player_id ? s.name(called.marker_player_id) : null;
          return (
            <Card key={board} className={cx('p-3', live ? 'border-oche-500/40' : called ? 'border-amber-400/30' : '')}>
              <div className="flex items-center gap-3">
                <div className="w-12 text-center">
                  <div className="text-[10px] uppercase tracking-wide text-white/40">Board</div>
                  <div className="font-display text-3xl font-bold leading-none text-oche-400">{board}</div>
                </div>
                {m ? (
                  <Link to={`/t/${s.id}/match/${m.id}`} className="min-w-0 flex-1">
                    <div className="truncate font-semibold">{s.name(m.player1_id)} v {s.name(m.player2_id)}</div>
                    <div className="text-xs text-white/50">{stageOf(s, m)} · {live ? <>Live · legs {m.p1_legs}–{m.p2_legs}{st?.currentLeg ? ` · ${st.currentLeg.remaining[m.player1_id!]}–${st.currentLeg.remaining[m.player2_id!]}` : ''}</> : 'Called – waiting to start'}</div>
                    {markerLabel && <div className="text-xs text-white/60">✎ Marker: <b className="text-white/80">{markerLabel}</b></div>}
                  </Link>
                ) : <div className="flex-1 text-sm text-white/40">{s.cfg.boardsOut?.includes(board) ? 'Out of use' : 'Free'}</div>}
                <div className="flex flex-col items-end gap-1">
                  {live ? <Pill tone="green">Live</Pill> : called ? <Pill tone="amber">Called</Pill> : null}
                  {called && isAdmin && <button onClick={() => { s.uncall(called.id); toastOk(`Board ${board} uncalled`); }} className="rounded-md bg-board-700 px-2 py-0.5 text-[11px] text-white/70 hover:text-white">Uncall</button>}
                  <button onClick={() => setEditing(board)} className="rounded-md bg-board-700 px-2 py-0.5 text-[11px] text-white/70 hover:text-white">Change</button>
                </div>
              </div>
            </Card>
          );
        })}
      </div>
      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing ? `Board ${editing}` : ''}>
        {editing && <BoardCallSheet s={s} board={editing} onDone={() => setEditing(null)} />}
      </Modal>
    </>
  );
}

/** Change what's on a board: swap the called match, change or clear the marker, or free the board. */
export function BoardCallSheet({ s, board, onDone }: { s: TournamentStore; board: string; onDone: () => void }) {
  const { isAdmin } = useRole(s.id);
  const confirm = useConfirm();
  const ms = s.data!.matches;
  const { live, called } = boardStatus(s).find((r) => r.board === board) ?? {};
  const current = live ?? called;
  const players = s.data!.entrants.map((e) => e.player_id).sort((a, b) => s.name(a).localeCompare(s.name(b)));
  // any unplayed match whose players aren't busy elsewhere can be put on this board
  const { playing } = busyPlayers(ms.filter((m) => m.id !== called?.id));
  const options = ms.filter((m) => m.status === 'pending' && m.player1_id && m.player2_id && (m.id === called?.id || (!m.board && !playing.has(m.player1_id) && !playing.has(m.player2_id))))
    .sort((a, b) => a.order_no - b.order_no);
  const [matchId, setMatchId] = useState(called?.id ?? '');
  const chosen = ms.find((m) => m.id === matchId);
  const [marker, setMarker] = useState<string>(current?.marker_player_id ?? '');
  const markerBusy = (p: string) => { const b = busyPlayers(ms.filter((m) => m.id !== current?.id && m.id !== matchId)); return b.playing.has(p) || b.marking.has(p); };
  const suggest = () => { if (chosen) setMarker(chooseMarker(ms.map((m) => (m.id === called?.id ? { ...m, board: null, marker_player_id: null } : m)), chosen, board, s.cfg.markerRule ?? 'loser', players) ?? ''); };

  const save = async () => {
    if (live) {
      // live: only the marker can change. The new marker's phone gets the match after the old one is released.
      if (marker !== (live.marker_player_id ?? '')) {
        s.updateMatch(live.id, { marker_player_id: marker || null });
        if (live.marker_id && isAdmin && (await confirm({ title: 'Hand marking to the new marker?', body: `${live.marker_name ?? 'The current marker'}'s phone stops marking so ${marker ? s.name(marker) : 'another phone'} can pick it up straight away. The score so far is kept.`, confirm: 'Hand over' }))) s.releaseMatch(live.id);
      }
      return onDone();
    }
    if (called && called.id !== matchId) s.updateMatch(called.id, { board: null, marker_player_id: null });
    if (chosen && chosen.id === called?.id) s.updateMatch(chosen.id, { marker_player_id: marker || null });
    else if (chosen) s.callTo(chosen.id, board, marker || null);
    toastOk(chosen ? `Board ${board}: ${s.name(chosen.player1_id)} v ${s.name(chosen.player2_id)}` : `Board ${board} is free`);
    onDone();
  };

  return (
    <div className="space-y-4">
      {live ? (
        <div className="rounded-xl bg-board-800 p-3 text-sm">
          <div className="font-semibold">{s.name(live.player1_id)} v {s.name(live.player2_id)} · live</div>
          <div className="text-white/50">Being marked on {live.marker_name ? `${live.marker_name}'s phone` : 'a phone'}.</div>
        </div>
      ) : (
        <>
        {called && (
          <Button className="w-full" onClick={() => { s.uncall(called.id); toastOk(`Board ${board} uncalled – ${s.name(called.player1_id)} v ${s.name(called.player2_id)} back in the queue`); onDone(); }}>
            Uncall {s.name(called.player1_id)} v {s.name(called.player2_id)}
          </Button>
        )}
        <label className="block">
          <span className="text-xs uppercase tracking-wide text-white/50">Match on this board</span>
          <Select className="mt-1 w-full" value={matchId} onChange={(e) => setMatchId(e.target.value)}>
            <option value="">— Nothing (free board) —</option>
            {options.map((m) => <option key={m.id} value={m.id}>#{m.order_no} {s.name(m.player1_id)} v {s.name(m.player2_id)} · {stageOf(s, m)}</option>)}
          </Select>
        </label>
        </>
      )}
      {(live || chosen) && (
        <label className="block">
          <span className="flex items-center justify-between text-xs uppercase tracking-wide text-white/50">Marker
            {!live && <button type="button" onClick={suggest} className="normal-case tracking-normal text-oche-400">Suggest</button>}
          </span>
          <Select className="mt-1 w-full" value={marker} onChange={(e) => setMarker(e.target.value)}>
            <option value="">— No one asked —</option>
            {players.filter((p) => p !== (live ?? chosen)!.player1_id && p !== (live ?? chosen)!.player2_id).map((p) => (
              <option key={p} value={p}>{s.name(p)}{markerBusy(p) ? ' (busy on another board)' : ''}</option>
            ))}
          </Select>
          {live && !isAdmin && <p className="mt-1 text-xs text-white/40">The phone marking now can hand over from its Visits menu, or an admin can switch it.</p>}
        </label>
      )}
      <Button variant="primary" className="w-full" onClick={save}>Save</Button>
    </div>
  );
}

/** "Who are you?" picker so this phone can tell its owner when they're up. */
export function WhoAmI({ s }: { s: TournamentStore }) {
  const me = useMe(s.id);
  const players = [...s.data!.players].sort((a, b) => a.name.localeCompare(b.name));
  if (!players.length) return null;
  return (
    <Card className="mt-3 p-3">
      <div className="mb-2 text-xs uppercase tracking-wide text-white/50">{me ? 'This phone belongs to' : 'Are you playing? Tap your name to get told when you’re up'}</div>
      <div className="flex flex-wrap gap-1.5">
        {players.map((p) => (
          <button key={p.id} onClick={() => setMe(s.id, me === p.id ? null : p.id)}
            className={cx('rounded-full px-3 py-1 text-sm', me === p.id ? 'bg-oche-500 font-semibold text-board-950' : 'bg-board-700 text-white/80')}>{p.name}</button>
        ))}
      </div>
    </Card>
  );
}

/** Banner on every tournament screen: "You're up on Board 2". Buzzes when you're first called. */
export function YouAreUp({ s }: { s: TournamentStore }) {
  const me = useMe(s.id);
  const ms = s.data?.matches ?? [];
  const mine = me ? ms.filter((m) => (m.player1_id === me || m.player2_id === me) && m.status !== 'complete' && m.player1_id && m.player2_id) : [];
  const live = mine.find((m) => m.status === 'live');
  const called = !live ? mine.filter((m) => m.board).sort((a, b) => a.order_no - b.order_no)[0] : undefined;
  // asked to mark (and not playing right now)
  const marking = !live && !called && me ? ms.find((m) => m.marker_player_id === me && m.player1_id && m.player2_id && (m.status === 'live' || (m.status === 'pending' && m.board))) : undefined;
  const next = !live && !called && !marking ? mine.sort((a, b) => a.order_no - b.order_no)[0] : undefined;
  const lastCalled = useRef<string | null>(null);
  useEffect(() => {
    const key = called ? 'p' + called.id + called.board : marking ? 'm' + marking.id + marking.board : null;
    if (key && key !== lastCalled.current) {
      try { navigator.vibrate?.([200, 100, 200]); } catch { /* ignore */ }
      toastOk(called ? `You're up on Board ${called.board}!` : `You're marking Board ${marking!.board}`);
    }
    lastCalled.current = key;
  }, [called?.id, called?.board, marking?.id, marking?.board]);
  if (me && marking) {
    return (
      <Link to={`/t/${s.id}/match/${marking.id}`} className="block border-b border-sky-400/30 bg-sky-400/15 px-4 py-2 text-sm text-sky-200">
        <div className="mx-auto max-w-5xl">✎ <b>You're marking Board {marking.board}</b>: {s.name(marking.player1_id)} v {s.name(marking.player2_id)} – tap to start marking</div>
      </Link>
    );
  }
  const m = live ?? called ?? next;
  if (!me || !m) return null;
  const opp = s.name(m.player1_id === me ? m.player2_id : m.player1_id);
  return (
    <Link to={`/t/${s.id}/match/${m.id}`} className={cx('block border-b px-4 py-2 text-sm', called ? 'border-amber-400/30 bg-amber-400/15 text-amber-200' : live ? 'border-oche-500/30 bg-oche-500/10 text-oche-400' : 'border-white/5 bg-board-900 text-white/60')}>
      <div className="mx-auto max-w-5xl">
        {called ? <>🎯 <b>You're up on Board {called.board}</b> v {opp} – head to the board</> : live ? <>You're playing {opp}{live.board ? ` on Board ${live.board}` : ''} · {live.p1_legs}–{live.p2_legs}</> : <>Your next match: v {opp} (not called yet)</>}
      </div>
    </Link>
  );
}

export function BoardsEditor({ s }: { s: TournamentStore }) {
  const boards = s.cfg.boards ?? [];
  const setCount = (n: number) => s.setBoards(Array.from({ length: n }, (_, i) => boards[i] ?? String(i + 1)));
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-sm">Number of boards</span>
        <div className="flex items-center gap-2">
          <button className="h-9 w-9 rounded-lg bg-board-700 text-lg" onClick={() => setCount(Math.max(0, boards.length - 1))}>−</button>
          <span className="w-8 text-center font-display text-xl">{boards.length}</span>
          <button className="h-9 w-9 rounded-lg bg-board-700 text-lg" onClick={() => setCount(Math.min(16, boards.length + 1))}>+</button>
        </div>
      </div>
      {boards.length > 0 && (
        <>
          <button type="button" onClick={() => s.updateConfig({ autoCall: !s.cfg.autoCall })} className="flex w-full items-center justify-between py-1 text-left">
            <span className="text-sm">Call the next match automatically when a board is free<span className="block text-xs text-white/40">Gives players who just finished a rest where possible</span></span>
            <span className={cx('h-6 w-11 shrink-0 rounded-full p-0.5 transition', s.cfg.autoCall ? 'bg-oche-500' : 'bg-board-600')}><span className={cx('block h-5 w-5 rounded-full bg-white transition', s.cfg.autoCall && 'translate-x-5')} /></span>
          </button>
          <label className="block">
            <span className="text-sm">Who marks each called match</span>
            <Select className="mt-1 w-full" value={s.cfg.markerRule ?? 'loser'} onChange={(e) => s.updateConfig({ markerRule: e.target.value as any })}>
              <option value="loser">Loser of the last match on that board</option>
              <option value="winner">Winner of the last match on that board</option>
              <option value="free">Anyone free (whoever has marked least)</option>
              <option value="none">Don't ask anyone</option>
            </Select>
            <span className="text-xs text-white/40">If that player is busy (playing or marking elsewhere), someone free is asked instead. Change any call from the Boards panel.</span>
          </label>
          <label className="block">
            <span className="text-sm">Warn when a called match hasn't started after</span>
            <Select className="mt-1 w-full" value={String(s.cfg.callAlertMins ?? 5)} onChange={(e) => s.updateConfig({ callAlertMins: Number(e.target.value) })}>
              {[3, 5, 8, 10, 15].map((n) => <option key={n} value={n}>{n} minutes</option>)}
            </Select>
            <span className="text-xs text-white/40">Shows in the command centre with a one-tap Skip (the match goes to the back of the queue).</span>
          </label>
          <button type="button" className="w-full rounded-xl bg-oche-500 px-4 py-2.5 text-sm font-semibold text-board-950" onClick={() => { const n = s.callBoards(); toastOk(n ? `Called ${n} match${n > 1 ? 'es' : ''}` : 'No free boards or no matches ready'); }}>Call matches to free boards now</button>
        </>
      )}
    </div>
  );
}
