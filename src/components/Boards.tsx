import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import type { TournamentStore } from '../lib/store';
import { setMe, useMe } from '../lib/me';
import { roundLabel } from '../lib/tournament';
import type { Match } from '../lib/types';
import { Card, Pill, SectionTitle, cx, toastOk } from './ui';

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
  if (!rows.length) return null;
  return (
    <>
      <SectionTitle>Boards</SectionTitle>
      <div className="grid gap-2 sm:grid-cols-2">
        {rows.map(({ board, live, called }) => {
          const m = live ?? called;
          const st = live ? s.state(live) : null;
          return (
            <Card key={board} className={cx('flex items-center gap-3 p-3', live ? 'border-oche-500/40' : called ? 'border-amber-400/30' : '')}>
              <div className="w-12 text-center">
                <div className="text-[10px] uppercase tracking-wide text-white/40">Board</div>
                <div className="font-display text-3xl font-bold leading-none text-oche-400">{board}</div>
              </div>
              {m ? (
                <Link to={`/t/${s.id}/match/${m.id}`} className="min-w-0 flex-1">
                  <div className="truncate font-semibold">{s.name(m.player1_id)} v {s.name(m.player2_id)}</div>
                  <div className="text-xs text-white/50">{stageOf(s, m)} · {live ? <>Live · legs {m.p1_legs}–{m.p2_legs}{st?.currentLeg ? ` · ${st.currentLeg.remaining[m.player1_id!]}–${st.currentLeg.remaining[m.player2_id!]}` : ''}</> : 'Called – waiting to start'}</div>
                </Link>
              ) : <div className="flex-1 text-sm text-white/40">Free</div>}
              {live ? <Pill tone="green">Live</Pill> : called ? <Pill tone="amber">Called</Pill> : null}
            </Card>
          );
        })}
      </div>
    </>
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
  const next = !live && !called ? mine.sort((a, b) => a.order_no - b.order_no)[0] : undefined;
  const lastCalled = useRef<string | null>(null);
  useEffect(() => {
    const key = called ? called.id + called.board : null;
    if (key && key !== lastCalled.current && lastCalled.current !== undefined) {
      try { navigator.vibrate?.([200, 100, 200]); } catch { /* ignore */ }
      toastOk(`You're up on Board ${called!.board}!`);
    }
    lastCalled.current = key;
  }, [called?.id, called?.board]);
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
  const setCount = (n: number) => s.updateConfig({ boards: Array.from({ length: n }, (_, i) => boards[i] ?? String(i + 1)) });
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
          <button type="button" className="w-full rounded-xl bg-oche-500 px-4 py-2.5 text-sm font-semibold text-board-950" onClick={() => { const n = s.callBoards(); toastOk(n ? `Called ${n} match${n > 1 ? 'es' : ''}` : 'No free boards or no matches ready'); }}>Call matches to free boards now</button>
        </>
      )}
    </div>
  );
}
