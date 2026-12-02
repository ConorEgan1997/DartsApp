// Command centre logic: the queue (with why a match can't go yet), player status and alerts.
import { awayPlayers, leaveTimes } from './schedule';
import { busyPlayers, groupStageComplete, groupTable, koRound, staleCalls } from './tournament';
import type { Match, TournamentData } from './types';

export interface QueueItem { match: Match; ready: boolean; reason: string | null }
export type PlayerState = 'playing' | 'called' | 'marking' | 'waiting' | 'away' | 'done';
export interface PlayerRow { playerId: string; state: PlayerState; board: string | null; matchId: string | null; lastFinished: string | null; left: number }
export interface Alert { id: string; level: 'warn' | 'action' | 'info'; text: string; action?: 'call' | 'knockout' | 'summary' | 'groups' | 'skip'; board?: string; matchId?: string }

const playing = (m: Match) => !!m.player1_id && !!m.player2_id;
const name = (d: TournamentData, id: string | null | undefined) => d.players.find((p) => p.id === id)?.name ?? '?';

/** Unplayed, uncalled matches in the order they'll be called, each with why it can't go right now. */
export function buildQueue(d: TournamentData): QueueItem[] {
  const ms = d.matches;
  const where = new Map<string, string>();
  for (const m of ms) {
    if (!playing(m)) continue;
    const active = m.status === 'live' || (m.status === 'pending' && !!m.board);
    if (!active) continue;
    const verb = m.status === 'live' ? 'playing' : 'called';
    for (const p of [m.player1_id!, m.player2_id!]) where.set(p, `${name(d, p)} ${verb}${m.board ? ` on Board ${m.board}` : ''}`);
    if (m.marker_player_id && !where.has(m.marker_player_id)) where.set(m.marker_player_id, `${name(d, m.marker_player_id)} marking${m.board ? ` Board ${m.board}` : ''}`);
  }
  const sc = d.tournament.config.schedule;
  for (const p of awayPlayers(d.tournament.config)) if (!where.has(p)) where.set(p, sc?.players?.[p]?.gone ? `${name(d, p)} has gone home` : `${name(d, p)} not here yet${sc?.players?.[p]?.arrive ? ` (expected ${sc.players[p].arrive})` : ''}`);
  return ms
    .filter((m) => m.status === 'pending' && !m.board && playing(m))
    .sort((a, b) => (a.stage === 'group' ? 0 : 1) - (b.stage === 'group' ? 0 : 1) || koRound(a) - koRound(b) || a.order_no - b.order_no)
    .map((m) => {
      const r = where.get(m.player1_id!) ?? where.get(m.player2_id!) ?? null;
      return { match: m, ready: !r, reason: r };
    });
}

/** What every player is doing right now. */
export function playerRows(d: TournamentData): PlayerRow[] {
  const ms = d.matches.filter(playing);
  const away = awayPlayers(d.tournament.config);
  return d.entrants.map((e) => {
    const p = e.player_id;
    const mine = ms.filter((m) => m.player1_id === p || m.player2_id === p);
    const live = mine.find((m) => m.status === 'live');
    const called = mine.find((m) => m.status === 'pending' && m.board);
    const marking = ms.find((m) => m.marker_player_id === p && (m.status === 'live' || (m.status === 'pending' && m.board)));
    const left = mine.filter((m) => m.status !== 'complete').length;
    const lastFinished = mine.filter((m) => m.status === 'complete' && m.completed_at).map((m) => m.completed_at!).sort().pop() ?? null;
    const state: PlayerState = live ? 'playing' : called ? 'called' : marking ? 'marking' : left ? (away.has(p) ? 'away' : 'waiting') : 'done';
    const at = live ?? called ?? marking ?? null;
    return { playerId: p, state, board: at?.board ?? null, matchId: at?.id ?? null, lastFinished, left };
  });
}

/** Things the organiser should look at, most urgent first. */
export function buildAlerts(d: TournamentData, now = Date.now(), opts: { offline?: boolean; waiting?: number } = {}): Alert[] {
  const out: Alert[] = [];
  const cfg = d.tournament.config;
  const boards = cfg.boards ?? [];
  const ms = d.matches;
  if (opts.offline) out.push({ id: 'offline', level: 'warn', text: `This device is offline – ${opts.waiting ?? 0} change(s) waiting to send` });
  for (const m of ms.filter((x) => x.status === 'live' && playing(x))) {
    const where = m.board ? `Board ${m.board}` : `#${m.order_no}`;
    if (!m.marker_id) out.push({ id: 'nomark-' + m.id, level: 'warn', text: `${where}: ${name(d, m.player1_id)} v ${name(d, m.player2_id)} is live but nobody is marking`, matchId: m.id, board: m.board ?? undefined });
    else if (m.marker_seen_at && now - Date.parse(m.marker_seen_at) > 120_000)
    {
      const mins = Math.round((now - Date.parse(m.marker_seen_at)) / 60_000);
      out.push({ id: 'silent-' + m.id, level: 'warn', text: `${where}: marker ${m.marker_name ?? ''} hasn't been seen for ${mins >= 60 ? 'over an hour' : `${mins} min`} – their phone may have died`, matchId: m.id, board: m.board ?? undefined });
    }
  }
  for (const m of staleCalls(ms, now, cfg.callAlertMins ?? 5)) {
    const mins = Math.floor((now - Date.parse(m.called_at!)) / 60_000);
    out.push({ id: 'stale-' + m.id, level: 'warn', text: `Board ${m.board}: ${name(d, m.player1_id)} v ${name(d, m.player2_id)} called ${mins >= 60 ? 'over an hour' : `${mins} min`} ago and not started`, action: 'skip', matchId: m.id, board: m.board ?? undefined });
  }
  if (d.tournament.status === 'groups' || d.tournament.status === 'knockout') {
    const sc = cfg.schedule;
    for (const [pid, l] of leaveTimes(d, cfg, now)) {
      const left = ms.filter((m) => m.status !== 'complete' && (m.player1_id === pid || m.player2_id === pid)).length;
      const mins = Math.round((l - now) / 60_000);
      if (left && mins <= 30) out.push({ id: 'leave-' + pid, level: 'warn', text: mins > 0 ? `${name(d, pid)} leaves in ${mins} min with ${left} match${left > 1 ? 'es' : ''} still to play` : `${name(d, pid)} was due to leave at ${sc?.players?.[pid]?.leave} – ${left} match${left > 1 ? 'es' : ''} left (walkover or void them in Matches)` });
    }
    const ready = buildQueue(d).filter((q) => q.ready);
    for (const b of boards.filter((x) => !cfg.boardsOut?.includes(x))) {
      const busy = ms.some((m) => m.board === b && playing(m) && (m.status === 'live' || m.status === 'pending'));
      if (busy) continue;
      if (ready.length) out.push({ id: 'free-' + b, level: 'action', text: `Board ${b} is free – ${ready.length} match${ready.length > 1 ? 'es' : ''} ready to call`, action: 'call', board: b });
      else if (ms.some((m) => m.status === 'pending' && playing(m) && !m.board)) out.push({ id: 'freewait-' + b, level: 'info', text: `Board ${b} is free – everyone left to play is busy right now`, board: b });
    }
  }
  if (d.tournament.status === 'groups') {
    for (const g of d.groups) {
      const gm = ms.filter((m) => m.stage === 'group' && m.group_id === g.id);
      if (gm.length && gm.every((m) => m.status === 'complete') && !cfg.groupOrderOverride?.[g.id] && groupTable(g.id, d, cfg).some((r) => r.tied && r.position <= cfg.qualifiersPerGroup + 1))
        out.push({ id: 'tie-' + g.id, level: 'warn', text: `${g.name}: players level on every tie-break – play a deciding leg, then set the order`, action: 'groups' });
    }
    if (groupStageComplete(d) && !ms.some((m) => m.stage === 'ko')) out.push({ id: 'ko', level: 'action', text: 'Group stage finished – generate the knockout', action: 'knockout' });
  }
  if (d.tournament.status === 'complete') out.push({ id: 'done', level: 'info', text: 'Tournament finished – share the summary card', action: 'summary' });
  const rank = { warn: 0, action: 1, info: 2 } as const;
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}

/** Overall progress: finished vs total real matches (byes don't count). */
export function progress(d: TournamentData) {
  const real = d.matches.filter((m) => playing(m) || m.status !== 'complete');
  const done = real.filter((m) => m.status === 'complete').length;
  return { done, total: real.length, live: d.matches.filter((m) => m.status === 'live').length };
}

export { busyPlayers };
