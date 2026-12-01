import { useState } from 'react';
import type { TournamentStore } from '../lib/store';
import { useRole } from '../lib/store';
import { groupStageComplete, roundLabel } from '../lib/tournament';
import type { Match, Stage } from '../lib/types';
import { MatchCard } from '../components/MatchCard';
import { Button, Empty, Modal, Select, SectionTitle, useConfirm } from '../components/ui';

export function Bracket({ s, stage, onEdit }: { s: TournamentStore; stage: Stage; onEdit?: (m: Match) => void }) {
  const ms = s.data!.matches.filter((m) => m.stage === stage);
  const main = ms.filter((m) => m.round !== '3P');
  const rounds = [...new Set(main.map((m) => m.round_index))].sort((a, b) => a - b);
  const third = ms.find((m) => m.round === '3P');
  return (
    <div className="no-scrollbar -mx-4 overflow-x-auto px-4">
      <div className="flex min-w-max gap-4">
        {rounds.map((ri) => {
          const list = main.filter((m) => m.round_index === ri).sort((a, b) => a.slot - b.slot);
          return (
            <div key={ri} className="flex w-60 flex-col">
              <div className="mb-2 text-center text-xs uppercase tracking-wide text-white/50">{roundLabel(list[0].round)} · Bo{list[0].best_of}</div>
              <div className="flex flex-1 flex-col justify-around gap-3">
                {list.map((m) => (
                  <div key={m.id} className="relative">
                    {m.round_index === 0 && (!m.player1_id || !m.player2_id) && m.status === 'complete'
                      ? <div className="rounded-xl border border-white/5 bg-board-900/50 px-3 py-3 text-sm text-white/50">{s.name(m.winner_id)} <span className="text-xs">– bye</span></div>
                      : <MatchCard s={s} m={m} />}
                    {onEdit && m.status === 'pending' && <button onClick={() => onEdit(m)} className="absolute -right-1 -top-2 rounded-full bg-board-700 px-2 text-xs text-white/70">edit</button>}
                  </div>
                ))}
              </div>
            </div>
          );
        })}
        {third && (
          <div className="flex w-60 flex-col justify-end">
            <div className="mb-2 text-center text-xs uppercase tracking-wide text-white/50">Third place · Bo{third.best_of}</div>
            <MatchCard s={s} m={third} />
          </div>
        )}
      </div>
    </div>
  );
}

export default function KnockoutPage({ s }: { s: TournamentStore }) {
  const d = s.data!;
  const { isAdmin } = useRole(s.id);
  const confirm = useConfirm();
  const [edit, setEdit] = useState<Match | null>(null);
  const hasKo = d.matches.some((m) => m.stage === 'ko');
  const hasPlate = d.matches.some((m) => m.stage === 'plate');
  const koStarted = d.matches.some((m) => m.stage !== 'group' && m.status !== 'pending' && m.player1_id && m.player2_id);

  const generate = async () => {
    const complete = groupStageComplete(d);
    const ok = await confirm({
      title: hasKo ? 'Regenerate knockout?' : 'Generate knockout bracket?',
      body: (complete ? '' : 'Not every group match is finished – the bracket will use the current tables. ') + (hasKo ? 'The existing bracket will be replaced.' : `Top ${d.tournament.config.qualifiersPerGroup} from each group qualify.`),
      confirm: 'Generate', danger: !complete || hasKo,
    });
    if (ok) await s.generateKnockout();
  };

  const entrants = d.entrants.map((e) => e.player_id);
  return (
    <div>
      {isAdmin && d.tournament.status !== 'complete' && !koStarted && (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <Button variant={groupStageComplete(d) ? 'primary' : 'secondary'} onClick={generate}>{hasKo ? 'Regenerate bracket from tables' : 'Generate knockout bracket'}</Button>
          {!groupStageComplete(d) && <span className="text-xs text-white/40">Group stage still in progress</span>}
        </div>
      )}
      {!hasKo ? <Empty>The knockout bracket appears once the group stage is complete.</Empty> : <Bracket s={s} stage="ko" onEdit={isAdmin ? setEdit : undefined} />}
      {hasPlate && <><SectionTitle>Plate</SectionTitle><Bracket s={s} stage="plate" onEdit={isAdmin ? setEdit : undefined} /></>}

      <Modal open={!!edit} onClose={() => setEdit(null)} title="Adjust bracket slot">
        {edit && (
          <div className="space-y-3">
            {(['player1_id', 'player2_id'] as const).map((k, i) => (
              <Select key={k} className="w-full" value={edit[k] ?? ''} onChange={(e) => setEdit({ ...edit, [k]: e.target.value || null })}>
                <option value="">{i ? 'Player 2' : 'Player 1'} – TBC / bye</option>
                {entrants.map((p) => <option key={p} value={p}>{s.name(p)}</option>)}
              </Select>
            ))}
            <Button variant="primary" className="w-full" onClick={async () => { await s.updateMatch(edit.id, { player1_id: edit.player1_id, player2_id: edit.player2_id }); setEdit(null); }}>Save</Button>
          </div>
        )}
      </Modal>
    </div>
  );
}
