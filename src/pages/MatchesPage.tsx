import { useState } from 'react';
import type { TournamentStore } from '../lib/store';
import { useRole } from '../lib/store';
import type { Match } from '../lib/types';
import { MatchCard } from '../components/MatchCard';
import { Button, Empty, Field, Input, Modal, Segmented, Select, Stepper, useConfirm, toastOk } from '../components/ui';

export function MatchEditor({ s, m, onClose }: { s: TournamentStore; m: Match; onClose: () => void }) {
  const [board, setBoard] = useState(m.board ?? '');
  const [bestOf, setBestOf] = useState(m.best_of);
  const [p1, setP1] = useState(m.player1_id ?? '');
  const [p2, setP2] = useState(m.player2_id ?? '');
  const [markerP, setMarkerP] = useState(m.marker_player_id ?? '');
  const confirm = useConfirm();
  const pending = m.status === 'pending';
  const pool = m.stage === 'group' ? s.data!.entrants.filter((e) => e.group_id === m.group_id) : s.data!.entrants;
  const save = async () => {
    const patch: Partial<Match> = { board: board.trim() || null, best_of: bestOf, marker_player_id: markerP || null };
    if (pending) { patch.player1_id = p1 || null; patch.player2_id = p2 || null; }
    if (pending && p1 && p1 === p2) return;
    await s.updateMatch(m.id, patch);
    if (!pending) await s.syncMatch(m.id);
    onClose();
  };
  return (
    <div className="space-y-4">
      <Field label="Board"><Input value={board} onChange={(e) => setBoard(e.target.value)} placeholder="e.g. 1" /></Field>
      <Field label="Match length (best of legs)" hint={!pending ? 'Changing the length of a started match recalculates the result' : undefined}>
        <Stepper value={bestOf} onChange={setBestOf} min={1} max={31} step={2} />
      </Field>
      {pending && (
        <div className="grid grid-cols-2 gap-2">
          {[[p1, setP1], [p2, setP2]].map(([v, set], i) => (
            <Select key={i} value={v as string} onChange={(e) => (set as (x: string) => void)(e.target.value)}>
              <option value="">TBC</option>
              {pool.map((e) => <option key={e.player_id} value={e.player_id}>{s.name(e.player_id)}</option>)}
            </Select>
          ))}
        </div>
      )}
      <Field label="Marker (who's asked to mark)">
        <Select className="w-full" value={markerP} onChange={(e) => setMarkerP(e.target.value)}>
          <option value="">— No one asked —</option>
          {s.data!.entrants.map((e) => e.player_id).filter((p) => p !== (p1 || m.player1_id) && p !== (p2 || m.player2_id)).map((p) => <option key={p} value={p}>{s.name(p)}</option>)}
        </Select>
      </Field>
      <Button variant="primary" className="w-full" onClick={save}>Save</Button>
      <div className="flex gap-2">
        {m.status !== 'pending' && (
          <Button variant="danger" className="flex-1" onClick={async () => {
            if (await confirm({ title: 'Reset this match?', body: 'All visits, the bull-up and the result will be deleted. This cannot be undone.', confirm: 'Reset match', danger: true })) { await s.resetMatch(m.id); toastOk('Match reset'); onClose(); }
          }}>Reset match</Button>
        )}
        {m.stage === 'group' && (
          <Button variant="danger" className="flex-1" onClick={async () => {
            if (await confirm({ title: 'Delete this fixture?', body: 'The fixture and any scores in it will be removed.', confirm: 'Delete', danger: true })) { await s.deleteMatch(m.id); onClose(); }
          }}>Delete fixture</Button>
        )}
      </div>
    </div>
  );
}

export default function MatchesPage({ s }: { s: TournamentStore }) {
  const d = s.data!;
  const { isAdmin } = useRole(s.id);
  const [filter, setFilter] = useState<'todo' | 'live' | 'done' | 'all'>('todo');
  const [board, setBoard] = useState('');
  const [edit, setEdit] = useState<Match | null>(null);
  const [adding, setAdding] = useState(false);
  const boards = [...new Set(d.matches.map((m) => m.board).filter(Boolean))] as string[];
  const confirm = useConfirm();
  const openFixtures = d.matches.filter((m) => m.stage === 'group' && m.status === 'pending' && !m.bull_up_winner_id && !m.bull_up_skipped).length;
  const shuffle = async () => {
    if (!(await confirm({ title: 'Shuffle fixtures?', body: `Randomly re-orders the ${openFixtures} group fixtures that haven't started. Groups stay the same, everyone still plays everyone in their group once, and matches already played or in progress don't move.`, confirm: 'Shuffle' }))) return;
    const n = s.shuffleFixtures();
    toastOk(`Shuffled ${n} fixtures`);
    setFilter('todo');
  };
  const ms = d.matches
    .filter((m) => m.player1_id && m.player2_id)
    .filter((m) => filter === 'all' || (filter === 'todo' ? m.status !== 'complete' : filter === 'live' ? m.status === 'live' : m.status === 'complete'))
    .filter((m) => !board || m.board === board)
    .sort((a, b) => (filter === 'done' ? b.order_no - a.order_no : a.order_no - b.order_no));

  return (
    <div>
      <div className="mb-3 space-y-2">
        <Segmented value={filter} onChange={setFilter} options={[{ value: 'todo', label: 'To play' }, { value: 'live', label: 'Live' }, { value: 'done', label: 'Results' }, { value: 'all', label: 'All' }]} />
        <div className="flex gap-2">
          {boards.length > 0 && (
            <Select value={board} onChange={(e) => setBoard(e.target.value)} className="flex-1">
              <option value="">All boards</option>
              {boards.map((b) => <option key={b} value={b}>Board {b}</option>)}
            </Select>
          )}
          {isAdmin && d.tournament.status === 'groups' && <Button onClick={() => setAdding(true)}>+ Fixture</Button>}
          {isAdmin && d.tournament.status === 'groups' && openFixtures > 1 && <Button onClick={shuffle} aria-label="Shuffle fixtures">🔀 Shuffle</Button>}
        </div>
      </div>
      {ms.length === 0 ? <Empty>No matches here.</Empty> : (
        <div className="grid gap-2 sm:grid-cols-2">
          {ms.map((m) => (
            <div key={m.id} className="relative">
              <MatchCard s={s} m={m} showRound />
              {isAdmin && <button onClick={() => setEdit(m)} className="absolute right-2 top-1 rounded-md bg-board-700 px-2 py-0.5 text-[11px] text-white/70 hover:text-white">Edit</button>}
            </div>
          ))}
        </div>
      )}
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit ? `${s.name(edit.player1_id)} v ${s.name(edit.player2_id)}` : ''}>
        {edit && <MatchEditor s={s} m={edit} onClose={() => setEdit(null)} />}
      </Modal>
      <Modal open={adding} onClose={() => setAdding(false)} title="Add a group fixture"><AddFixture s={s} onDone={() => setAdding(false)} /></Modal>
    </div>
  );
}

function AddFixture({ s, onDone }: { s: TournamentStore; onDone: () => void }) {
  const d = s.data!;
  const [g, setG] = useState(d.groups[0]?.id ?? '');
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const pool = d.entrants.filter((e) => e.group_id === g);
  return (
    <div className="space-y-3">
      <Select className="w-full" value={g} onChange={(e) => { setG(e.target.value); setA(''); setB(''); }}>
        {[...d.groups].sort((x, y) => x.position - y.position).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </Select>
      <div className="grid grid-cols-2 gap-2">
        {[[a, setA], [b, setB]].map(([v, set], i) => (
          <Select key={i} value={v as string} onChange={(e) => (set as (x: string) => void)(e.target.value)}>
            <option value="">Player {i + 1}</option>
            {pool.map((e) => <option key={e.player_id} value={e.player_id}>{s.name(e.player_id)}</option>)}
          </Select>
        ))}
      </div>
      <Button variant="primary" className="w-full" disabled={!a || !b || a === b} onClick={async () => { await s.addFixture(g, a, b); onDone(); }}>Add fixture</Button>
    </div>
  );
}
