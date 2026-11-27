import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { backend, memberships } from '../lib/backend';
import { defaultConfig, groupName, uid } from '../lib/tournament';
import type { TournamentConfig } from '../lib/types';
import ConfigEditor from '../components/ConfigEditor';
import { Button, Card, Field, Input } from '../components/ui';
import { TopBar } from '../components/TopBar';

export default function CreateTournament() {
  const nav = useNavigate();
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [cfg, setCfg] = useState<TournamentConfig>(defaultConfig());
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const create = async () => {
    setErr(''); setBusy(true);
    try {
      await backend.init();
      const m = await backend.createTournament(name.trim(), pin, cfg);
      memberships.save({ ...m, name: name.trim() });
      await backend.insert('groups', Array.from({ length: cfg.numGroups }, (_, i) => ({ id: uid(), tournament_id: m.id, name: groupName(i), position: i })));
      nav(`/t/${m.id}/setup`);
    } catch (e: any) { setErr(e.message); setBusy(false); }
  };

  return (
    <div className="min-h-screen board-bg">
      <TopBar title="New tournament" back="/" />
      <div className="mx-auto max-w-xl px-4 pb-24 space-y-4">
        <Card className="p-5 space-y-3">
          <Field label="Tournament name"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Christmas Classic 2026" /></Field>
          <Field label="Admin PIN" hint="You'll need this to manage the tournament from another device. Players only need the tournament code.">
            <Input value={pin} onChange={(e) => setPin(e.target.value)} type="password" inputMode="numeric" placeholder="At least 4 characters" />
          </Field>
        </Card>
        <Card className="p-5"><ConfigEditor cfg={cfg} onChange={(p) => setCfg((c) => ({ ...c, ...p }))} /></Card>
        {err && <p className="text-sm text-flight-400">{err}</p>}
        <Button variant="primary" className="w-full py-3 text-base" disabled={!name.trim() || pin.length < 4 || busy} onClick={create}>Create & add players →</Button>
      </div>
    </div>
  );
}
