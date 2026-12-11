import type { TieBreaker, TournamentConfig } from '../lib/types';
import { Field, Input, Segmented, Stepper, Toggle } from './ui';

const TB_LABEL: Record<TieBreaker, string> = { points: 'Points', legDiff: 'Leg difference', legsFor: 'Legs won', h2h: 'Head-to-head', avg: '3-dart average (group matches)' };
const ALL_TB: TieBreaker[] = ['legDiff', 'legsFor', 'h2h', 'avg'];

export function LengthsEditor({ cfg, onChange, knockoutRounds }: { cfg: TournamentConfig; onChange: (p: Partial<TournamentConfig>) => void; knockoutRounds?: string[] }) {
  const rows: [string, string][] = [['group', 'Group stage'], ['R16', 'Last 16'], ['QF', 'Quarter-finals'], ['SF', 'Semi-finals'], ['F', 'Final']];
  if (cfg.thirdPlace) rows.push(['3P', 'Third-place playoff']);
  if (cfg.plate) rows.push(['plate', 'Plate matches']);
  const shown = knockoutRounds ? rows.filter(([k]) => k === 'group' || k === 'plate' || k === '3P' || knockoutRounds.includes(k)) : rows;
  return (
    <div className="divide-y divide-white/5">
      {shown.map(([k, label]) => (
        <div key={k} className="flex items-center justify-between py-2">
          <span className="text-sm">{label}<span className="block text-xs text-white/40">Best of {cfg.lengths[k] ?? 5} legs</span></span>
          <Stepper value={cfg.lengths[k] ?? 5} min={1} max={31} step={2} onChange={(v) => onChange({ lengths: { ...cfg.lengths, [k]: v } })} />
        </div>
      ))}
    </div>
  );
}

export default function ConfigEditor({ cfg, onChange, lockedStructure }: { cfg: TournamentConfig; onChange: (p: Partial<TournamentConfig>) => void; lockedStructure?: boolean }) {
  return (
    <div className="space-y-5">
      <div className="space-y-3">
        <Field label="Starting score">
          <div className="flex gap-2">
            <div className="flex-1"><Segmented value={[301, 501, 701].includes(cfg.startScore) ? cfg.startScore : 0} onChange={(v) => v && onChange({ startScore: v })} options={[{ value: 301, label: '301' }, { value: 501, label: '501' }, { value: 701, label: '701' }]} /></div>
            <Input className="w-24 text-center" type="number" min={101} max={1001} value={cfg.startScore} onChange={(e) => onChange({ startScore: Math.max(2, parseInt(e.target.value || '0', 10)) })} />
          </div>
        </Field>
        <Field label="Finish rule">
          <Segmented value={cfg.outRule} onChange={(v) => onChange({ outRule: v })} options={[{ value: 'double', label: 'Double out' }, { value: 'master', label: 'Master out' }, { value: 'straight', label: 'Straight out' }]} />
        </Field>
        <Field label="Start rule">
          <Segmented value={cfg.inRule ?? 'straight'} onChange={(v) => onChange({ inRule: v })} options={[{ value: 'straight', label: 'Straight in' }, { value: 'double', label: 'Double in' }]} />
        </Field>
      </div>

      {!lockedStructure && (
        <div className="space-y-1">
          <h3 className="text-xs uppercase tracking-wide text-white/50">Structure</h3>
          <div className="flex items-center justify-between py-1"><span className="text-sm">Groups</span><Stepper value={cfg.numGroups} min={1} max={16} onChange={(v) => onChange({ numGroups: v })} /></div>
          <div className="flex items-center justify-between py-1"><span className="text-sm">Players per group</span><Stepper value={cfg.playersPerGroup} min={2} max={16} onChange={(v) => onChange({ playersPerGroup: v })} /></div>
          <div className="flex items-center justify-between py-1"><span className="text-sm">Qualify per group</span><Stepper value={cfg.qualifiersPerGroup} min={1} max={cfg.playersPerGroup} onChange={(v) => onChange({ qualifiersPerGroup: v })} /></div>
          <p className="text-xs text-white/40">{cfg.numGroups * cfg.playersPerGroup} players · {cfg.numGroups * cfg.qualifiersPerGroup} go through to the knockout</p>
        </div>
      )}

      <div>
        <h3 className="text-xs uppercase tracking-wide text-white/50 mb-1">Match lengths (legs)</h3>
        <LengthsEditor cfg={cfg} onChange={onChange} />
      </div>

      <div className="space-y-3">
        <h3 className="text-xs uppercase tracking-wide text-white/50">League table</h3>
        <Field label="Points for a win">
          <Segmented value={cfg.pointsWin} onChange={(v) => onChange({ pointsWin: v })} options={[{ value: 2, label: '2 points' }, { value: 3, label: '3 points' }]} />
        </Field>
        <TieBreakEditor cfg={cfg} onChange={onChange} />
      </div>

      <KoDrawEditor cfg={cfg} onChange={onChange} />

      <div className="divide-y divide-white/5">
        <Toggle label="Alternate who throws first each leg" checked={cfg.alternateStart} onChange={(v) => onChange({ alternateStart: v })} />
        <Toggle label="New bull-up for a deciding leg" checked={cfg.decidingLegBullUp} onChange={(v) => onChange({ decidingLegBullUp: v })} />
        <Toggle label="Third-place playoff" checked={cfg.thirdPlace} onChange={(v) => onChange({ thirdPlace: v })} />
        <Toggle label="Plate competition for non-qualifiers" checked={cfg.plate} onChange={(v) => onChange({ plate: v })} />
      </div>
    </div>
  );
}

export function TieBreakEditor({ cfg, onChange }: { cfg: TournamentConfig; onChange: (p: Partial<TournamentConfig>) => void }) {
  const tbs = cfg.tieBreakers;
  const move = (i: number, d: number) => {
    const next = [...tbs]; const j = i + d;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    onChange({ tieBreakers: next });
  };
  return (
    <div>
      <span className="text-xs uppercase tracking-wide text-white/50">Tie-break order (after points)</span>
      <ol className="mt-1 space-y-1">
        {tbs.map((t, i) => (
          <li key={t} className="flex items-center gap-2 rounded-lg bg-board-800 px-3 py-1.5 text-sm">
            <span className="w-5 text-white/40">{i + 1}.</span><span className="flex-1">{TB_LABEL[t]}</span>
            <button type="button" className="px-2 text-white/60" onClick={() => move(i, -1)}>▲</button>
            <button type="button" className="px-2 text-white/60" onClick={() => move(i, 1)}>▼</button>
            <button type="button" aria-label={`Remove ${TB_LABEL[t]}`} className="px-2 text-white/40 hover:text-flight-400" onClick={() => onChange({ tieBreakers: tbs.filter((x) => x !== t) })}>✕</button>
          </li>
        ))}
        {ALL_TB.filter((t) => !tbs.includes(t)).map((t) => (
          <li key={t}>
            <button type="button" className="w-full rounded-lg border border-dashed border-white/15 px-3 py-1.5 text-left text-sm text-white/60 hover:text-white" onClick={() => onChange({ tieBreakers: [...tbs, t] })}>+ Add {TB_LABEL[t]}</button>
          </li>
        ))}
        <li className="px-3 text-xs text-white/40">{tbs.length + 1}. Still level → flagged for a deciding playoff (admin sets order)</li>
      </ol>
    </div>
  );
}

export function KoDrawEditor({ cfg, onChange }: { cfg: TournamentConfig; onChange: (p: Partial<TournamentConfig>) => void }) {
  return (
    <div className="space-y-2">
      <h3 className="text-xs uppercase tracking-wide text-white/50">Knockout draw</h3>
      <Segmented value={cfg.koDraw ?? 'seeded'} onChange={(v) => onChange({ koDraw: v })} options={[{ value: 'seeded', label: 'Seeded' }, { value: 'ranked', label: 'Ranked' }, { value: 'random', label: 'Random draw' }]} />
      <p className="text-xs text-white/40">{{
        seeded: 'Group winners are the top seeds (group A winner first), then runners-up. Winners meet runners-up in the first round and get any byes.',
        ranked: 'Seeds by group finish, then by record across all groups (points per match, leg difference, legs won, average) – the best group winner is the No. 1 seed.',
        random: 'A random draw when the knockout is generated – anyone can meet anyone, and byes go at random. Players from the same group are kept apart in the first round where possible.',
      }[cfg.koDraw ?? 'seeded']}</p>
    </div>
  );
}
