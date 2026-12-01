import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { backend } from '../lib/backend';
import type { TournamentStore } from '../lib/store';
import { distribute, groupLetter, roundRobin } from '../lib/tournament';
import type { Player } from '../lib/types';
import { Button, Card, Input, Modal, Pill, Segmented, SectionTitle, Stepper, cx, toastErr, useConfirm } from '../components/ui';
import { HandicapsEditor } from '../components/Handicaps';

export default function SetupPage({ s }: { s: TournamentStore }) {
  const d = s.data!;
  const nav = useNavigate();
  const confirm = useConfirm();
  const cfg = d.tournament.config;
  const [name, setName] = useState('');
  const [library, setLibrary] = useState<Player[]>([]);
  const [method, setMethod] = useState<'manual' | 'seeded'>('manual');
  const [picked, setPicked] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<Player | null>(null);
  const [preview, setPreview] = useState<string[][] | null>(null);
  const groups = [...d.groups].sort((a, b) => a.position - b.position);
  const inGroup = (gid: string) => d.entrants.filter((e) => e.group_id === gid).sort((a, b) => a.group_pos - b.group_pos);
  const unassigned = d.entrants.filter((e) => !e.group_id || !groups.some((g) => g.id === e.group_id)).sort((a, b) => a.seed - b.seed);
  const seeded = [...d.entrants].sort((a, b) => a.seed - b.seed).map((e) => e.player_id);

  useEffect(() => { backend.listPlayers().then(setLibrary).catch(() => {}); }, [d.entrants.length]);

  const add = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const n = name.trim();
    if (!n) return;
    if (d.players.some((p) => p.name.toLowerCase() === n.toLowerCase() && d.entrants.some((x) => x.player_id === p.id))) return toastErr(`${n} is already in this tournament`);
    const existing = library.find((p) => p.name.toLowerCase() === n.toLowerCase());
    try { await s.addPlayer(n, existing); setName(''); } catch { /* toasted */ }
  };
  const suggestions = library.filter((p) => !d.entrants.some((e) => e.player_id === p.id) && (!name || p.name.toLowerCase().includes(name.toLowerCase()))).slice(0, 12);

  const moveSeed = (i: number, dir: number) => {
    const o = [...seeded]; const j = i + dir;
    if (j < 0 || j >= o.length) return;
    [o[i], o[j]] = [o[j], o[i]];
    s.setSeeds(o);
  };

  const start = async () => {
    const problems = s.setupProblems();
    if (problems.length) return toastErr(problems.join('. '));
    const fixtures = groups.reduce((a, g) => a + roundRobin(inGroup(g.id).map((e) => e.player_id)).flat().length, 0);
    if (!(await confirm({ title: 'Confirm groups & start?', body: `This locks the groups and creates ${fixtures} round-robin fixtures (best of ${cfg.lengths.group}). You can still add or edit fixtures afterwards.`, confirm: 'Start tournament' }))) return;
    await s.startTournament();
    nav(`/t/${s.id}/groups`);
  };

  return (
    <div className="space-y-2">
      <SectionTitle right={<span className="text-sm text-white/50">{d.entrants.length} players</span>}>1 · Players</SectionTitle>
      <Card className="p-4">
        <form onSubmit={add} className="flex gap-2">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Player name" />
          <Button variant="primary" disabled={!name.trim()}>Add</Button>
        </form>
        {suggestions.length > 0 && (
          <div className="mt-3">
            <div className="mb-1 text-[11px] uppercase tracking-wide text-white/40">Previous players (keeps their career stats)</div>
            <div className="flex flex-wrap gap-1.5">
              {suggestions.map((p) => <button key={p.id} onClick={() => s.addPlayer(p.name, p).catch(() => {})} className="rounded-full bg-board-700 px-3 py-1 text-sm hover:bg-board-600">+ {p.name}</button>)}
            </div>
          </div>
        )}
        <div className="mt-3 flex flex-wrap gap-1.5">
          {seeded.map((pid) => (
            <span key={pid} className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-board-800 pl-3 text-sm">
              <button onClick={() => setRenaming(d.players.find((p) => p.id === pid) ?? null)}>{s.name(pid)}</button>
              <button className="px-2 py-1 text-white/40 hover:text-flight-400" aria-label={`Remove ${s.name(pid)}`} onClick={async () => { if (await confirm({ title: `Remove ${s.name(pid)}?`, body: 'They will be removed from this tournament (their history in other tournaments is kept).', confirm: 'Remove', danger: true })) s.removePlayer(pid); }}>×</button>
            </span>
          ))}
        </div>
      </Card>

      {d.entrants.length > 1 && <div className="mt-2"><HandicapsEditor s={s} /></div>}

      <SectionTitle right={<div className="flex items-center gap-2 text-sm text-white/50">Groups <Stepper value={groups.length} min={1} max={16} onChange={(n) => s.setGroupCount(n)} /></div>}>2 · Groups</SectionTitle>
      <Segmented value={method} onChange={setMethod} options={[{ value: 'manual', label: 'Assign manually' }, { value: 'seeded', label: 'Seeding + serpentine' }]} />

      {method === 'seeded' && (
        <Card className="p-4">
          <p className="mb-2 text-sm text-white/60">Set the seeding order, choose a distribution, then preview. You can fine-tune manually afterwards.</p>
          <ol className="space-y-1">
            {seeded.map((pid, i) => (
              <li key={pid} className="flex items-center gap-2 rounded-lg bg-board-800 px-3 py-1.5 text-sm">
                <span className="w-6 text-white/40">{i + 1}</span><span className="flex-1">{s.name(pid)}</span>
                <button className="px-2" onClick={() => moveSeed(i, -1)}>▲</button><button className="px-2" onClick={() => moveSeed(i, 1)}>▼</button>
              </li>
            ))}
          </ol>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <div className="flex-1 min-w-[220px]"><Segmented value={cfg.seedingMethod} onChange={(v) => s.updateConfig({ seedingMethod: v })} options={[{ value: 'serpentine', label: 'Serpentine (A→D, D→A)' }, { value: 'straight', label: 'Straight (A→D)' }]} /></div>
            <Button variant="primary" onClick={() => setPreview(distribute(seeded, groups.length, cfg.seedingMethod))}>Preview distribution</Button>
          </div>
        </Card>
      )}

      {method === 'manual' && unassigned.length > 0 && (
        <Card className="p-4">
          <div className="mb-2 text-sm text-white/60">{picked ? <>Now tap <b className="text-oche-400">Add here</b> on a group for <b>{s.name(picked)}</b></> : 'Tap a player, then choose their group'}</div>
          <div className="flex flex-wrap gap-1.5">
            {unassigned.map((e) => (
              <button key={e.player_id} onClick={() => setPicked(picked === e.player_id ? null : e.player_id)}
                className={cx('rounded-full px-3 py-1.5 text-sm', picked === e.player_id ? 'bg-oche-500 text-board-950 font-semibold' : 'bg-board-700')}>{s.name(e.player_id)}</button>
            ))}
          </div>
        </Card>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {groups.map((g) => {
          const members = inGroup(g.id);
          const full = members.length >= cfg.playersPerGroup;
          return (
            <Card key={g.id} className={cx('p-3', picked && 'border-oche-500/40')}>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="font-display text-xl font-bold">{g.name}</h3>
                <Pill tone={members.length === cfg.playersPerGroup ? 'green' : members.length > cfg.playersPerGroup ? 'amber' : 'default'}>{members.length}/{cfg.playersPerGroup}</Pill>
              </div>
              <ul className="space-y-1">
                {members.map((e, i) => (
                  <li key={e.player_id} className="flex items-center gap-1 rounded-lg bg-board-800 py-1 pl-2 text-sm">
                    <span className="w-4 text-white/40">{i + 1}</span>
                    <span className="flex-1 truncate">{s.name(e.player_id)}</span>
                    <button className="px-1.5 text-white/60" aria-label="Move up" onClick={() => i > 0 && s.assign(e.player_id, g.id, i - 1)}>▲</button>
                    <button className="px-1.5 text-white/60" aria-label="Move down" onClick={() => i < members.length - 1 && s.assign(e.player_id, g.id, i + 1)}>▼</button>
                    <select aria-label="Move to group" className="w-12 bg-transparent text-xs text-white/60" value={g.id} onChange={(ev) => s.assign(e.player_id, ev.target.value || null)}>
                      {groups.map((x) => <option key={x.id} value={x.id}>{groupLetter(x)}</option>)}
                      <option value="">–</option>
                    </select>
                  </li>
                ))}
              </ul>
              {picked && (
                <Button variant={full ? 'secondary' : 'primary'} className="mt-2 w-full py-1.5" onClick={() => { s.assign(picked, g.id); setPicked(null); }}>Add here{full ? ' (over size)' : ''}</Button>
              )}
            </Card>
          );
        })}
      </div>

      <SectionTitle>3 · Preview & start</SectionTitle>
      <Card className="p-4">
        {s.setupProblems().length ? (
          <ul className="mb-3 list-disc pl-5 text-sm text-amber-300">{s.setupProblems().map((p) => <li key={p}>{p}</li>)}</ul>
        ) : (
          <p className="mb-3 text-sm text-oche-400">Groups look good. {groups.map((g) => `${groupLetter(g)}: ${inGroup(g.id).map((e) => s.name(e.player_id)).join(', ')}`).join(' · ')}</p>
        )}
        <p className="mb-3 text-xs text-white/40">Groups stay editable until you start. Starting creates round-robin fixtures for every group.</p>
        <Button variant="primary" className="w-full py-3" onClick={start}>Confirm groups & generate fixtures</Button>
      </Card>

      <Modal open={!!preview} onClose={() => setPreview(null)} title="Preview groups">
        {preview && (
          <>
            <div className="grid grid-cols-2 gap-2">
              {preview.map((ids, i) => (
                <div key={i} className="rounded-xl bg-board-800 p-3">
                  <div className="font-display text-lg font-bold">{groups[i]?.name}</div>
                  {ids.map((p) => <div key={p} className="text-sm">{s.name(p)}</div>)}
                </div>
              ))}
            </div>
            <div className="mt-4 flex gap-2">
              <Button className="flex-1" onClick={() => setPreview(null)}>Cancel</Button>
              <Button variant="primary" className="flex-1" onClick={async () => { await s.applyDistribution(preview); setPreview(null); setMethod('manual'); }}>Apply to groups</Button>
            </div>
          </>
        )}
      </Modal>
      <RenameModal s={s} player={renaming} onClose={() => setRenaming(null)} />
    </div>
  );
}

export function RenameModal({ s, player, onClose }: { s: TournamentStore; player: Player | null; onClose: () => void }) {
  const [v, setV] = useState('');
  useEffect(() => setV(player?.name ?? ''), [player]);
  return (
    <Modal open={!!player} onClose={onClose} title="Edit player name">
      <p className="mb-2 text-sm text-white/50">Their statistics and history are kept.</p>
      <Input value={v} onChange={(e) => setV(e.target.value)} />
      <Button variant="primary" className="mt-3 w-full" disabled={!v.trim()} onClick={async () => { await s.renamePlayer(player!.id, v.trim()); onClose(); }}>Save</Button>
    </Modal>
  );
}
