// Tournament store: holds one tournament's data, applies realtime changes,
// and exposes every action. Writes are optimistic, then persisted.
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { backend, keyOf, memberships, type Row, type Table } from './backend';
import { Outbox, type Op } from './outbox';
import { evalVisit, type MatchState } from './scoring';
import { stateFor } from './stats';
import { backOfQueue, blankMatch, buildGroupFixtures, buildKnockout, callMatches, chooseMarker, finalMatch, groupName, progressBracket, resultPatch, shuffleGroupFixtures, uid } from './tournament';
import { awayPlayers, leaveTimes, regroupBlocked, type PlayerTimes, type ScheduleConfig } from './schedule';
import { summarise, type MatchSummary } from './predict';
import { notPlayed, type Dart, type Match, type Player, type TournamentConfig, type TournamentData, type Visit } from './types';

type Listener = () => void;
const tableKey: Record<Exclude<Table, 'tournaments'>, keyof TournamentData> = {
  players: 'players', groups: 'groups', tournament_players: 'entrants', matches: 'matches', legs: 'legs', visits: 'visits',
};

export let toast: (msg: string, kind?: 'error' | 'ok') => void = (m) => console.warn(m);
export const setToaster = (fn: typeof toast) => { toast = fn; };

export class TournamentStore {
  data: TournamentData | null = null;
  error: string | null = null;
  loading = true;
  private listeners = new Set<Listener>();
  private unsub: (() => void) | null = null;
  version = 0;
  constructor(public id: string) {
    this.outbox = new Outbox(`oche-outbox-${id}`, this.execOp, {
      onChange: () => this.emit(),
      onRejected: (_op, e) => {
        const msg = e?.message || String(e);
        toast(/row-level security|Only the marker|permission denied/i.test(msg) ? "Not saved: this phone isn't allowed to change that (not the marker any more?)"
          : /result_type|called_at/.test(msg) ? 'Not saved: run setup part 7 in Supabase first (walkovers, voids and call times)' : msg);
        this.reload();
      },
      online: () => typeof navigator === 'undefined' || navigator.onLine,
    }, { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => localStorage.setItem(k, v) });
  }

  subscribe = (l: Listener) => { this.listeners.add(l); return () => this.listeners.delete(l); };
  private emitQueued = false;
  /** Several changes in one go (a visit, its match result, the outbox) redraw the screen once. */
  private emit() {
    this.version++;
    if (this.emitQueued) return;
    this.emitQueued = true;
    queueMicrotask(() => { this.emitQueued = false; this.listeners.forEach((l) => l()); });
  }

  async start() {
    await this.reload();
    this.outbox.kick(); // send anything left over from last time (app closed while offline)
    this.unsub = backend.subscribe(this.id, (table, event, row) => this.applyRemote(table, event, row), () => this.reload());
    // Coming back to the app: live updates may have paused while the phone was locked. A short glance
    // away doesn't need a full download; anything longer (or a dropped connection, see above) does.
    let hiddenAt = 0;
    const onVis = () => {
      if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
      this.outbox.kick();
      if (!hiddenAt || Date.now() - hiddenAt > 20_000) this.reload();
    };
    const onOnline = () => { this.outbox.kick(); this.reload(); };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('online', onOnline);
    const prev = this.unsub;
    this.unsub = () => { prev(); document.removeEventListener('visibilitychange', onVis); window.removeEventListener('online', onOnline); };
  }
  stop() { this.unsub?.(); }

  /** Every change is saved on this device first, then sent in order; nothing is lost offline. */
  outbox: Outbox;
  /** Matches this device is marking: their realtime echoes are ignored (this device is the source of truth). */
  owned = new Set<string>();

  private execOp = async (op: Op) => {
    if (op.kind === 'insert') return backend.insert(op.table as Table, op.rows);
    if (op.kind === 'update') return backend.update(op.table as Table, op.key, op.patch);
    if (op.kind === 'remove') return backend.remove(op.table as Table, op.key, this.id);
    if (op.kind === 'release') return backend.releaseMatch(op.matchId);
    if (op.kind === 'stats') return backend.saveMatchStats(op.matchIds, op.rows);
    if (op.kind === 'call') {
      const r = await backend.callMatch(op.matchId, op.board, op.marker, !!op.force);
      if (r !== 'ok') this.callClash(op.board, !!op.force);
    }
  };
  /** Another device called that board (or that match) a moment earlier: catch up, then try the board again. */
  private clashes = new Map<string, number[]>();
  private async callClash(board: string, manual: boolean) {
    await this.reload();
    if (manual) { toast("That match can't go on the board any more (already started or moved)"); return; }
    const now = Date.now();
    const recent = (this.clashes.get(board) ?? []).filter((t) => now - t < 15_000);
    this.clashes.set(board, [...recent, now]);
    if (recent.length < 3 && this.cfg.autoCall) this.callBoards([board]);
  }
  /** Wait for queued saves, but never hang the caller when offline. */
  settle(ms = 4000) { return Promise.race([this.outbox.whenIdle(), new Promise<void>((r) => setTimeout(r, ms))]); }

  private reloading: Promise<void> | null = null;
  /** Download the whole tournament again (one at a time: overlapping requests share one download). */
  reload() { return (this.reloading ??= this.doReload().finally(() => { this.reloading = null; })); }
  private async doReload() {
    try {
      await backend.init();
      const fresh = await backend.load(this.id);
      this.data = fresh;
      // put back everything not yet saved, so unsent scores never disappear from the screen
      for (const q of this.outbox.queue) this.applyOp(q.op);
      this.error = null;
    } catch (e: any) {
      // offline with nothing loaded yet: keep whatever we had
      if (!this.data) this.error = e.message;
    }
    this.loading = false;
    this.emit();
  }

  private matchIdOf(table: Table, row: Row): string | undefined {
    if (table === 'matches') return row.id;
    if (table === 'visits' || table === 'legs') {
      if (row.match_id) return row.match_id;
      const list = (table === 'visits' ? this.data?.visits : this.data?.legs) as Row[] | undefined;
      return list?.find((r) => r.id === row.id)?.match_id;
    }
  }

  applyRemote(table: Table, event: 'INSERT' | 'UPDATE' | 'DELETE', row: Row) {
    const mid = this.matchIdOf(table, row);
    if (mid && this.owned.has(mid)) {
      // We are the marker: ignore echoes of our own writes, unless someone took the match over.
      if (table === 'matches' && event === 'UPDATE' && row.marker_id !== undefined && row.marker_id !== backend.me()) {
        this.owned.delete(mid);
        this.reload();
      }
      return;
    }
    this.apply(table, event, row);
  }

  /** Apply a row change locally (from realtime or optimistic write). */
  apply(table: Table, event: 'INSERT' | 'UPDATE' | 'DELETE', row: Row) {
    if (!this.data) return;
    if (table === 'tournaments') {
      if (event === 'UPDATE') this.data = { ...this.data, tournament: { ...this.data.tournament, ...row } };
      return this.emit();
    }
    const k = tableKey[table];
    const list = this.data[k] as Row[];
    const key = keyOf(table, row);
    const same = (r: Row) => Object.entries(key).every(([kk, v]) => r[kk] === v);
    let next: Row[];
    if (event === 'DELETE') {
      if (!list.some(same)) return;
      next = list.filter((r) => !same(r));
      if (table === 'matches') // its visits and leg starters go with it
        this.data = { ...this.data, visits: this.data.visits.filter((v) => v.match_id !== row.id), legs: this.data.legs.filter((l) => l.match_id !== row.id) };
    } else {
      const i = list.findIndex(same);
      next = i >= 0 ? list.map((r, j) => (j === i ? { ...r, ...row } : r)) : [...list, row];
    }
    this.data = { ...this.data, [k]: next };
    // a newly referenced player (added on another device) needs a reload
    if (table === 'tournament_players' && event === 'INSERT' && !this.data.players.some((p) => p.id === row.player_id)) this.reload();
    this.emit();
  }

  /** Apply a queued change to the local copy only. */
  private applyOp(op: Op) {
    if (!this.data) return;
    if (op.kind === 'release') { const m = this.match(op.matchId); if (m) this.apply('matches', 'UPDATE', { ...m, marker_id: null, marker_name: null, marker_seen_at: null }); return; }
    if (op.kind === 'stats') return;
    if (op.kind === 'call') { const m = this.match(op.matchId); if (m && m.status === 'pending') this.apply('matches', 'UPDATE', { ...m, board: op.board, marker_player_id: op.marker, called_at: new Date().toISOString() }); return; }
    const table = op.table as Table;
    if (op.kind === 'insert') { op.rows.forEach((r) => this.apply(table, 'INSERT', r)); return; }
    if (table === 'tournaments') { if (op.kind === 'update') this.apply(table, 'UPDATE', op.patch); return; }
    if (table === 'players') {
      if (op.kind === 'update') this.data = { ...this.data, players: this.data.players.map((p) => (p.id === op.key.id ? { ...p, ...op.patch } : p)) };
      return;
    }
    const k = tableKey[table as Exclude<Table, 'tournaments'>];
    const hits = (this.data[k] as Row[]).filter((r) => Object.entries(op.key).every(([kk, v]) => r[kk] === v));
    hits.forEach((r) => this.apply(table, op.kind === 'update' ? 'UPDATE' : 'DELETE', op.kind === 'update' ? { ...r, ...op.patch } : r));
  }
  private queueOp(op: Op) { this.applyOp(op); this.outbox.push(op); }

  /** Optimistic writes: applied locally at once, saved on the device, sent in order. */
  // (they resolve at once: the change is already on screen and safely queued)
  insert(table: Table, rows: Row[]) { this.queueOp({ kind: 'insert', table, rows }); return Promise.resolve(); }
  update(table: Table, key: Row, patch: Row) { this.queueOp({ kind: 'update', table, key, patch }); return Promise.resolve(); }
  remove(table: Table, key: Row) { this.queueOp({ kind: 'remove', table, key }); return Promise.resolve(); }

  get t() { return this.data!.tournament; }
  /** Starting score for a player in this tournament (handicaps can change it). */
  startFor(pid: string) { return this.cfg.handicaps?.[pid] ?? this.cfg.startScore; }
  get cfg() { return this.data!.tournament.config; }

  // ------------------------------------------------------------ setup
  async updateConfig(patch: Partial<TournamentConfig>) {
    const config = { ...this.cfg, ...patch };
    await this.update('tournaments', { id: this.id }, { config });
  }
  async rename(name: string) { await this.update('tournaments', { id: this.id }, { name }); }

  async addPlayer(name: string, existing?: Player) {
    const d = this.data!;
    const p: Player = existing ?? { id: uid(), name: name.trim() };
    if (d.entrants.some((e) => e.player_id === p.id)) throw new Error(`${p.name} is already in this tournament`);
    if (!existing) this.outbox.push({ kind: 'insert', table: 'players', rows: [p] });
    this.data = { ...d, players: [...d.players.filter((x) => x.id !== p.id), p] };
    const seed = Math.max(0, ...d.entrants.map((e) => e.seed)) + 1;
    await this.insert('tournament_players', [{ tournament_id: this.id, player_id: p.id, seed, group_id: null, group_pos: 0 }]);
  }
  async removePlayer(pid: string) { await this.remove('tournament_players', { tournament_id: this.id, player_id: pid }); }
  async renamePlayer(pid: string, name: string) {
    this.data = { ...this.data!, players: this.data!.players.map((p) => (p.id === pid ? { ...p, name } : p)) };
    this.emit();
    this.outbox.push({ kind: 'update', table: 'players', key: { id: pid }, patch: { name } });
  }

  async setGroupCount(n: number) {
    const d = this.data!;
    const sorted = [...d.groups].sort((a, b) => a.position - b.position);
    if (n > sorted.length) {
      await this.insert('groups', Array.from({ length: n - sorted.length }, (_, i) => ({ id: uid(), tournament_id: this.id, name: groupName(sorted.length + i), position: sorted.length + i })));
    } else {
      for (const g of sorted.slice(n)) {
        for (const e of d.entrants.filter((e) => e.group_id === g.id)) await this.update('tournament_players', { tournament_id: this.id, player_id: e.player_id }, { group_id: null });
        await this.remove('groups', { id: g.id });
      }
    }
    if (n !== this.cfg.numGroups) await this.updateConfig({ numGroups: n });
  }

  /** Put a player in a group at a position (null group = unassigned). Renumbers positions. */
  async assign(pid: string, groupId: string | null, pos?: number) {
    const d = this.data!;
    const members = d.entrants.filter((e) => e.group_id === groupId && e.player_id !== pid).sort((a, b) => a.group_pos - b.group_pos).map((e) => e.player_id);
    members.splice(pos ?? members.length, 0, pid);
    const oldGroup = d.entrants.find((e) => e.player_id === pid)?.group_id ?? null;
    const writes: Promise<void>[] = members.map((p, i) => this.update('tournament_players', { tournament_id: this.id, player_id: p }, { group_id: groupId, group_pos: i }));
    if (oldGroup !== groupId && oldGroup) {
      d.entrants.filter((e) => e.group_id === oldGroup && e.player_id !== pid).sort((a, b) => a.group_pos - b.group_pos)
        .forEach((e, i) => writes.push(this.update('tournament_players', { tournament_id: this.id, player_id: e.player_id }, { group_pos: i })));
    }
    await Promise.all(writes);
  }

  async setSeeds(order: string[]) {
    await Promise.all(order.map((pid, i) => this.update('tournament_players', { tournament_id: this.id, player_id: pid }, { seed: i + 1 })));
  }

  async applyDistribution(groups: string[][]) {
    const sorted = [...this.data!.groups].sort((a, b) => a.position - b.position);
    const writes: Promise<void>[] = [];
    groups.forEach((ids, gi) => ids.forEach((pid, pos) => writes.push(this.update('tournament_players', { tournament_id: this.id, player_id: pid }, { group_id: sorted[gi].id, group_pos: pos }))));
    await Promise.all(writes);
  }

  setupProblems(): string[] {
    const d = this.data!;
    const out: string[] = [];
    if (d.entrants.length < 2) out.push('Add at least 2 players');
    const un = d.entrants.filter((e) => !e.group_id || !d.groups.some((g) => g.id === e.group_id));
    if (un.length) out.push(`${un.length} player(s) not in a group`);
    for (const g of d.groups) {
      const n = d.entrants.filter((e) => e.group_id === g.id).length;
      if (n < 2) out.push(`${g.name} needs at least 2 players`);
      if (n < this.cfg.qualifiersPerGroup) out.push(`${g.name} has fewer players than qualifiers`);
    }
    if (!d.groups.length) out.push('Create at least one group');
    return out;
  }

  async startTournament() {
    const problems = this.setupProblems();
    if (problems.length) throw new Error(problems.join('. '));
    const d = this.data!;
    const fixtures = buildGroupFixtures(this.id, [...d.groups], d.entrants, this.cfg.lengths.group);
    await this.insert('matches', fixtures);
    await this.update('tournaments', { id: this.id }, { status: 'groups' });
    if (this.cfg.autoCall) this.callBoards();
  }

  /** Back to setup: deletes all fixtures and scores. */
  async backToSetup() {
    for (const m of this.data!.matches) await this.remove('matches', { id: m.id });
    await this.update('tournaments', { id: this.id }, { status: 'setup', winner_id: null });
  }

  async generateKnockout() {
    const ko = buildKnockout(this.data!);
    if (!ko.length) throw new Error('Not enough qualifiers for a knockout');
    for (const m of this.data!.matches.filter((m) => m.stage !== 'group')) await this.remove('matches', { id: m.id });
    await this.insert('matches', ko);
    this.progress();
    if (this.cfg.autoCall) this.callBoards();
    await this.update('tournaments', { id: this.id }, { status: 'knockout' });
  }

  /** Change the boards. Matches called to a board that no longer exists go back to the queue. */
  async setBoards(boards: string[]) {
    await this.updateConfig({ boards, boardsOut: (this.cfg.boardsOut ?? []).filter((b) => boards.includes(b)) });
    this.releaseOrphanCalls();
    if (this.cfg.autoCall) this.callBoards();
  }

  /** Called-but-not-started matches sitting on a board that isn't in the board list (e.g. after
   *  lowering the number of boards) – put them back in the queue so their players aren't stuck as "called". */
  releaseOrphanCalls() {
    const boards = this.cfg.boards ?? [];
    if (!boards.length || !this.data) return 0;
    const orphans = this.data.matches.filter((m) => m.status === 'pending' && m.board && !boards.includes(m.board) && !m.bull_up_winner_id && !m.bull_up_skipped);
    for (const m of orphans) {
      this.updateMatch(m.id, { board: null, marker_player_id: null });
      if (m.marker_id) this.releaseMatch(m.id);
    }
    return orphans.length;
  }

  /** Board caller: put the next suitable fixture on each free board (or just the given ones). */
  callBoards(only?: string[]) {
    const boards = this.cfg.boards ?? [];
    if (!boards.length) return 0;
    this.releaseOrphanCalls(); // fixes matches stuck on boards that were removed
    const away = awayPlayers(this.cfg);
    const patches = callMatches(this.data!.matches, boards, only, { markerRule: this.cfg.markerRule ?? 'loser', players: this.data!.entrants.map((e) => e.player_id).filter((p) => !away.has(p)), out: this.cfg.boardsOut, away, leave: leaveTimes(this.data!, this.cfg), fast: this.cfg.schedule?.style === 'fast' });
    for (const { id, patch } of patches) this.queueOp({ kind: 'call', matchId: id, board: patch.board!, marker: patch.marker_player_id ?? null });
    return patches.length;
  }

  // ------------------------------------------------------------ night plan
  async setSchedule(patch: Partial<ScheduleConfig>) { await this.updateConfig({ schedule: { ...(this.cfg.schedule ?? {}), ...patch } }); }
  async setPlayerTimes(pid: string, patch: Partial<PlayerTimes>) {
    const players = { ...(this.cfg.schedule?.players ?? {}) };
    const next = { ...(players[pid] ?? {}), ...patch };
    for (const k of Object.keys(next) as (keyof PlayerTimes)[]) if (next[k] === '' || next[k] === undefined) delete next[k];
    if (Object.keys(next).length) players[pid] = next; else delete players[pid];
    await this.setSchedule({ players });
    if (patch.here && this.cfg.autoCall) this.callBoards(); // they're here: maybe a board can use them now
  }
  /** Start the plan again: times, arrivals, leavers and who's here are cleared (learning settings are kept). */
  async resetSchedule() {
    const { formHalfLife, shrinkLegs, minH2HLegs, months } = this.cfg.schedule ?? {};
    await this.updateConfig({ schedule: Object.fromEntries(Object.entries({ formHalfLife, shrinkLegs, minH2HLegs, months }).filter(([, v]) => v !== undefined)) });
    if (this.cfg.autoCall) this.callBoards(); // anyone held back is free to be called again
  }
  /** Here / not here yet / gone home, from the plan or the command centre. */
  async setPlayerStatus(pid: string, status: 'here' | 'away' | 'gone') {
    const t = this.cfg.schedule?.players?.[pid] ?? {};
    const nowHM = new Date().toTimeString().slice(0, 5);
    if (status === 'here') return this.setPlayerTimes(pid, { here: t.arrive ? true : undefined, gone: undefined });
    if (status === 'gone') {
      await this.setPlayerTimes(pid, { gone: true, leave: t.leave ?? nowHM });
      for (const m of this.data!.matches.filter((m) => m.status === 'pending' && m.board && !m.bull_up_winner_id && !m.bull_up_skipped && (m.player1_id === pid || m.player2_id === pid))) this.uncall(m.id);
      if (this.cfg.autoCall) this.callBoards();
      return;
    }
    // not here (yet): needs an arrival time to wait for – now, if none was given
    await this.setPlayerTimes(pid, { arrive: t.arrive ?? nowHM, here: false, gone: undefined });
    for (const m of this.data!.matches.filter((m) => m.status === 'pending' && m.board && !m.bull_up_winner_id && !m.bull_up_skipped && (m.player1_id === pid || m.player2_id === pid))) this.uncall(m.id);
    if (this.cfg.autoCall) this.callBoards();
  }

  /** Is this the admin PIN? (asked again before anything drastic) */
  async checkPin(pin: string) {
    try { const m = await backend.join(this.t.code, pin); return m.role === 'admin'; } catch { return false; }
  }
  /**
   * Re-draw the groups (e.g. around arrival times). Locked: only before any group match has started,
   * and only with the admin PIN. Fixtures are rebuilt for the new groups.
   */
  async regroup(groups: string[][], pin: string) {
    const blocked = regroupBlocked(this.data!);
    if (blocked) throw new Error(`Groups can't be changed: ${blocked.toLowerCase()}`);
    if (!(await this.checkPin(pin))) throw new Error('Wrong admin PIN');
    const all = groups.flat();
    if (all.length !== this.data!.entrants.length || new Set(all).size !== all.length) throw new Error('Every player must be in exactly one group');
    const started = this.data!.tournament.status === 'groups';
    if (started) for (const m of this.data!.matches.filter((m) => m.stage === 'group')) await this.remove('matches', { id: m.id });
    await this.applyDistribution(groups);
    if (started) {
      await this.insert('matches', buildGroupFixtures(this.id, [...this.data!.groups], this.data!.entrants, this.cfg.lengths.group));
      if (this.cfg.autoCall) this.callBoards();
    }
  }

  /** Re-number unplayed, uncalled group fixtures in the plan's order (the board caller follows it). */
  applyPlanOrder(ids: string[]) {
    const open = this.data!.matches.filter((m) => m.stage === 'group' && m.status === 'pending' && !m.board && ids.includes(m.id));
    const slots = open.map((m) => m.order_no).sort((a, b) => a - b);
    const seq = ids.filter((id) => open.some((m) => m.id === id));
    seq.forEach((id, i) => { if (this.match(id)!.order_no !== slots[i]) this.updateMatch(id, { order_no: slots[i] }); });
    return seq.length;
  }
  /** Change match lengths for everything not started yet (a plan suggestion). */
  async shortenMatches(what: { group?: number; koDelta?: number }) {
    const lengths = { ...this.cfg.lengths };
    if (what.group) lengths.group = what.group;
    if (what.koDelta) for (const r of Object.keys(lengths)) if (r !== 'group' && r !== 'F' && lengths[r]) lengths[r] = Math.max(1, lengths[r]! + what.koDelta);
    await this.updateConfig({ lengths });
    for (const m of this.data!.matches.filter((m) => m.status === 'pending' && !m.bull_up_winner_id && !m.bull_up_skipped)) {
      const bo = m.stage === 'group' ? (what.group ?? m.best_of) : m.round === 'F' ? m.best_of : what.koDelta ? Math.max(1, m.best_of + what.koDelta) : m.best_of;
      if (bo !== m.best_of) this.updateMatch(m.id, { best_of: bo });
    }
  }

  /**
   * Set up a one-off game in this (fresh) tournament: two players, one match. `first`: who throws
   * first – 'bull' (bull-up on the scoring screen), a player's id, or 'random'.
   */
  async setupQuick(p1: { name: string; existing?: Player }, p2: { name: string; existing?: Player }, bestOf: number, first: string) {
    if (this.data!.matches.length) return this.data!.matches[0].id;
    await this.addPlayer(p1.name, p1.existing);
    await this.addPlayer(p2.name, p2.existing);
    const [a, b] = this.data!.entrants.map((e) => e.player_id);
    const starter = first === 'random' ? (Math.random() < 0.5 ? a : b) : first === 'p1' ? a : first === 'p2' ? b : null;
    const m = blankMatch({ tournament_id: this.id, stage: 'group', round: 'G', best_of: bestOf, player1_id: a, player2_id: b, order_no: 1 });
    if (starter) Object.assign(m, { bull_up_winner_id: starter, status: 'live', started_at: new Date().toISOString() });
    await this.insert('matches', [m]);
    await this.update('tournaments', { id: this.id }, { status: 'groups' });
    return m.id;
  }

  /** Take a called (not started) match off its board. It keeps its place in the queue. */
  uncall(matchId: string) {
    const m = this.match(matchId);
    if (!m || m.status !== 'pending' || !m.board || m.bull_up_winner_id || m.bull_up_skipped) return false;
    this.updateMatch(matchId, { board: null, marker_player_id: null });
    if (m.marker_id) this.releaseMatch(matchId); // a phone or board iPad may have picked it up
    return true;
  }

  /** A called match whose players haven't turned up: back of the queue, and the board gets the next match. */
  skipCall(matchId: string) {
    const m = this.match(matchId);
    if (!m || m.status !== 'pending' || !m.board) return;
    const board = m.board;
    this.updateMatch(matchId, { board: null, marker_player_id: null, order_no: backOfQueue(this.data!.matches) });
    if (m.marker_id) this.releaseMatch(matchId); // a board iPad may have picked it up already
    if (this.cfg.autoCall) this.callBoards([board]);
  }

  /** Take a board out of use (broken, iPad dead…) or bring it back. */
  async setBoardOut(board: string, out: boolean) {
    const now = new Set(this.cfg.boardsOut ?? []);
    if (out) now.add(board); else now.delete(board);
    await this.updateConfig({ boardsOut: [...now] });
    if (out) {
      // a match called there but not started goes back to the queue (keeps its place)
      for (const m of this.data!.matches.filter((m) => m.board === board && m.status === 'pending' && !m.bull_up_winner_id && !m.bull_up_skipped)) {
        this.updateMatch(m.id, { board: null, marker_player_id: null });
        if (m.marker_id) this.releaseMatch(m.id);
      }
      if (this.cfg.autoCall) this.callBoards();
    } else if (this.cfg.autoCall) this.callBoards([board]);
  }

  /** Award a match without it being (fully) played, or void it. Admin only. */
  awardResult(matchId: string, kind: 'walkover' | 'void', winner: string | null) {
    const m = this.match(matchId)!;
    if (kind === 'void' && m.stage !== 'group') throw new Error('A knockout match needs a winner – award it as a walkover instead');
    const board = m.board;
    this.updateMatch(matchId, resultPatch(m, kind, winner));
    if (m.marker_id) this.releaseMatch(matchId);
    this.syncStats(matchId, true);
    if (m.stage !== 'group') { this.progress(); this.syncTournamentWinner(); }
    if (this.cfg.autoCall && board) this.callBoards([board]);
  }
  /** Undo a walkover / void: the result goes back to whatever the darts say. */
  reinstate(matchId: string) {
    this.updateMatch(matchId, { result_type: 'played' });
    const m = this.match(matchId)!;
    if (!m.bull_up_winner_id && !m.bull_up_skipped) this.updateMatch(matchId, { status: 'pending', winner_id: null, p1_legs: 0, p2_legs: 0, completed_at: null });
    else this.syncMatch(matchId);
    this.syncStats(matchId, true);
    if (m.stage !== 'group') { this.progress(); this.syncTournamentWinner(); }
  }

  /** Call one particular match to a board, choosing a marker by the tournament's rule. */
  callTo(matchId: string, board: string, chosenMarker?: string | null) {
    const m = this.match(matchId)!;
    const marker = chosenMarker !== undefined ? chosenMarker : chooseMarker(this.data!.matches, m, board, this.cfg.markerRule ?? 'loser', this.data!.entrants.map((e) => e.player_id));
    this.queueOp({ kind: 'call', matchId, board, marker, force: true });
  }

  /** Randomise unplayed group fixtures (order, round, who's listed first). Groups are untouched. */
  shuffleFixtures() {
    const patches = shuffleGroupFixtures(this.data!.matches, this.data!.groups);
    for (const { id, patch } of patches) this.updateMatch(id, patch);
    return patches.length;
  }

  async addFixture(groupId: string, p1: string, p2: string) {
    const order = Math.max(0, ...this.data!.matches.map((m) => m.order_no)) + 1;
    await this.insert('matches', [blankMatch({ tournament_id: this.id, stage: 'group', round: 'G', group_id: groupId, player1_id: p1, player2_id: p2, best_of: this.cfg.lengths.group, order_no: order })]);
  }

  updateMatch(id: string, patch: Partial<Match>) { return this.update('matches', { id }, patch); }
  async deleteMatch(id: string) { await this.remove('matches', { id }); }

  // ------------------------------------------------------------ marking (one device per match)
  me() { return backend.me(); }
  isMarker(m: Match) { return !!m.marker_id && m.marker_id === backend.me(); }
  markerFresh(m: Match) { return !!m.marker_id && !!m.marker_seen_at && Date.now() - Date.parse(m.marker_seen_at) < 120_000; }

  /** Claim the match for this device. Throws if another device is actively marking (unless an admin forces). */
  async claimMatch(matchId: string, name: string, force = false) {
    await this.settle();
    if (this.outbox.offline) throw new Error("You're offline – connect to start marking");
    const patch = await backend.claimMatch(matchId, name, force);
    this.apply('matches', 'UPDATE', { ...this.match(matchId), ...patch });
    this.owned.add(matchId);
  }
  /** Keep the claim alive while the scorer is open. */
  heartbeat(matchId: string, name: string) {
    const m = this.match(matchId);
    if (!m || !this.isMarker(m)) return;
    // best effort: a missed heartbeat while offline doesn't matter (the claim lasts 2 minutes)
    backend.claimMatch(matchId, name, false).then((patch) => {
      if (this.data) this.data = { ...this.data, matches: this.data.matches.map((x) => (x.id === matchId ? { ...x, ...patch } : x)) };
    }).catch(() => {});
  }
  releaseMatch(matchId: string) {
    this.owned.delete(matchId);
    const m = this.match(matchId);
    this.queueOp({ kind: 'release', matchId });
  }

  // ------------------------------------------------------------ scoring
  // Everything below updates local state synchronously (instant UI) and queues the saves.
  match(id: string) { return this.data!.matches.find((m) => m.id === id); }

  // Visits by match, rebuilt only when the visits change.
  private vIndex: { src: Visit[] | null; by: Map<string, Visit[]> } = { src: null, by: new Map() };
  visitsOf(matchId: string): Visit[] {
    const all = this.data!.visits;
    if (this.vIndex.src !== all) {
      const by = new Map<string, Visit[]>();
      for (const v of all) { const a = by.get(v.match_id); if (a) a.push(v); else by.set(v.match_id, [v]); }
      this.vIndex = { src: all, by };
    }
    return this.vIndex.by.get(matchId) ?? [];
  }
  // A match's replayed state is reused until that match, its visits, the leg starters or the rules change,
  // so a dart on Board 1 doesn't recompute every other board's match.
  private stCache = new Map<string, { m: Match; vs: Visit[]; legs: unknown; cfg: unknown; st: MatchState }>();
  state(m: Match): MatchState {
    const vs = this.visitsOf(m.id);
    const c = this.stCache.get(m.id);
    if (c && c.m === m && c.legs === this.data!.legs && c.cfg === this.cfg && c.vs.length === vs.length && c.vs.every((v, i) => v === vs[i])) return c.st;
    const st = stateFor(m, this.t, this.data!.legs, vs);
    this.stCache.set(m.id, { m, vs, legs: this.data!.legs, cfg: this.cfg, st });
    return st;
  }

  bullUp(matchId: string, winner: string | null) {
    const now = new Date().toISOString();
    this.updateMatch(matchId, winner ? { bull_up_winner_id: winner, bull_up_skipped: false, status: 'live', started_at: now } : { bull_up_skipped: true, status: 'live', started_at: now });
  }
  decidingBullUp(matchId: string, legNo: number, starter: string) {
    this.insert('legs', [{ id: uid(), match_id: matchId, tournament_id: this.id, leg_no: legNo, starter_id: starter }]);
  }

  addVisit(matchId: string, input: { darts: Dart[] | null; total?: number; darts_used?: number; dbl_attempts?: number; bust?: boolean }) {
    const m = this.match(matchId)!;
    const st = this.state(m);
    if (st.complete || !st.currentLeg || !st.currentThrower) throw new Error('Match is not in progress');
    const leg = st.currentLeg;
    const res = evalVisit(leg.remaining[st.currentThrower], { darts: input.darts, total: input.total ?? 0, darts_used: input.darts_used ?? 3, dbl_attempts: input.dbl_attempts ?? 0, bust: input.bust }, this.cfg.outRule, !leg.opened[st.currentThrower]);
    if (res.error && res.error !== 'Visit incomplete') throw new Error(res.error);
    const seq = Math.max(-1, ...this.data!.visits.filter((v) => v.match_id === m.id && v.leg_no === leg.legNo).map((v) => v.seq)) + 1;
    const v: Visit = {
      id: uid(), match_id: m.id, tournament_id: this.id, leg_no: leg.legNo, seq, player_id: st.currentThrower,
      darts: input.darts, total: input.darts ? res.scored : input.total ?? 0, darts_used: input.darts_used ?? 3, dbl_attempts: input.dbl_attempts ?? 0, bust: !!input.bust,
    };
    this.insert('visits', [v]);
    this.syncMatch(m.id);
    return res;
  }

  lastVisit(matchId: string) {
    return [...this.data!.visits].filter((v) => v.match_id === matchId).sort((a, b) => b.leg_no - a.leg_no || b.seq - a.seq)[0];
  }

  undoVisit(matchId: string) {
    const last = this.lastVisit(matchId);
    const m = this.match(matchId)!;
    if (!last) {
      if (m.bull_up_winner_id || m.bull_up_skipped) this.updateMatch(matchId, { bull_up_winner_id: null, bull_up_skipped: false, status: 'pending', started_at: null });
      return;
    }
    const legRow = this.data!.legs.find((l) => l.match_id === matchId && l.leg_no > last.leg_no);
    if (legRow) { this.remove('legs', { id: legRow.id }); return; }
    this.remove('visits', { id: last.id });
    this.syncMatch(matchId);
  }

  /** Correct a past visit; rejects edits that would break later visits. */
  editVisit(visitId: string, patch: Partial<Visit>) {
    const v = this.data!.visits.find((x) => x.id === visitId)!;
    const m = this.match(v.match_id)!;
    const next = { ...v, ...patch };
    const r = evalVisit(this.remainingBefore(next), next, this.cfg.outRule, this.needsInBefore(next));
    if (r.error && r.error !== 'Visit incomplete') throw new Error(r.error);
    const trial = this.data!.visits.map((x) => (x.id === visitId ? next : x)).filter((x) => x.match_id === m.id);
    const st = stateFor(m, this.t, this.data!.legs, trial);
    if (st.errors.length) throw new Error('That correction would make later visits invalid (' + st.errors[0] + '). Undo back to that visit instead.');
    this.update('visits', { id: visitId }, patch);
    this.syncMatch(m.id);
  }

  /** The player's remaining score before a given visit. */
  /** double-in: hadn't this player hit their opening double yet when this visit was thrown? */
  needsInBefore(v: Visit) {
    if (this.cfg.inRule !== 'double') return false;
    const leg = this.state(this.match(v.match_id)!).legs.find((l) => l.legNo === v.leg_no);
    if (!leg) return true;
    const i = leg.visits.findIndex((x) => x.visit.id === v.id);
    return !leg.visits.slice(0, i < 0 ? leg.visits.length : i).some((x) => x.visit.player_id === v.player_id && x.openedIn);
  }
  remainingBefore(v: Visit) {
    const m = this.match(v.match_id)!;
    const st = this.state(m);
    const leg = st.legs.find((l) => l.legNo === v.leg_no);
    return leg?.visits.find((x) => x.visit.id === v.id)?.before ?? this.startFor(v.player_id);
  }

  resetMatch(matchId: string) {
    for (const v of this.data!.visits.filter((v) => v.match_id === matchId)) this.remove('visits', { id: v.id });
    for (const l of this.data!.legs.filter((l) => l.match_id === matchId)) this.remove('legs', { id: l.id });
    const m = this.match(matchId)!;
    if (this.reopened.delete(matchId)) this.saveReopened(); // played again from the start: its clock is right again
    this.updateMatch(matchId, { status: 'pending', bull_up_winner_id: null, bull_up_skipped: false, winner_id: null, p1_legs: 0, p2_legs: 0, started_at: null, completed_at: null, ...(notPlayed(m) ? { result_type: 'played' as const } : {}) });
    this.releaseMatch(matchId); // frees the marker so the match can start again cleanly
    this.syncStats(matchId, true);
    this.progress();
    this.syncTournamentWinner();
  }

  /** Store the derived match result (legs, status, winner) on the match row. */
  syncMatch(matchId: string) {
    const m = this.match(matchId)!;
    if (notPlayed(m)) { if (m.stage !== 'group') { this.progress(); this.syncTournamentWinner(); } return; } // walkover / void stands
    const st = this.state(m);
    const patch: Partial<Match> = {
      p1_legs: st.legsWon[m.player1_id!] ?? 0, p2_legs: st.legsWon[m.player2_id!] ?? 0,
      status: st.complete ? 'complete' : m.bull_up_winner_id || m.bull_up_skipped ? 'live' : 'pending',
      winner_id: st.winner, completed_at: st.complete ? m.completed_at ?? new Date().toISOString() : null,
    };
    const changed = (Object.keys(patch) as (keyof Match)[]).some((k) => (patch as any)[k] !== (m as any)[k]);
    if (m.status === 'complete' && patch.status !== 'complete') this.reopened.add(matchId); // its clock is no longer trustworthy
    const justFinished = patch.status === 'complete' && m.status !== 'complete';
    if (changed) this.updateMatch(matchId, patch);
    // a match that is (or was) finished: its summary must follow, even if this device never sent it before
    this.syncStats(matchId, m.status === 'complete' || patch.status === 'complete');
    if (m.stage !== 'group' || this.cfg.quick) { this.progress(); this.syncTournamentWinner(); }
    // board caller: this device just freed a board, so it calls the next match there
    if (justFinished && this.cfg.autoCall && m.board) this.callBoards([m.board]);
  }

  /** Keep the planner's summary of this match in step with its result (sent only when it changes). */
  private statsSig = new Map<string, string>();
  /** finished games that were reopened on this device (kept across reloads) */
  get reopenedIds() { return this.reopened; }
  private saveReopened() { try { localStorage.setItem('oche-reopened', JSON.stringify([...this.reopened].slice(-500))); } catch { /* ignore */ } }
  private reopened = new Set<string>((() => { try { return JSON.parse(localStorage.getItem('oche-reopened') || '[]'); } catch { return []; } })());
  syncStats(matchId: string, force = false) {
    const m = this.match(matchId);
    if (!m) return;
    if (this.reopened.has(matchId)) this.saveReopened();
    const rows = summarise(m, this.state(m), this.cfg, this.data!.matches, { untimed: this.reopened.has(matchId) });
    const sig = JSON.stringify(rows);
    const prev = this.statsSig.get(matchId);
    // skip only when nothing changed, or for a match that has never been finished (nothing to remove)
    if (prev === sig || (!force && prev === undefined && !rows.length)) return;
    this.statsSig.set(matchId, sig);
    this.queueOp({ kind: 'stats', matchIds: [matchId], rows });
  }

  // ------------------------------------------------------------ prediction data (match summaries)
  // Tonight's games are worked out on the device from what it already has (no database reads).
  // Only other tournaments' history is fetched: once, then at most every 30 minutes.
  modelData: { rows: MatchSummary[]; untimed: Set<string>; at: number } | null = null;
  private modelP: Promise<MatchSummary[]> | null = null;
  loadModelData(force = false): Promise<MatchSummary[]> {
    if (!force && this.modelData && Date.now() - this.modelData.at < 30 * 60_000) return Promise.resolve(this.modelData.rows);
    return (this.modelP ??= backend.matchStats(this.data!.entrants.map((e) => e.player_id), this.id)
      .then(({ rows, untimed }) => { this.modelData = { rows, untimed: new Set(untimed), at: Date.now() }; this.emit(); return rows; })
      .catch(() => this.modelData?.rows ?? [])
      .finally(() => { this.modelP = null; }));
  }
  /** games with no trusted clock: reopened here, or flagged by the device that marked them */
  get untimedIds() { return new Set([...this.reopened, ...(this.modelData?.untimed ?? [])]); }
  /** Rebuild summaries from every past match of these players (admin, occasionally). */
  async rebuildModelData(onProgress?: (done: number, total: number) => void) {
    const ids = this.data!.entrants.map((e) => e.player_id);
    const seen = new Set<string>();
    let saved = 0;
    for (let i = 0; i < ids.length; i++) {
      onProgress?.(i, ids.length);
      const c = await backend.career(ids[i]);
      const tById = new Map(c.tournaments.map((t) => [t.id, t]));
      const batch: { ids: string[]; rows: MatchSummary[] } = { ids: [], rows: [] };
      for (const m of c.matches) {
        if (seen.has(m.id) || m.status !== 'complete' || !m.player1_id || !m.player2_id) continue;
        seen.add(m.id);
        const t = m.tournament_id === this.id ? this.t : tById.get(m.tournament_id);
        if (!t) continue;
        const vs = c.visits.filter((v) => v.match_id === m.id);
        const st = stateFor(m, t, c.legs, vs);
        batch.ids.push(m.id); batch.rows.push(...summarise(m, st, t.config, c.matches.filter((x) => x.tournament_id === m.tournament_id)));
      }
      for (let j = 0; j < batch.ids.length; j += 50) {
        const part = new Set(batch.ids.slice(j, j + 50));
        await backend.saveMatchStats([...part], batch.rows.filter((r) => part.has(r.match_id)));
      }
      saved += batch.ids.length;
    }
    onProgress?.(ids.length, ids.length);
    await this.loadModelData(true);
    return saved;
  }

  progress() {
    for (const { id, patch } of progressBracket(this.data!.matches)) this.updateMatch(id, patch);
  }

  syncTournamentWinner() {
    if (this.cfg.quick) {
      // a one-off game: the tournament is just the wrapper round its single match
      const m = this.data!.matches[0];
      const done = !!m && m.status === 'complete' && !!m.winner_id;
      const status = done ? 'complete' : 'groups';
      if (status !== this.t.status || (done ? m.winner_id : null) !== this.t.winner_id) this.update('tournaments', { id: this.id }, { status, winner_id: done ? m.winner_id : null });
      return;
    }
    const f = finalMatch(this.data!.matches);
    if (!f) return;
    const done = f.status === 'complete' && !!f.winner_id;
    const status = done ? 'complete' : this.t.status === 'complete' ? 'knockout' : this.t.status;
    const winner_id = done ? f.winner_id : null;
    if (status !== this.t.status || winner_id !== this.t.winner_id) this.update('tournaments', { id: this.id }, { status, winner_id });
  }

  async overrideGroupOrder(groupId: string, order: string[] | null) {
    const ov = { ...(this.cfg.groupOrderOverride ?? {}) };
    if (order) ov[groupId] = order; else delete ov[groupId];
    await this.updateConfig({ groupOrderOverride: ov });
  }

  name = (pid: string | null | undefined) => (pid ? this.data?.players.find((p) => p.id === pid)?.name ?? '?' : 'TBC');
}

const stores = new Map<string, TournamentStore>();
export function getStore(id: string) {
  if (!stores.has(id)) { const s = new TournamentStore(id); stores.set(id, s); s.start(); }
  return stores.get(id)!;
}

export function useTournament(id: string) {
  const store = useMemo(() => getStore(id), [id]);
  useSyncExternalStore(store.subscribe, () => store.version);
  return store;
}

export function useRole(id: string) {
  const m = memberships.get(id);
  return { role: m?.role, isAdmin: m?.role === 'admin', canScore: !!m };
}

export function useInterval(fn: () => void, ms: number) {
  useEffect(() => { const t = setInterval(fn, ms); return () => clearInterval(t); }, [fn, ms]);
}
