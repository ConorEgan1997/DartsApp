// Night plan: start and finish times, who arrives late or leaves early, and a planned flow for the
// whole night (every match with a board and a time, the knockout included) with the estimated finish.
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { TournamentStore } from '../lib/store';
import { attendanceSig, DEFAULT_LEG_MINS, DEFAULT_REST_MINS, groupOptions, modelFor, planNight, regroupBlocked, suggestions, type GroupOption, type Plan, type PlanItem } from '../lib/schedule';
import { roundLabel } from '../lib/tournament';
import { Button, Card, Field, Input, Modal, Pill, SectionTitle, Segmented, cx, toastErr, toastOk, useConfirm } from '../components/ui';

/** 'today', 'tomorrow' or e.g. 'Sat 5 Dec' */
function dayLabel(t: number) {
  const d0 = new Date(); d0.setHours(0, 0, 0, 0);
  const days = Math.round((new Date(t).setHours(0, 0, 0, 0) - d0.getTime()) / 86400_000);
  return days === 0 ? 'today' : days === 1 ? 'tomorrow' : new Date(t).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
}
const hhmm = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export default function NightPlan({ s }: { s: TournamentStore }) {
  const d = s.data!;
  const sc = s.cfg.schedule ?? {};
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  // players' history (match summaries) – loaded once, refreshed every 10 minutes
  // history is fetched once, again after a game here finishes or is reopened, and at least every 10 minutes
  useEffect(() => { s.loadModelData(); }, [s.modelData === null, Math.floor(now / 600_000)]);
  const history = s.modelData?.rows;
  // the model and plan depend on results, players, settings and history – not on each dart
  const model = useMemo(() => modelFor(d, history ?? [], now, s.reopenedIds), [d.matches, d.tournament.config, history, Math.floor(now / 300_000)]);
  const plan = useMemo(() => planNight(d, now, {}, model), [d.matches, d.entrants, d.groups, d.tournament.config, model, now]);
  const tips = useMemo(() => (plan.overBy ? suggestions(d, now, model) : []), [plan]);
  const started = d.tournament.status !== 'setup';
  const finished = d.tournament.status === 'complete';

  return (
    <div className="space-y-4">
      <p className="text-sm text-white/60">Set the times for the night and when anyone is arriving late or leaving early. The plan lays every match out on your boards, knockout included, and updates as the night goes. The board caller follows it: players aren't called until they're marked here, and anyone leaving early gets their matches first.</p>

      <Card className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-5">
        <Field label="Date" hint={sc.date ? undefined : 'Not set: the nearest night'}>
          <Input type="date" aria-label="Date" value={sc.date ?? ''} onChange={(e) => s.setSchedule({ date: e.target.value || undefined })} />
        </Field>
        <Field label="Start"><Input type="time" aria-label="Start time" value={sc.start ?? ''} onChange={(e) => s.setSchedule({ start: e.target.value || undefined })} /></Field>
        <Field label="Finish by"><Input type="time" aria-label="Finish by" value={sc.finishBy ?? ''} onChange={(e) => s.setSchedule({ finishBy: e.target.value || undefined })} /></Field>
        <Field label="Minutes per leg (until there's data)" hint={plan.learned ? `Learning from real matches now (~${plan.legMins} min an average leg)` : undefined}>
          <Input type="number" min={1} max={20} step={0.5} value={sc.legMins ?? DEFAULT_LEG_MINS} onChange={(e) => s.setSchedule({ legMins: Math.max(1, Number(e.target.value) || DEFAULT_LEG_MINS) })} />
        </Field>
        <Field label="Rest between matches (min)">
          <Input type="number" min={0} max={30} value={sc.restMins ?? DEFAULT_REST_MINS} onChange={(e) => s.setSchedule({ restMins: Math.max(0, Number(e.target.value) || 0) })} />
        </Field>
      </Card>

      <Card className="space-y-2 p-4">
        <div className="text-xs uppercase tracking-wide text-white/50">Game order</div>
        <Segmented value={sc.style ?? 'spread'} onChange={(v) => s.setSchedule({ style: v })}
          options={[{ value: 'spread', label: 'Spread games out' }, { value: 'fast', label: 'As fast as possible' }]} />
        <p className="text-xs text-white/40">{(sc.style ?? 'spread') === 'fast'
          ? 'Games go on the moment a board is free: no rest, back-to-back is fine (same group or player), and players with the most games left go first so nobody is left playing at the end. The board caller works the same way. Markers never hold a game up – someone free is asked to mark.'
          : 'Follows the fixture order and gives players a rest between games when another game is ready; back-to-back only when nothing else can go on.'}</p>
      </Card>
      <Summary s={s} plan={plan} tips={tips} finished={finished} />
      <HowItWorks s={s} plan={plan} />
      <Players s={s} plan={plan} />
      <Timeline s={s} plan={plan} started={started} />
      <ArrivalGroups s={s} plan={plan} model={model} now={now} />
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
          {plan.finishRange[1] - plan.finishRange[0] >= 120_000 && <div className="mt-1 text-xs text-white/50" data-testid="plan-range">likely {hhmm(plan.finishRange[0])}–{hhmm(plan.finishRange[1])}</div>}
        </div>
        <div className="space-y-0.5 text-sm text-white/60">
          {sc.finishBy && <div>{plan.overBy ? <b className="text-flight-400">{plan.overBy} min over</b> : <b className="text-oche-400">On time</b>} (finish by {sc.finishBy})</div>}
          {plan.start > Date.now() + 60_000 && <div>Plan starts <b className="text-white/80">{dayLabel(plan.start)} {hhmm(plan.start)}</b></div>}
          {plan.groupsEnd && <div>Groups done ~{hhmm(plan.groupsEnd)}{ko.length ? ` · knockout ${ko.length} match${ko.length > 1 ? 'es' : ''}` : ''}</div>}
          <div>{plan.boards.length} board{plan.boards.length > 1 ? 's' : ''} · ~{plan.legMins} min an average leg{plan.learned ? ' (learned)' : ''}</div>
          {plan.accuracy && <div>Tonight's predictions: <b className="text-white/80">±{plan.accuracy.mae} min</b> a match ({plan.accuracy.n} played)</div>}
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
                  <PlayerStatus s={s} pid={pid} />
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
      <p className="text-xs text-white/40">A player who's <b>not here</b> isn't called until you mark them <b>here</b> (also in the command centre). <b>Gone home</b>: never called again, and their matches are flagged for a walkover or void. Clear a time to remove it.</p>
      <ResetPlan s={s} />
    </>
  );
}

function Timeline({ s, plan, started }: { s: TournamentStore; plan: Plan; started: boolean }) {
  const [view, setView] = useState<'time' | 'board'>('time');
  const groupIds = plan.items.filter((i) => i.stage === 'group' && i.status === 'planned' && !i.virtual).map((i) => i.id);
  const confirm = useConfirm();
  const sig = attendanceSig(s.cfg.schedule);
  const stale = started && groupIds.length > 1 && (s.cfg.schedule?.replanSig ?? attendanceSig(undefined)) !== sig;
  const useOrder = async () => {
    if (!(await confirm({ title: 'Replan the fixture order?', body: 'Group fixtures that haven’t been called are re-numbered to match the plan (around arrivals and early leavers), so the board caller follows it. Groups, results and called matches don’t change.', confirm: 'Replan fixtures' }))) return;
    const n = s.applyPlanOrder(groupIds);
    await s.setSchedule({ replanSig: sig });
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
      {stale && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-400/30 bg-amber-400/5 px-3 py-2 text-sm text-amber-200" data-testid="replan-banner">
          <span className="flex-1">Arrival or leave times have changed since the fixture order was last planned.</span>
          <Button className="px-3 py-1.5 text-xs" onClick={useOrder}>Replan fixtures</Button>
        </div>
      )}
      {started && groupIds.length > 1 && !stale && <Button className="w-full sm:w-auto" onClick={useOrder}>Replan fixture order</Button>}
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

/** What the predictions are based on, the learning settings, and rebuilding history. */
function HowItWorks({ s, plan }: { s: TournamentStore; plan: Plan }) {
  const confirm = useConfirm();
  const sc = s.cfg.schedule ?? {};
  const m = plan.model;
  const [busy, setBusy] = useState<string | null>(null);
  const withHistory = [...s.data!.entrants].filter((e) => (m.profiles.get(e.player_id)?.legs ?? 0) >= (sc.shrinkLegs ?? 10)).length;
  const rebuild = async () => {
    if (!(await confirm({ title: 'Rebuild player data?', body: `Reads every past match of the ${s.data!.entrants.length} players in this tournament to rebuild what the planner knows about them. It downloads a lot more than normal, so do it occasionally (e.g. once before a season) – finished matches update it automatically.`, confirm: 'Rebuild' }))) return;
    try {
      const n = await s.rebuildModelData((done, total) => setBusy(`${done}/${total} players`));
      toastOk(`Learned from ${n} past matches`);
    } catch (e: any) { toastErr(e.message); }
    setBusy(null);
  };
  const num = (k: 'formHalfLife' | 'shrinkLegs' | 'minH2HLegs' | 'months', label: string, def: number, hint: string) => (
    <Field label={label} hint={hint}>
      <Input type="number" min={0} max={1000} value={sc[k] ?? def} onChange={(e) => s.setSchedule({ [k]: Math.max(0, Number(e.target.value) || 0) })} />
    </Field>
  );
  return (
    <details className="rounded-2xl border border-white/10 bg-board-900 p-4 text-sm">
      <summary className="cursor-pointer text-white/70">How the times are worked out</summary>
      <div className="mt-3 space-y-2 text-white/60">
        <p>Each match is estimated from the two players: who is likely to win each leg (averages, checkout %, head-to-head once they've met over {sc.minH2HLegs ?? 10}+ legs), how many legs that means for the match length, how many darts the winner usually needs against how long the loser usually lasts, and how quickly visits are thrown. Recent legs count more. Players with little history lean on the field average. Only real matches count: played, 501 double out, no handicap.</p>
        <ul className="space-y-0.5">
          <li>Learning from <b className="text-white/80">{m.learnedFrom.matches}</b> matches ({m.learnedFrom.legs} legs won) · {withHistory}/{s.data!.entrants.length} players here have their own history{m.learnedFrom.tonight ? ` · ${m.learnedFrom.tonight} from tonight` : ''}</li>
          <li>Pace {Math.round(m.field.pace)} s a visit · changeover {Math.round(m.field.changeover / 6) / 10} min between matches · leg-win scale {m.scale}{m.factor !== 1 ? ` · self-correction ×${m.factor.toFixed(2)}` : ''}</li>
          <li>Field: average {m.field.avg.toFixed(1)} · {m.field.winDarts.toFixed(1)} darts to win a leg · checkout {(m.field.coPct * 100).toFixed(0)}%</li>
        </ul>
        <div className="grid grid-cols-2 gap-3 pt-2 sm:grid-cols-4">
          {num('formHalfLife', 'Form: legs until half weight', 50, 'Lower = recent form matters more')}
          {num('shrinkLegs', 'Legs before own numbers lead', 10, 'Below this, mostly field average')}
          {num('minH2HLegs', 'Head-to-head after legs', 10, 'Legs two players have met over')}
          {num('months', 'Only last N months', 0, '0 = all history')}
        </div>
        <Button className="mt-2 w-full sm:w-auto" disabled={!!busy} onClick={rebuild}>{busy ? `Rebuilding… ${busy}` : 'Rebuild player data from past matches'}</Button>
        <p className="text-xs text-white/40">Finished matches are added automatically, so this is only needed once for older tournaments (or after setup part 9).</p>
      </div>
    </details>
  );
}

type Status = 'here' | 'away' | 'gone';
export function playerStatus(s: TournamentStore, pid: string): Status {
  const t = s.cfg.schedule?.players?.[pid] ?? {};
  return t.gone ? 'gone' : t.arrive && !t.here ? 'away' : 'here';
}
/** Here / not here / gone home – can be changed any time. */
function PlayerStatus({ s, pid }: { s: TournamentStore; pid: string }) {
  const st = playerStatus(s, pid);
  return (
    <select aria-label={`${s.name(pid)} status`} value={st}
      onChange={(e) => { const v = e.target.value as Status; s.setPlayerStatus(pid, v); toastOk(`${s.name(pid)}: ${v === 'here' ? 'here' : v === 'away' ? 'not here' : 'gone home'}`); }}
      className={cx('rounded-full border-0 py-0.5 pl-2 pr-6 text-[11px] font-semibold outline-none',
        st === 'here' ? 'bg-oche-500/15 text-oche-400' : st === 'away' ? 'bg-amber-400/15 text-amber-300' : 'bg-flight-500/15 text-flight-400')}>
      <option value="here">Here</option>
      <option value="away">Not here</option>
      <option value="gone">Gone home</option>
    </select>
  );
}

function ResetPlan({ s }: { s: TournamentStore }) {
  const confirm = useConfirm();
  return (
    <Button variant="ghost" className="w-full text-flight-400 sm:w-auto" onClick={async () => {
      if (!(await confirm({ title: 'Reset the plan?', body: 'Clears the start and finish times, every arrival and leave time, and who is here / gone home – everyone becomes available again. Learning settings, results and the fixture order are kept.', confirm: 'Reset plan', danger: true }))) return;
      await s.resetSchedule(); toastOk('Plan reset');
    }}>Reset plan</Button>
  );
}

/** Suggest groups around arrival times – locked behind three checks, and only before any group match starts. */
function ArrivalGroups({ s, plan, model, now }: { s: TournamentStore; plan: Plan; model: Plan['model']; now: number }) {
  const d = s.data!;
  const confirm = useConfirm();
  const blocked = regroupBlocked(d);
  const anyTimes = Object.values(s.cfg.schedule?.players ?? {}).some((t) => t.arrive || t.leave);
  const [opts, setOpts] = useState<GroupOption[] | null>(null);
  const [pick, setPick] = useState<GroupOption | null>(null);
  const [pin, setPin] = useState('');
  const [word, setWord] = useState('');
  const [busy, setBusy] = useState(false);
  const current = opts?.find((o) => o.id === 'current');
  const arrivesOf = (p: string) => { const t = s.cfg.schedule?.players?.[p]; return t?.gone ? 'gone' : t?.arrive && !t.here ? t.arrive : ''; };
  const names = [...d.groups].sort((a, b) => a.position - b.position).map((g) => g.name);
  const start = async (o: GroupOption) => {
    if (!(await confirm({ title: 'Change the groups?', body: `This deletes every group fixture and draws new ones for the new groups. Called matches are cleared. It can't be undone automatically. ${d.tournament.status === 'groups' ? 'No group match has started yet, which is the only time this is allowed.' : ''}`, confirm: 'Continue', danger: true }))) return;
    setPin(''); setWord(''); setPick(o);
  };
  const apply = async () => {
    if (!pick) return;
    if (!(await confirm({ title: 'Last check', body: `Re-draw ${d.entrants.length} players into ${pick.groups.length} groups now (“${pick.label}”)?`, confirm: 'Re-draw groups', danger: true }))) return;
    setBusy(true);
    try { await s.regroup(pick.groups, pin); toastOk('Groups re-drawn – new fixtures ready'); setPick(null); setOpts(null); }
    catch (e: any) { toastErr(e.message); }
    setBusy(false);
  };
  return (
    <>
      <SectionTitle>Groups by arrival</SectionTitle>
      {blocked ? (
        <Card className="p-4 text-sm text-white/50">🔒 Groups are locked: {blocked.toLowerCase()}. They can only be re-drawn before any group match starts.</Card>
      ) : (
        <Card className="space-y-3 p-4 text-sm">
          <p className="text-white/60">Re-draw the groups around arrival times so the groups that are all here can play straight away. Each option is planned through to a finish time. {anyTimes ? '' : 'Add arrival times above first.'}</p>
          {!opts ? (
            <Button disabled={!anyTimes} onClick={() => setOpts(groupOptions(d, now, model))}>Suggest groups by arrival</Button>
          ) : opts.length === 0 ? <p className="text-white/50">Not enough players or groups to suggest anything.</p> : (
            <div className="space-y-2">
              {opts.map((o, i) => {
                const diff = current ? Math.round((current.finish - o.finish) / 60_000) : 0;
                return (
                  <div key={o.id} className={cx('rounded-xl border p-3', i === 0 ? 'border-oche-500/40 bg-oche-500/5' : 'border-white/10')} data-option={o.id}>
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <b>{o.label}</b>
                      <span className="text-white/60">→ finish {hhmm(o.finish)}{o.id !== 'current' && current ? (diff > 0 ? ` (${diff} min earlier)` : diff < 0 ? ` (${-diff} min later)` : ' (same)') : ''}</span>
                      {i === 0 && <Pill tone="green">Best</Pill>}
                      {o.leaverIssues > 0 && <span className="text-xs text-flight-400">{o.leaverIssues} early leaver{o.leaverIssues > 1 ? 's' : ''} can't finish</span>}
                    </div>
                    <p className="text-xs text-white/45">{o.why}</p>
                    <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
                      {o.groups.map((g, gi) => (
                        <div key={gi} className="text-xs"><span className="text-white/45">{names[gi]}:</span> {g.map((p) => `${s.name(p)}${arrivesOf(p) ? ` (${arrivesOf(p)})` : ''}`).join(', ')}</div>
                      ))}
                    </div>
                    {o.id !== 'current' && <Button className="mt-2 px-3 py-1.5 text-xs" onClick={() => start(o)}>🔒 Use these groups…</Button>}
                  </div>
                );
              })}
              <Button variant="ghost" className="text-xs" onClick={() => setOpts(null)}>Close suggestions</Button>
            </div>
          )}
        </Card>
      )}
      <Modal open={!!pick} onClose={() => setPick(null)} title="Unlock re-drawing the groups">
        <div className="space-y-3 text-sm">
          <p className="text-white/60">Enter the admin PIN and type <b className="text-white">REGROUP</b> to unlock.</p>
          <Input type="password" inputMode="numeric" aria-label="Admin PIN" placeholder="Admin PIN" value={pin} onChange={(e) => setPin(e.target.value)} />
          <Input aria-label="Type REGROUP" placeholder="Type REGROUP" autoCapitalize="characters" value={word} onChange={(e) => setWord(e.target.value)} />
          <Button variant="primary" className="w-full" disabled={busy || !pin || word.trim() !== 'REGROUP'} onClick={apply}>{busy ? 'Re-drawing…' : 'Re-draw groups'}</Button>
        </div>
      </Modal>
    </>
  );
}
