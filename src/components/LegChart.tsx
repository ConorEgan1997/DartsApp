// "Worm" chart: each player's remaining score after every visit, plotted against darts thrown.
import { useState } from 'react';
import type { MatchState } from '../lib/scoring';
import { cx } from './ui';

const C1 = '#22c55e', C2 = '#38bdf8';

export function LegChart({ st, name, start, initialLeg }: { st: MatchState; name: (id: string) => string; start: (pid: string) => number; initialLeg?: number }) {
  const legs = st.legs.filter((l) => l.visits.length);
  const [sel, setSel] = useState(initialLeg ?? (legs[legs.length - 1]?.legNo ?? 1));
  const leg = legs.find((l) => l.legNo === sel) ?? legs[legs.length - 1];
  if (!leg) return null;
  const series = [st.p1, st.p2].map((pid) => {
    let darts = 0;
    const pts: { x: number; y: number; bust: boolean; checkout: boolean; scored: number }[] = [{ x: 0, y: start(pid), bust: false, checkout: false, scored: 0 }];
    for (const v of leg.visits.filter((v) => v.visit.player_id === pid)) { darts += v.darts; pts.push({ x: darts, y: v.after, bust: v.bust, checkout: v.checkout, scored: v.scored }); }
    return { pid, pts };
  });
  const maxX = Math.max(9, ...series.flatMap((s) => s.pts.map((p) => p.x)));
  const maxY = Math.max(...series.map((s) => s.pts[0].y));
  const W = 320, H = 170, L = 34, B = 20, T = 8, R = 8;
  const x = (v: number) => L + (v / maxX) * (W - L - R);
  const y = (v: number) => T + (1 - v / maxY) * (H - T - B);
  const ticks = [0, Math.round(maxY / 2), maxY];
  return (
    <div>
      {legs.length > 1 && (
        <div className="no-scrollbar mb-2 flex gap-1 overflow-x-auto">
          {legs.map((l) => (
            <button key={l.legNo} onClick={() => setSel(l.legNo)} className={cx('whitespace-nowrap rounded-full px-2.5 py-1 text-xs', l.legNo === leg.legNo ? 'bg-oche-500 font-semibold text-board-950' : 'bg-board-700 text-white/70')}>
              Leg {l.legNo}{l.winner ? ` · ${name(l.winner)}` : ''}
            </button>
          ))}
        </div>
      )}
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`Leg ${leg.legNo}: remaining score by darts thrown`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="rgba(255,255,255,0.07)" />
            <text x={L - 5} y={y(t) + 3} textAnchor="end" fontSize="9" fill="rgba(255,255,255,0.4)">{t}</text>
          </g>
        ))}
        {Array.from({ length: Math.floor(maxX / 3) + 1 }, (_, i) => i * 3).filter((d) => d % (maxX > 30 ? 6 : 3) === 0).map((d) => (
          <text key={d} x={x(d)} y={H - 6} textAnchor="middle" fontSize="9" fill="rgba(255,255,255,0.4)">{d}</text>
        ))}
        {series.map((s, i) => (
          <g key={s.pid}>
            <polyline points={s.pts.map((p) => `${x(p.x)},${y(p.y)}`).join(' ')} fill="none" stroke={i ? C2 : C1} strokeWidth="2.2" strokeLinejoin="round" />
            {s.pts.slice(1).map((p, k) => (
              <circle key={k} cx={x(p.x)} cy={y(p.y)} r={p.checkout ? 4.5 : p.bust ? 3.5 : 2.6} fill={p.bust ? '#ef4444' : p.checkout ? '#facc15' : i ? C2 : C1} stroke="#0d1112" strokeWidth="1">
                <title>{`${name(s.pid)}: ${p.bust ? 'bust' : p.scored} → ${p.y} (${p.x} darts)`}</title>
              </circle>
            ))}
          </g>
        ))}
      </svg>
      <div className="mt-1 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] text-white/55">
        <span><span className="mr-1 inline-block h-2 w-3 rounded-sm" style={{ background: C1 }} />{name(st.p1)}</span>
        <span><span className="mr-1 inline-block h-2 w-3 rounded-sm" style={{ background: C2 }} />{name(st.p2)}</span>
        <span><span className="mr-1 inline-block h-2 w-2 rounded-full bg-yellow-400" />checkout</span>
        <span><span className="mr-1 inline-block h-2 w-2 rounded-full bg-flight-500" />bust</span>
        <span className="text-white/35">score left ↕ · darts thrown ↔</span>
      </div>
    </div>
  );
}
