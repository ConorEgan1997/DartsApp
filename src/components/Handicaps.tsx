import type { TournamentStore } from '../lib/store';
import { Card, Toggle, cx } from './ui';

/** Per-player starting scores. Editable only during setup (results would change otherwise). */
export function HandicapsEditor({ s }: { s: TournamentStore }) {
  const cfg = s.cfg;
  const on = !!cfg.handicaps;
  const locked = s.t.status !== 'setup';
  const players = s.data!.entrants.map((e) => e.player_id).sort((a, b) => s.name(a).localeCompare(s.name(b)));
  const options = Array.from({ length: 13 }, (_, i) => cfg.startScore - 300 + i * 50).filter((v) => v >= 101 && v <= 1001);
  const set = (pid: string, v: number) => {
    const h = { ...(cfg.handicaps ?? {}) };
    if (v === cfg.startScore) delete h[pid]; else h[pid] = v;
    s.updateConfig({ handicaps: h });
  };
  if (locked && !on) return null;
  return (
    <Card className="p-4">
      {!locked && <Toggle label="Handicaps – let players start from different scores" checked={on} onChange={(v) => s.updateConfig({ handicaps: v ? {} : undefined })} />}
      {locked && <div className="mb-1 text-sm font-semibold">Handicaps</div>}
      {on && (
        <>
          <p className="mb-2 mt-1 text-xs text-white/45">{locked ? 'Locked now the tournament has started.' : `Everyone starts on ${cfg.startScore} unless you change it. Lower = easier (e.g. 401 gives a 100-point start).`}</p>
          <div className="grid grid-cols-2 gap-1.5">
            {players.map((pid) => {
              const v = cfg.handicaps?.[pid] ?? cfg.startScore;
              return (
                <label key={pid} className={cx('flex items-center justify-between gap-2 rounded-lg px-3 py-1.5 text-sm', v !== cfg.startScore ? 'bg-oche-500/10' : 'bg-board-800')}>
                  <span className="truncate">{s.name(pid)}</span>
                  <select disabled={locked} value={v} onChange={(e) => set(pid, +e.target.value)} className="rounded bg-board-700 px-1 py-0.5 font-display text-base disabled:opacity-70" aria-label={`${s.name(pid)} starts on`}>
                    {[...new Set([...options, v])].sort((a, b) => a - b).map((o) => <option key={o} value={o}>{o}</option>)}
                  </select>
                </label>
              );
            })}
          </div>
        </>
      )}
    </Card>
  );
}
