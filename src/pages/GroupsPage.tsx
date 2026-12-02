import { useMemo, useState } from 'react';
import type { TournamentStore } from '../lib/store';
import { useRole } from '../lib/store';
import { groupTable } from '../lib/tournament';
import { MatchCard } from '../components/MatchCard';
import { Button, Card, Modal, Pill, cx } from '../components/ui';

export default function GroupsPage({ s }: { s: TournamentStore }) {
  const d = s.data!;
  const { isAdmin } = useRole(s.id);
  const cfg = d.tournament.config;
  const [edit, setEdit] = useState<{ groupId: string; order: string[] } | null>(null);
  const groups = [...d.groups].sort((a, b) => a.position - b.position);

  // tables change only when results (or the rules) do – not on every dart
  const avgOn = cfg.tieBreakers.includes('avg') || cfg.koDraw === 'ranked';
  const tables = useMemo(() => new Map(groups.map((g) => [g.id, groupTable(g.id, d, cfg)])), [d.matches, d.entrants, cfg, avgOn ? d.visits : null]);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {groups.map((g) => {
        const table = tables.get(g.id)!;
        const showAvg = cfg.tieBreakers.includes('avg');
        const fixtures = d.matches.filter((m) => m.stage === 'group' && m.group_id === g.id).sort((a, b) => a.order_no - b.order_no);
        const complete = fixtures.length > 0 && fixtures.every((m) => m.status === 'complete');
        const overridden = !!cfg.groupOrderOverride?.[g.id];
        return (
          <Card key={g.id} className="p-4">
            <div className="mb-2 flex items-center gap-2">
              <h3 className="font-display text-2xl font-bold">{g.name}</h3>
              {complete && <Pill tone="green">Complete</Pill>}
              {overridden && <Pill tone="amber">Order set by admin</Pill>}
              <span className="flex-1" />
              {isAdmin && <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => setEdit({ groupId: g.id, order: table.map((r) => r.playerId) })}>Override order</Button>}
            </div>
            <div className="-mx-1 overflow-x-auto">
              <table className="w-full text-sm tabular">
                <thead className="text-[11px] uppercase text-white/40">
                  <tr><th className="px-1 text-left">#</th><th className="px-1 text-left">Player</th><th>P</th><th>W</th><th>L</th><th>LF</th><th>LA</th><th>LD</th><th className="text-oche-400">Pts</th>{showAvg && <th>Avg</th>}</tr>
                </thead>
                <tbody>
                  {table.map((r) => {
                    const q = r.position <= cfg.qualifiersPerGroup;
                    return (
                      <tr key={r.playerId} className={cx('border-t border-white/5', q && 'bg-oche-500/[0.06]')}>
                        <td className="px-1 py-1.5"><span className={cx('inline-block w-4', q ? 'text-oche-400 font-bold' : 'text-white/40')}>{r.position}</span></td>
                        <td className="px-1 font-medium">{s.name(r.playerId)} {r.tied && <span className="text-amber-300" title="Level on every tie-break – deciding playoff required">⚠︎</span>}</td>
                        <td className="text-center">{r.played}</td><td className="text-center">{r.won}</td><td className="text-center">{r.lost}</td>
                        <td className="text-center">{r.legsFor}</td><td className="text-center">{r.legsAgainst}</td>
                        <td className="text-center">{r.legDiff > 0 ? '+' : ''}{r.legDiff}</td>
                        <td className="text-center font-bold text-oche-400">{r.points}</td>
                        {showAvg && <td className="text-center text-white/60">{r.played ? (r.avg ?? 0).toFixed(1) : '–'}</td>}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="mt-1 text-[11px] text-white/35">Top {cfg.qualifiersPerGroup} qualify{table.some((r) => r.tied) ? ' · ⚠︎ level on all tie-breaks: play a deciding leg and set the order' : ''}</p>
            <div className="mt-3 space-y-2">{fixtures.map((m) => <MatchCard key={m.id} s={s} m={m} compact />)}</div>
          </Card>
        );
      })}
      <Modal open={!!edit} onClose={() => setEdit(null)} title="Set final group order">
        {edit && (
          <>
            <p className="mb-3 text-sm text-white/60">Use after a deciding playoff or to override qualification. Top {cfg.qualifiersPerGroup} qualify.</p>
            <ol className="space-y-1">
              {edit.order.map((pid, i) => (
                <li key={pid} className="flex items-center gap-2 rounded-lg bg-board-800 px-3 py-2">
                  <span className="w-5 text-white/40">{i + 1}</span><span className="flex-1">{s.name(pid)}</span>
                  {(['▲', '▼'] as const).map((a, k) => (
                    <button key={a} className="px-2" onClick={() => { const o = [...edit.order]; const j = i + (k ? 1 : -1); if (j < 0 || j >= o.length) return; [o[i], o[j]] = [o[j], o[i]]; setEdit({ ...edit, order: o }); }}>{a}</button>
                  ))}
                </li>
              ))}
            </ol>
            <div className="mt-4 flex gap-2">
              <Button className="flex-1" onClick={async () => { await s.overrideGroupOrder(edit.groupId, null); setEdit(null); }}>Use calculated order</Button>
              <Button variant="primary" className="flex-1" onClick={async () => { await s.overrideGroupOrder(edit.groupId, edit.order); setEdit(null); }}>Save order</Button>
            </div>
          </>
        )}
      </Modal>
    </div>
  );
}
