// "My night": for the player using this phone – what's next, roughly when, where, and who they mark.
// Worked out on the phone from the tournament it already has (plan included): no extra downloads.
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMe } from '../lib/me';
import { modelFor, planNight } from '../lib/schedule';
import type { TournamentStore } from '../lib/store';
import { groupTable, roundLabel } from '../lib/tournament';
import type { Match } from '../lib/types';
import { Card, Pill, cx } from './ui';

const hhmm = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export function MyNight({ s }: { s: TournamentStore }) {
  const me = useMe(s.id);
  const d = s.data!;
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(t); }, []);
  // the plan changes with games, not darts; refreshed each minute
  const plan = useMemo(() => (me ? planNight(d, now, {}, modelFor(d, s.modelData?.rows ?? [], now, s.untimedIds)) : null), [me, d.matches, d.tournament.config, d.entrants, Math.floor(now / 60_000)]);
  if (!me || !plan || d.tournament.status === 'setup' || d.tournament.status === 'complete') return null;
  const t = s.cfg.schedule?.players?.[me];
  const mine = d.matches.filter((m) => m.player1_id === me || m.player2_id === me);
  const left = mine.filter((m) => m.status !== 'complete' && m.player1_id && m.player2_id);
  const done = mine.filter((m) => m.status === 'complete');
  const opp = (m: Match) => s.name(m.player1_id === me ? m.player2_id : m.player1_id);
  const live = left.find((m) => m.status === 'live');
  const called = left.find((m) => m.status === 'pending' && m.board);
  const marking = d.matches.find((m) => m.marker_player_id === me && m.player1_id && m.player2_id && (m.status === 'live' || (m.status === 'pending' && m.board)));
  const planned = plan.items.filter((i) => (i.p1 === me || i.p2 === me) && i.status === 'planned').sort((a, b) => a.start - b.start);
  const next = planned[0];
  const nextMatch = next ? d.matches.find((m) => m.id === next.id) : undefined;
  const group = d.entrants.find((e) => e.player_id === me)?.group_id;
  const row = group ? groupTable(group, d, s.cfg).find((r) => r.playerId === me) : undefined;
  const wins = done.filter((m) => m.winner_id === me).length;
  const stage = (m: Match) => (m.stage === 'group' ? d.groups.find((g) => g.id === m.group_id)?.name ?? 'Group' : `${m.stage === 'plate' ? 'Plate ' : ''}${roundLabel(m.round)}`);
  const mins = (x: number) => Math.max(0, Math.round((x - now) / 60_000));

  let headline: JSX.Element;
  if (t?.gone) headline = <>You're marked as gone home.</>;
  else if (live) headline = <>Playing now: <b>v {opp(live)}</b>{live.board ? <> on <b>Board {live.board}</b></> : null}</>;
  else if (called) headline = <>You're up: <b>v {opp(called)}</b> on <b>Board {called.board}</b> – go to the oche</>;
  else if (marking) headline = <>You're marking <b>Board {marking.board}</b>: {s.name(marking.player1_id)} v {s.name(marking.player2_id)}</>;
  else if (next && nextMatch) headline = <>Next: <b>v {opp(nextMatch)}</b> around <b>{hhmm(next.start)}</b>{mins(next.start) > 0 ? ` (~${mins(next.start)} min)` : ' (any minute)'}</>;
  else if (next) headline = <>Next: <b>{next.label}</b> around <b>{hhmm(next.start)}</b></>;
  else if (left.length) headline = <>Your next game isn't planned yet{t?.arrive && !t.here ? ' – you\'re not marked as here' : ''}.</>;
  else headline = <>No games left for now{row ? ` – you finished ${ordinal(row.position)} in your group` : ''}.</>;

  return (
    <Card className={cx('mt-3 p-4', (live || called) && 'border-oche-500/50 bg-oche-500/5')} data-testid="my-night">
      <div className="mb-1 flex items-center gap-2 text-xs uppercase tracking-wide text-white/50">
        My night · {s.name(me)}
        {t?.arrive && !t.here && !t.gone && <Pill tone="amber">not marked here</Pill>}
      </div>
      <div className="text-lg leading-snug">{headline}</div>
      {marking && (live || called) && <div className="mt-1 text-sm text-sky-300">Also marking Board {marking.board} after.</div>}
      <div className="mt-3 grid grid-cols-3 gap-2 text-center text-xs text-white/45">
        <div><div className="font-display text-xl font-bold text-white">{wins}–{done.length - wins}</div>won–lost</div>
        <div><div className="font-display text-xl font-bold text-white">{left.length}</div>to play</div>
        <div><div className="font-display text-xl font-bold text-white">{row ? ordinal(row.position) : '–'}</div>in group</div>
      </div>
      {planned.length > 1 && (
        <ul className="mt-3 space-y-1 text-sm text-white/65">
          {planned.slice(next && nextMatch && !live && !called ? 1 : 0, 4).map((i) => {
            const m = d.matches.find((x) => x.id === i.id);
            return <li key={i.id} className="flex justify-between gap-2"><span className="truncate">{m ? `v ${opp(m)}` : i.label} <span className="text-white/35">· {m ? stage(m) : ''}</span></span><span className="tabular text-white/50">~{hhmm(i.start)}</span></li>;
          })}
        </ul>
      )}
      <div className="mt-2 text-[11px] text-white/35">Times are estimates and move as games finish. <Link to={`/players/${me}`} className="underline">My stats</Link></div>
    </Card>
  );
}
const ordinal = (n: number) => `${n}${n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th'}`;
