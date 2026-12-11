// A one-off game: two players, any start score, in/out rules, length and who throws first – no
// tournament to set up. Under the hood it's a tiny hidden tournament with one match, so scoring,
// corrections, stats and sharing all work the same. One-off games stay out of rankings and learning.
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { backend, memberships } from '../lib/backend';
import { useTournament } from '../lib/store';
import { defaultConfig } from '../lib/tournament';
import type { OutRule, Player } from '../lib/types';
import { Button, Card, Field, Input, Segmented, Spinner, toastErr } from '../components/ui';
import { Logo } from '../components/Logo';

export interface QuickSettings {
  p1: string; p2: string; start: number; inRule: 'straight' | 'double'; outRule: OutRule; bestOf: number; first: 'bull' | 'p1' | 'p2' | 'random';
}
const LAST = 'oche-quick-last';
const pending = (id: string) => `oche-quick-setup-${id}`;
const load = (): QuickSettings => {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(LAST) || '{}') }; } catch { return DEFAULTS; }
};
const DEFAULTS: QuickSettings = { p1: '', p2: '', start: 501, inRule: 'straight', outRule: 'double', bestOf: 3, first: 'bull' };

/** Start a one-off game (also used for Rematch). */
export async function startQuick(q: QuickSettings) {
  await backend.init();
  const cfg = {
    ...defaultConfig(), quick: true, startScore: q.start, inRule: q.inRule, outRule: q.outRule,
    numGroups: 0, boards: [], autoCall: false, alternateStart: true, decidingLegBullUp: q.first === 'bull',
    lengths: { ...defaultConfig().lengths, group: q.bestOf },
  };
  const pin = String(Math.floor(100000 + Math.random() * 900000)); // nobody needs it: this device is the admin
  const name = `${q.p1.trim()} v ${q.p2.trim()}`;
  const m = await backend.createTournament(name, pin, cfg);
  memberships.save({ ...m, name, quick: true });
  try { localStorage.setItem(LAST, JSON.stringify(q)); localStorage.setItem(pending(m.id), JSON.stringify(q)); } catch { /* ignore */ }
  return m.id;
}

export default function QuickGame() {
  const nav = useNavigate();
  const [q, setQ] = useState<QuickSettings>(load);
  const [library, setLibrary] = useState<Player[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { backend.init().then(() => backend.listPlayers()).then(setLibrary).catch(() => {}); }, []);
  const set = (p: Partial<QuickSettings>) => setQ((x) => ({ ...x, ...p }));
  const ok = q.p1.trim() && q.p2.trim() && q.p1.trim().toLowerCase() !== q.p2.trim().toLowerCase() && q.start >= 2 && q.start <= 9999;
  const go = async () => {
    setBusy(true);
    try { nav(`/q/${await startQuick(q)}`); } catch (e: any) { toastErr(e.message); setBusy(false); }
  };
  const names = useMemo(() => library.map((p) => p.name), [library]);
  return (
    <div className="board-bg min-h-screen px-4 py-5">
      <div className="mx-auto max-w-lg space-y-4">
        <div className="flex items-center gap-3"><Link to="/" className="text-2xl text-white/60" aria-label="Back">‹</Link><Logo size={28} /><h1 className="font-display text-2xl font-bold">One-off game</h1></div>
        <Card className="space-y-4 p-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Player 1"><Input aria-label="Player 1" list="quick-players" value={q.p1} onChange={(e) => set({ p1: e.target.value })} placeholder="Name" /></Field>
            <Field label="Player 2"><Input aria-label="Player 2" list="quick-players" value={q.p2} onChange={(e) => set({ p2: e.target.value })} placeholder="Name" /></Field>
            <datalist id="quick-players">{names.map((n) => <option key={n} value={n} />)}</datalist>
          </div>
          <Field label="Game">
            <div className="flex gap-2">
              <div className="flex-1"><Segmented value={[301, 501, 701].includes(q.start) ? q.start : 0} onChange={(v) => v && set({ start: v })} options={[{ value: 301, label: '301' }, { value: 501, label: '501' }, { value: 701, label: '701' }]} /></div>
              <Input aria-label="Start score" className="w-24 text-center" type="number" min={2} max={9999} value={q.start} onChange={(e) => set({ start: parseInt(e.target.value || '0', 10) })} />
            </div>
          </Field>
          <Field label="Start"><Segmented value={q.inRule} onChange={(v) => set({ inRule: v })} options={[{ value: 'straight', label: 'Straight in' }, { value: 'double', label: 'Double in' }]} /></Field>
          <Field label="Finish"><Segmented value={q.outRule} onChange={(v) => set({ outRule: v })} options={[{ value: 'double', label: 'Double out' }, { value: 'master', label: 'Master out' }, { value: 'straight', label: 'Straight out' }]} /></Field>
          <Field label="Length"><Segmented value={q.bestOf} onChange={(v) => set({ bestOf: v })} options={[1, 3, 5, 7, 9, 11].map((n) => ({ value: n, label: n === 1 ? '1 leg' : `Bo${n}` }))} /></Field>
          <Field label="Who throws first">
            <Segmented value={q.first} onChange={(v) => set({ first: v })} options={[{ value: 'bull', label: 'Bull-up' }, { value: 'p1', label: q.p1.trim() || 'Player 1' }, { value: 'p2', label: q.p2.trim() || 'Player 2' }, { value: 'random', label: 'Coin toss' }]} />
          </Field>
          <p className="text-xs text-white/40">Throw alternates each leg.{q.first === 'bull' ? ' A deciding leg starts with a bull-up.' : ''} One-off games don't count in rankings or the Order of Merit.</p>
          <Button variant="primary" className="w-full py-3 text-base" disabled={!ok || busy} onClick={go}>{busy ? 'Starting…' : 'Start game'}</Button>
        </Card>
      </div>
    </div>
  );
}

/** /q/:id – finishes setting up a one-off game, then opens its scoring screen. */
export function QuickStart() {
  const { id = '' } = useParams();
  const s = useTournament(id);
  const nav = useNavigate();
  useEffect(() => {
    if (s.loading || !s.data) return;
    if (s.data.matches.length) { nav(`/t/${id}/match/${s.data.matches[0].id}`, { replace: true }); return; }
    let q: QuickSettings | null = null;
    try { q = JSON.parse(localStorage.getItem(pending(id)) || 'null'); } catch { /* ignore */ }
    if (!q) { nav('/', { replace: true }); return; }
    backend.listPlayers().catch(() => [] as Player[]).then(async (lib) => {
      const find = (n: string) => lib.find((p) => p.name.trim().toLowerCase() === n.trim().toLowerCase());
      const mid = await s.setupQuick({ name: q!.p1.trim(), existing: find(q!.p1) }, { name: q!.p2.trim(), existing: find(q!.p2) }, q!.bestOf, q!.first);
      try { localStorage.removeItem(pending(id)); } catch { /* ignore */ }
      nav(`/t/${id}/match/${mid}`, { replace: true });
    }).catch((e) => toastErr(e.message));
  }, [s.loading, s.data?.matches.length]);
  return <Spinner />;
}

/** Rematch: same players and settings, the other player throws first (or a bull-up again). */
export function useRematch(id: string) {
  const nav = useNavigate();
  const s = useTournament(id);
  return async () => {
    const d = s.data!;
    const m = d.matches[0];
    const cfg = s.cfg;
    const p1 = s.name(m.player1_id), p2 = s.name(m.player2_id);
    const wasBull = cfg.decidingLegBullUp;
    const first: QuickSettings['first'] = wasBull ? 'bull' : m.bull_up_winner_id === m.player1_id ? 'p2' : 'p1';
    try {
      nav(`/q/${await startQuick({ p1, p2, start: cfg.startScore, inRule: cfg.inRule ?? 'straight', outRule: cfg.outRule, bestOf: m.best_of, first })}`);
    } catch (e: any) { toastErr(e.message); }
  };
}
