// Tournament store: holds one tournament's data, applies realtime changes,
// and exposes every action. Writes are optimistic, then persisted.
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { backend, keyOf, memberships, type Row, type Table } from './backend';
import { evalVisit, type MatchState } from './scoring';
import { stateFor } from './stats';
import { blankMatch, buildGroupFixtures, buildKnockout, finalMatch, groupName, progressBracket, uid } from './tournament';
import type { Dart, Match, Player, TournamentConfig, TournamentData, Visit } from './types';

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
  constructor(public id: string) {}

  subscribe = (l: Listener) => { this.listeners.add(l); return () => this.listeners.delete(l); };
  private emit() { this.version++; this.listeners.forEach((l) => l()); }

  async start() {
    await this.reload();
    this.unsub = backend.subscribe(this.id, (table, event, row) => this.apply(table, event, row));
    const onVis = () => { if (document.visibilityState === 'visible') this.reload(); };
    document.addEventListener('visibilitychange', onVis);
    const prev = this.unsub;
    this.unsub = () => { prev(); document.removeEventListener('visibilitychange', onVis); };
  }
  stop() { this.unsub?.(); }

  async reload() {
    try {
      await backend.init();
      this.data = await backend.load(this.id);
      this.error = null;
    } catch (e: any) { this.error = e.message; }
    this.loading = false;
    this.emit();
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
    } else {
      const i = list.findIndex(same);
      next = i >= 0 ? list.map((r, j) => (j === i ? { ...r, ...row } : r)) : [...list, row];
    }
    this.data = { ...this.data, [k]: next };
    // a newly referenced player (added on another device) needs a reload
    if (table === 'tournament_players' && event === 'INSERT' && !this.data.players.some((p) => p.id === row.player_id)) this.reload();
    this.emit();
  }

  private async run(fn: () => Promise<void>) {
    try { await fn(); } catch (e: any) { toast(e.message || String(e)); await this.reload(); throw e; }
  }
  async insert(table: Table, rows: Row[]) { rows.forEach((r) => this.apply(table, 'INSERT', r)); await this.run(() => backend.insert(table, rows)); }
  async update(table: Table, key: Row, patch: Row) {
    if (table === 'tournaments') this.apply(table, 'UPDATE', patch);
    else {
      const k = tableKey[table as Exclude<Table, 'tournaments'>];
      (this.data![k] as Row[]).filter((r) => Object.entries(key).every(([kk, v]) => r[kk] === v)).forEach((r) => this.apply(table, 'UPDATE', { ...r, ...patch }));
    }
    await this.run(() => backend.update(table, key, patch));
  }
  async remove(table: Table, key: Row) {
    if (table !== 'tournaments') {
      const k = tableKey[table as Exclude<Table, 'tournaments'>];
      (this.data![k] as Row[]).filter((r) => Object.entries(key).every(([kk, v]) => r[kk] === v)).forEach((r) => this.apply(table, 'DELETE', r));
    }
    await this.run(() => backend.remove(table, key));
  }

  get t() { return this.data!.tournament; }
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
    if (!existing) await this.run(() => backend.insert('players', [p]));
    this.data = { ...d, players: [...d.players.filter((x) => x.id !== p.id), p] };
    const seed = Math.max(0, ...d.entrants.map((e) => e.seed)) + 1;
    await this.insert('tournament_players', [{ tournament_id: this.id, player_id: p.id, seed, group_id: null, group_pos: 0 }]);
  }
  async removePlayer(pid: string) { await this.remove('tournament_players', { tournament_id: this.id, player_id: pid }); }
  async renamePlayer(pid: string, name: string) {
    this.data = { ...this.data!, players: this.data!.players.map((p) => (p.id === pid ? { ...p, name } : p)) };
    this.emit();
    await this.run(() => backend.update('players', { id: pid }, { name }));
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
    await this.progress();
    await this.update('tournaments', { id: this.id }, { status: 'knockout' });
  }

  async addFixture(groupId: string, p1: string, p2: string) {
    const order = Math.max(0, ...this.data!.matches.map((m) => m.order_no)) + 1;
    await this.insert('matches', [blankMatch({ tournament_id: this.id, stage: 'group', round: 'G', group_id: groupId, player1_id: p1, player2_id: p2, best_of: this.cfg.lengths.group, order_no: order })]);
  }

  async updateMatch(id: string, patch: Partial<Match>) { await this.update('matches', { id }, patch); }
  async deleteMatch(id: string) { await this.remove('matches', { id }); }

  // ------------------------------------------------------------ scoring
  match(id: string) { return this.data!.matches.find((m) => m.id === id); }
  state(m: Match): MatchState { return stateFor(m, this.t, this.data!.legs, this.data!.visits.filter((v) => v.match_id === m.id)); }

  async bullUp(matchId: string, winner: string | null) {
    await this.updateMatch(matchId, winner ? { bull_up_winner_id: winner, bull_up_skipped: false, status: 'live', started_at: new Date().toISOString() } : { bull_up_skipped: true, status: 'live', started_at: new Date().toISOString() });
  }
  async decidingBullUp(matchId: string, legNo: number, starter: string) {
    await this.insert('legs', [{ id: uid(), match_id: matchId, tournament_id: this.id, leg_no: legNo, starter_id: starter }]);
  }

  async addVisit(matchId: string, input: { darts: Dart[] | null; total?: number; darts_used?: number; dbl_attempts?: number; bust?: boolean }) {
    const m = this.match(matchId)!;
    const st = this.state(m);
    if (st.complete || !st.currentLeg || !st.currentThrower) throw new Error('Match is not in progress');
    const leg = st.currentLeg;
    const res = evalVisit(leg.remaining[st.currentThrower], { darts: input.darts, total: input.total ?? 0, darts_used: input.darts_used ?? 3, dbl_attempts: input.dbl_attempts ?? 0, bust: input.bust }, this.cfg.outRule);
    if (res.error && res.error !== 'Visit incomplete') throw new Error(res.error);
    const seq = Math.max(-1, ...this.data!.visits.filter((v) => v.match_id === m.id && v.leg_no === leg.legNo).map((v) => v.seq)) + 1;
    const v: Visit & { bust: boolean } = {
      id: uid(), match_id: m.id, tournament_id: this.id, leg_no: leg.legNo, seq, player_id: st.currentThrower,
      darts: input.darts, total: input.darts ? res.scored : input.total ?? 0, darts_used: input.darts_used ?? 3, dbl_attempts: input.dbl_attempts ?? 0, bust: !!input.bust,
    };
    await this.insert('visits', [v]);
    await this.syncMatch(m.id);
    return res;
  }

  async undoVisit(matchId: string) {
    const vs = this.data!.visits.filter((v) => v.match_id === matchId).sort((a, b) => a.leg_no - b.leg_no || a.seq - b.seq);
    const last = vs[vs.length - 1];
    const m = this.match(matchId)!;
    if (!last) {
      // nothing thrown: undo the deciding bull-up / opening bull-up instead
      if (m.bull_up_winner_id || m.bull_up_skipped) await this.updateMatch(matchId, { bull_up_winner_id: null, bull_up_skipped: false, status: 'pending', started_at: null });
      return;
    }
    const legRow = this.data!.legs.find((l) => l.match_id === matchId && l.leg_no > last.leg_no);
    if (legRow) { await this.remove('legs', { id: legRow.id }); return; }
    await this.remove('visits', { id: last.id });
    await this.syncMatch(matchId);
  }

  /** Correct a past visit; rejects edits that would break later legs. */
  async editVisit(visitId: string, patch: Partial<Visit> & { bust?: boolean }) {
    const v = this.data!.visits.find((x) => x.id === visitId)!;
    const m = this.match(v.match_id)!;
    const trial = this.data!.visits.map((x) => (x.id === visitId ? { ...x, ...patch } : x)).filter((x) => x.match_id === m.id);
    const st = stateFor(m, this.t, this.data!.legs, trial);
    if (st.errors.length) throw new Error('That correction would make later visits invalid: ' + st.errors[0] + '. Undo back to that visit instead.');
    await this.update('visits', { id: visitId }, patch);
    await this.syncMatch(m.id);
  }

  async resetMatch(matchId: string) {
    for (const v of this.data!.visits.filter((v) => v.match_id === matchId)) await this.remove('visits', { id: v.id });
    for (const l of this.data!.legs.filter((l) => l.match_id === matchId)) await this.remove('legs', { id: l.id });
    await this.updateMatch(matchId, { status: 'pending', bull_up_winner_id: null, bull_up_skipped: false, winner_id: null, p1_legs: 0, p2_legs: 0, started_at: null, completed_at: null });
    await this.progress();
    await this.syncTournamentWinner();
  }

  /** Store the derived match result (legs, status, winner) on the match row. */
  async syncMatch(matchId: string) {
    const m = this.match(matchId)!;
    const st = this.state(m);
    const patch: Partial<Match> = {
      p1_legs: st.legsWon[m.player1_id!] ?? 0, p2_legs: st.legsWon[m.player2_id!] ?? 0,
      status: st.complete ? 'complete' : m.bull_up_winner_id || m.bull_up_skipped ? 'live' : 'pending',
      winner_id: st.winner, completed_at: st.complete ? m.completed_at ?? new Date().toISOString() : null,
    };
    const changed = (Object.keys(patch) as (keyof Match)[]).some((k) => (patch as any)[k] !== (m as any)[k]);
    if (changed) await this.updateMatch(matchId, patch);
    if (m.stage !== 'group') { await this.progress(); await this.syncTournamentWinner(); }
  }

  async progress() {
    for (const { id, patch } of progressBracket(this.data!.matches)) await this.updateMatch(id, patch);
  }

  async syncTournamentWinner() {
    const f = finalMatch(this.data!.matches);
    if (!f) return;
    const done = f.status === 'complete' && !!f.winner_id;
    const status = done ? 'complete' : this.t.status === 'complete' ? 'knockout' : this.t.status;
    const winner_id = done ? f.winner_id : null;
    if (status !== this.t.status || winner_id !== this.t.winner_id) await this.update('tournaments', { id: this.id }, { status, winner_id });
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
