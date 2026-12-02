// Night plan: start and finish times, who arrives late or leaves early, and a planned flow for the
// whole night (every match with a board and a time, the knockout included) with the estimated finish.
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { TournamentStore } from '../lib/store';
import { DEFAULT_LEG_MINS, DEFAULT_REST_MINS, planNight, suggestions, type Plan, type PlanItem } from '../lib/schedule';
import { roundLabel } from '../lib/tournament';
import { Button, Card, Field, Input, Pill, SectionTitle, cx, toastOk, useConfirm } from '../components/ui';

const hhmm = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export default function NightPlan({ s }: { s: TournamentStore }) {
  const d = s.data!;
  const sc = s.cfg.schedule ?? {};
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  // the plan depends on matches, players and settings – not on each dart
  const plan = useMemo(() => planNight(d, now), [d.matches, d.entrants, d.groups, d.tournament.config, now]);
  const tips = useMemo(() => (plan.overBy ? suggestions(d, now) : []), [plan]);
  const started = d.tournament.status !== 'setup';
  const finished = d.tournament.status === 'complete';

  return (
    <div className="space-y-4">
      <p className="text-sm text-white/60">Set the times for the night and when anyone is arriving late or leaving early. The plan lays every match out on your boards, knockout included, and updates as the night goes. The board caller follows it: players aren't called until they're marked here, and anyone leaving early gets their matches first.</p>

      <Card className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-4">
        <Field label="Start"><Input type="time" aria-label="Start time" value={sc.start ?? ''} onChange={(e) => s.setSchedule({ start: e.target.value || undefined })} /></Field>
        <Field label="Finish by"><Input type="time" aria-label="Finish by" value={sc.finishBy ?? ''} onChange={(e) => s.setSchedule({ finishBy: e.target.value || undefined })} /></Field>
        <Field label="Minutes per leg" hint={plan.learned ? `Using ${plan.legMins} – learned from tonight's matches` : undefined}>
          <Input type="number" min={1} max={20} step={0.5} value={sc.legMins ?? DEFAULT_LEG_MINS} onChange={(e) => s.setSchedule({ legMins: Math.max(1, Number(e.target.value) || DEFAULT_LEG_MINS) })} />
        </Field>
        <Field label="Rest between matches (min)">
          <Input type="number" min={0} max={30} value={sc.restMins ?? DEFAULT_REST_MINS} onChange={(e) => s.setSchedule({ restMins: Math.max(0, Number(e.target.value) || 0) })} />
        </Field>
      </Card>

      <Summary s={s} plan={plan} tips={tips} finished={finished} />
      <Players s={s} plan={plan} />
      <Timeline s={s} plan={plan} started={started} />
    </div>
  );
}

function Summary({ s, plan, tips, finished }: { s: TournamentStore; plan: Plan; tips: ReturnType<typeof suggestions>; finished: boolean }) {
  const confirm = useConfirm();
  const sc = s.cfg.schedule ?? {};
  const ko = plan.items.filter((i) => i.stage !== 'group');
  const apply = async (t: (typeof tips)[number]) => {
    if (t.id === 'board') return;
    if (!(await confirm({ title: t.text + '?', body: `Planned finish moves to about ${hhmm(t.finish)} (${t.saves} min earlier). Only matches that haven't started change.`, confirm: 'Apply' }))) return;
    if (t.id === 'group') await s.shortenMatches({ group: t.whatIf.groupBestOf });
    if (t.id === 'ko') await s.shortenMatches({ koDelta: -2 });
    if (t.id === 'rest') await s.setSchedule({ restMins: 0 });
    toastOk('Plan updated');
  };
  if (finished) return <Card className="p-4 text-oche-400">The tournament has finished.</Card>;
  return (
    <Card className={cx('p-4', plan.overBy ? 'border-flight-500/40' : sc.finishBy ? 'border-oche-500/40' : '')}>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
        <div>
          <div className="text-xs uppercase tracking-widest text-white/45">Planned finish</div>
          <div className={cx('font-display text-5xl font-extrabold leading-none tabular', plan.overBy ? 'text-flight-400' : 'text-oche-400')} data-testid="plan-finish">{hhmm(plan.finish)}</div>
        </div>
        <div className="space-y-0.5 text-sm text-white/60">
          {sc.finishBy && <div>{plan.overBy ? <b className="text-flight-400">{plan.overBy} min over</b> : <b className="text-oche-400">On time</b>} (finish by {sc.finishBy})</div>}
          {plan.start > Date.now() + 60_000 && <div>Plan starts at <b className="text-white/80">{hhmm(plan.start)}</b>{plan.start - Date.now() > 12 * 3600_000 ? ' tomorrow' : ''}</div>}
          {plan.groupsEnd && <div>Groups done ~{hhmm(plan.groupsEnd)}{ko.length ? ` · knockout ${ko.length} match${ko.length > 1 ? 'es' : ''}` : ''}</div>}
          <div>{plan.boards.length} board{plan.boards.length > 1 ? 's' : ''} · {plan.legMins} min a leg{plan.learned ? ' (learned)' : ''}</div>
        </div>
      </div>
      {plan.warnings.length > 0 && (
        <ul className="mt-3 space-y-1 text-sm">
          {plan.warnings.map((w, i) => <li key={i} className={w.level === 'warn' ? 'text-flight-400' : 'text-white/50'}>{w.level === 'warn' ? '⚠︎ ' : 'ℹ︎ '}{w.text}</li>)}
        </ul>
      )}
      {tips.length > 0 && (
        <div className="mt-3 space-y-1.5">
          <div className="text-xs uppercase tracking-wide text-white/45">To finish earlier</div>
          {tips.map((t) => (
            <div key={t.id} className="flex items-center gap-2 rounded-lg bg-board-800 px-3 py-2 text-sm">
              <span className="flex-1">{t.text} → <b>{hhmm(t.finish)}</b> <span className="text-white/45">({t.saves} min earlier)</span></span>
              {t.id === 'board' ? <Link to={`/t/${s.id}/admin`} className="text-xs text-oche-400 underline">Boards</Link>
                : <Button className="px-2.5 py-1 text-xs" onClick={() => apply(t)}>Apply</Button>}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

function Players({ s, plan }: { s: TournamentStore; plan: Plan }) {
  const d = s.data!;
  const times = s.cfg.schedule?.players ?? {};
  const [q, setQ] = useState('');
  const rows = [...d.entrants].map((e) => e.player_id).sort((a, b) => s.name(a).localeCompare(s.name(b)))
    .filter((p) => s.name(p).toLowerCase().includes(q.toLowerCase()));
  const mine = (pid: string) => plan.items.filter((i) => i.p1 === pid || i.p2 === pid);
  const lateFor = new Set(plan.warnings.flatMap((w) => w.players ?? []));
  return (
    <>
      <SectionTitle right={<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" className="w-28 rounded-lg bg-board-800 px-2 py-1 text-xs outline-none" />}>Players</SectionTitle>
      <Card className="divide-y divide-white/5 p-0">
        <div className="grid grid-cols-[minmax(0,1fr)_6.75rem_6.75rem] gap-2 px-3 py-2 text-[11px] uppercase tracking-wide text-white/40 sm:grid-cols-[1fr_6rem_6rem_9rem]">
          <span>Player</span><span>Arrives</span><span>Leaves by</span><span className="hidden sm:block">Planned</span>
        </div>
        {rows.map((pid) => {
          const t = times[pid] ?? {};
          const ms = mine(pid);
          const first = ms.length ? Math.min(...ms.map((i) => i.start)) : null;
          const last = ms.length ? Math.max(...ms.map((i) => i.end)) : null;
          return (
            <div key={pid} data-player={s.name(pid)} className="grid grid-cols-[minmax(0,1fr)_6.75rem_6.75rem] items-center gap-2 px-3 py-2 text-sm sm:grid-cols-[1fr_6rem_6rem_9rem]">
              <div className="min-w-0">
                <div className="truncate font-medium">{s.name(pid)}</div>
                <div className="flex flex-wrap items-center gap-1 text-[11px] text-white/45">
                  {t.arrive && (t.here ? <Pill tone="green">Here</Pill> : (
                    <button onClick={() => { s.setPlayerTimes(pid, { here: true }); toastOk(`${s.name(pid)} is here`); }} className="rounded-full bg-oche-500 px-2 py-0.5 font-semibold text-board-950">Mark here</button>
                  ))}
                  <span className="sm:hidden">{first ? `${ms.length} to play · ${hhmm(first)}–${hhmm(last!)}` : ''}</span>
                </div>
              </div>
              <Input type="time" aria-label={`${s.name(pid)} arrives`} className="px-1.5 py-1 text-sm" value={t.arrive ?? ''} onChange={(e) => s.setPlayerTimes(pid, { arrive: e.target.value || undefined, here: e.target.value ? false : undefined })} />
              <Input type="time" aria-label={`${s.name(pid)} leaves by`} className="px-1.5 py-1 text-sm" value={t.leave ?? ''} onChange={(e) => s.setPlayerTimes(pid, { leave: e.target.value || undefined })} />
              <span className={cx('hidden text-xs sm:block', lateFor.has(pid) ? 'text-flight-400' : 'text-white/50')}>{first ? `${ms.length} · ${hhmm(first)}–${hhmm(last!)}` : '—'}</span>
            </div>
          );
        })}
      </Card>
      <p className="text-xs text-white/40">A player with an arrival time isn't called until you tap <b>Mark here</b> (also in the command centre). Clear a time to remove it.</p>
    </>
  );
}

function Timeline({ s, plan, started }: { s: TournamentStore; plan: Plan; started: boolean }) {
  const [view, setView] = useState<'time' | 'board'>('time');
  const groupIds = plan.items.filter((i) => i.stage === 'group' && i.status === 'planned' && !i.virtual).map((i) => i.id);
  const confirm = useConfirm();
  const useOrder = async () => {
    if (!(await confirm({ title: 'Use this order?', body: 'Group fixtures that haven’t been called are re-numbered to match the plan, so the board caller follows it. Nothing else changes.', confirm: 'Use plan order' }))) return;
    const n = s.applyPlanOrder(groupIds);
    toastOk(`${n} fixtures re-ordered`);
  };
  const row = (i: PlanItem) => (
    <div key={i.id} className="grid grid-cols-[5.5rem_2.5rem_1fr_auto] items-center gap-2 px-3 py-1.5 text-sm">
      <span className="tabular text-white/60">{hhmm(i.start)}–{hhmm(i.end)}</span>
      <span className="font-display text-lg font-bold text-oche-400">{i.board.startsWith('+') ? '+' : i.board}</span>
      <span className="min-w-0 truncate">{i.label}<span className="ml-1.5 text-[11px] text-white/35">{i.stage === 'group' ? `${s.data!.groups.find((g) => s.data!.matches.find((m) => m.id === i.id)?.group_id === g.id)?.name ?? ''} · ` : i.p1 && i.p2 ? `${i.stage === 'plate' ? 'Plate ' : ''}${i.round === '3P' ? '3rd place' : roundLabel(i.round)} · ` : ''}Bo{i.bestOf}</span></span>
      {i.status === 'live' ? <Pill tone="green">Live</Pill> : i.status === 'called' ? <Pill tone="amber">Called</Pill> : <span />}
    </div>
  );
  return (
    <>
      <SectionTitle right={
        <div className="flex gap-1">
          {(['time', 'board'] as const).map((v) => <button key={v} onClick={() => setView(v)} className={cx('rounded-full px-2.5 py-0.5 text-xs', view === v ? 'bg-oche-500 font-semibold text-board-950' : 'bg-board-700 text-white/60')}>{v === 'time' ? 'By time' : 'By board'}</button>)}
        </div>
      }>Planned flow</SectionTitle>
      {started && groupIds.length > 1 && <Button className="w-full sm:w-auto" onClick={useOrder}>Use this order for the board caller</Button>}
      {plan.items.length === 0 ? <Card className="p-4 text-white/50">Put players into groups to see the plan.</Card>
        : view === 'time' ? <Card className="divide-y divide-white/5 p-0">{plan.items.map(row)}</Card>
        : (
          <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))' }}>
            {plan.boards.map((b) => (
              <Card key={b} className="divide-y divide-white/5 p-0">
                <div className="px-3 py-2 font-display text-lg font-bold">Board {b.startsWith('+') ? `(extra ${b.slice(1)})` : b}</div>
                {plan.items.filter((i) => i.board === b).map(row)}
              </Card>
            ))}
          </div>
        )}
      <p className="text-xs text-white/40">Times are estimates: legs × minutes per leg (Bo3 ≈ 2.7 legs), plus rest between a player's matches. Knockout players show once the groups are done.</p>
    </>
  );
}
