import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { backend, memberships } from '../lib/backend';
import type { TournamentStore } from '../lib/store';
import { computeStats, statsToCsv } from '../lib/stats';
import { roundLabel } from '../lib/tournament';
import type { Player, TournamentConfig } from '../lib/types';
import ConfigEditor, { KoDrawEditor, LengthsEditor, TieBreakEditor } from '../components/ConfigEditor';
import { BoardsEditor } from '../components/Boards';
import { HandicapsEditor } from '../components/Handicaps';
import { Button, Card, Field, Input, SectionTitle, toastOk, useConfirm } from '../components/ui';
import { downloadFile } from './StatsPage';
import { RenameModal } from './SetupPage';

export default function AdminPage({ s }: { s: TournamentStore }) {
  const d = s.data!;
  const nav = useNavigate();
  const confirm = useConfirm();
  const cfg = d.tournament.config;
  const [name, setName] = useState(d.tournament.name);
  const [pin, setPin] = useState('');
  const [renaming, setRenaming] = useState<Player | null>(null);
  const started = d.tournament.status !== 'setup';

  // Changing a stage length also updates that stage's unplayed matches.
  const changeConfig = async (p: Partial<TournamentConfig>) => {
    await s.updateConfig(p);
    if (p.lengths) {
      for (const m of d.matches.filter((m) => m.status === 'pending')) {
        const key = m.stage === 'group' ? 'group' : m.stage === 'plate' ? 'plate' : m.round;
        const want = p.lengths[key];
        if (want && want !== m.best_of) await s.updateMatch(m.id, { best_of: want });
      }
    }
  };

  const upcoming = d.matches.filter((m) => m.status !== 'complete' && m.player1_id && m.player2_id).sort((a, b) => a.order_no - b.order_no);
  const koRounds = [...new Set(d.matches.filter((m) => m.stage === 'ko').map((m) => m.round))];

  const exportAll = () => {
    const stats = [...computeStats(d.matches.map((match) => ({ match, tournament: d.tournament })), d.legs, d.visits, d.entrants.map((e) => e.player_id)).values()];
    downloadFile(`${d.tournament.name}-stats.csv`, statsToCsv(stats, s.name));
  };

  return (
    <div className="space-y-2">
      <Link to={`/t/${s.id}/control`} className="flex items-center justify-center gap-2 rounded-xl bg-oche-500 py-3 font-semibold text-board-950">🎛 Open command centre</Link>
      <SectionTitle>Tournament</SectionTitle>
      <Card className="space-y-3 p-4">
        <Field label="Name">
          <div className="flex gap-2"><Input value={name} onChange={(e) => setName(e.target.value)} /><Button disabled={!name.trim() || name === d.tournament.name} onClick={() => s.rename(name.trim())}>Save</Button></div>
        </Field>
        <Field label="Change admin PIN">
          <div className="flex gap-2"><Input type="password" value={pin} onChange={(e) => setPin(e.target.value)} placeholder="New PIN" /><Button disabled={pin.length < 4} onClick={async () => { await backend.setPin(s.id, pin); setPin(''); toastOk('PIN updated'); }}>Update</Button></div>
        </Field>
      </Card>

      <SectionTitle>Board caller</SectionTitle>
      <Card className="p-4"><BoardsEditor s={s} /></Card>

      {started && upcoming.length > 0 && (
        <>
          <SectionTitle>Board per match</SectionTitle>
          <Card className="divide-y divide-white/5">
            {upcoming.slice(0, 30).map((m) => (
              <div key={m.id} className="flex items-center gap-2 px-4 py-2 text-sm">
                <span className="w-8 text-white/40">#{m.order_no}</span>
                <span className="flex-1 truncate">{s.name(m.player1_id)} v {s.name(m.player2_id)} <span className="text-white/40">· {m.stage === 'group' ? d.groups.find((g) => g.id === m.group_id)?.name : roundLabel(m.round)}</span></span>
                <Input className="!w-16 py-1.5 text-center" defaultValue={m.board ?? ''} placeholder="–" aria-label="Board"
                  onBlur={(e) => { const v = e.target.value.trim() || null; if (v !== m.board) s.updateMatch(m.id, { board: v }); }} />
              </div>
            ))}
          </Card>
        </>
      )}

      <SectionTitle>{started ? 'Match lengths & rules' : 'Rules'}</SectionTitle>
      <Card className="p-4">
        {started ? <LengthsEditor cfg={cfg} onChange={changeConfig} knockoutRounds={koRounds.length ? koRounds : undefined} /> : <ConfigEditor cfg={cfg} onChange={changeConfig} />}
        {started && <p className="mt-2 text-xs text-white/40">Changes apply to matches not yet started. Scoring rules are locked once the tournament starts.</p>}
      </Card>
      {started && (
        <>
          <SectionTitle>Group tie-breaks & knockout draw</SectionTitle>
          <Card className="space-y-5 p-4">
            <TieBreakEditor cfg={cfg} onChange={changeConfig} />
            <KoDrawEditor cfg={cfg} onChange={changeConfig} />
            {d.matches.some((m) => m.stage === 'ko') && <p className="text-xs text-white/40">The knockout is already drawn – a new draw setting is used if you generate it again.</p>}
          </Card>
        </>
      )}

      {started && cfg.handicaps && <><SectionTitle>Handicaps</SectionTitle><HandicapsEditor s={s} /></>}

      <SectionTitle>Players</SectionTitle>
      <Card className="flex flex-wrap gap-1.5 p-4">
        {[...d.players].sort((a, b) => a.name.localeCompare(b.name)).map((p) => (
          <button key={p.id} onClick={() => setRenaming(p)} className="rounded-full bg-board-700 px-3 py-1 text-sm hover:bg-board-600">✎ {p.name}</button>
        ))}
      </Card>

      <SectionTitle>Data</SectionTitle>
      <Card className="flex flex-wrap gap-2 p-4">
        <Button onClick={exportAll}>Export statistics (CSV)</Button>
        <Button onClick={() => downloadFile(`${d.tournament.name}.json`, JSON.stringify(d, null, 2), 'application/json')}>Export full data (JSON)</Button>
      </Card>

      <SectionTitle>Danger zone</SectionTitle>
      <Card className="flex flex-wrap gap-2 border-flight-500/20 p-4">
        {started && (
          <Button variant="danger" onClick={async () => {
            if (await confirm({ title: 'Return to setup?', body: 'Every fixture, score and knockout match in this tournament will be deleted so groups can be edited again.', confirm: 'Delete fixtures & return', danger: true })) { await s.backToSetup(); nav(`/t/${s.id}/setup`); }
          }}>Return to group setup</Button>
        )}
        <Button variant="danger" onClick={async () => {
          if (await confirm({ title: `Delete ${d.tournament.name}?`, body: 'The tournament and all its matches and statistics will be permanently deleted. Player profiles remain.', confirm: 'Delete tournament', danger: true })) {
            await backend.deleteTournament(s.id); memberships.forget(s.id); nav('/');
          }
        }}>Delete tournament</Button>
      </Card>
      <RenameModal s={s} player={renaming} onClose={() => setRenaming(null)} />
    </div>
  );
}
