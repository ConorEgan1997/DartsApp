// Data access. Two interchangeable backends:
//  * SupabaseBackend – shared, multi-device, realtime (needs VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY)
//  * LocalBackend    – this browser only (localStorage), for trying the app with zero setup
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { LegRow, Match, Player, Role, Tournament, TournamentConfig, TournamentData, Visit } from './types';
import type { Results } from './ratings';
import type { MatchSummary } from './predict';
import { generateCode, uid } from './tournament';
import { SUPABASE_KEY, SUPABASE_URL } from '../config';

export type Table = 'players' | 'tournaments' | 'groups' | 'tournament_players' | 'matches' | 'legs' | 'visits';
export type Row = Record<string, any>;
export interface Membership { id: string; code: string; role: Role; name?: string; quick?: boolean }
export interface Career { tournaments: (Pick<Tournament, 'id' | 'name' | 'status' | 'config' | 'winner_id' | 'created_at'>)[]; matches: Match[]; legs: LegRow[]; visits: Visit[] }
export type CallResult = 'ok' | 'gone' | 'taken' | 'board_busy' | 'player_busy';
export type ChangeHandler = (table: Table, event: 'INSERT' | 'UPDATE' | 'DELETE', row: Row) => void;

export interface Backend {
  mode: 'supabase' | 'local';
  init(): Promise<void>;
  /** id of this signed-in device (used as the match marker id) */
  me(): string | null;
  claimMatch(matchId: string, name: string, force: boolean): Promise<Pick<Match, 'marker_id' | 'marker_name' | 'marker_seen_at'>>;
  releaseMatch(matchId: string): Promise<void>;
  /** Call a match to a board, atomically. 'ok', or why not: someone else got there first. */
  callMatch(matchId: string, board: string, marker: string | null, force: boolean): Promise<CallResult>;
  createTournament(name: string, pin: string, config: TournamentConfig): Promise<Membership>;
  join(code: string, pin?: string): Promise<Membership>;
  setPin(tournamentId: string, pin: string): Promise<void>;
  load(tournamentId: string): Promise<TournamentData>;
  listPlayers(): Promise<Player[]>;
  career(playerId: string): Promise<Career>;
  /** Finished results from every tournament (ratings, Order of Merit). */
  results(): Promise<Results>;
  /** Replace the planner summaries of these matches (rows for finished matches only). */
  saveMatchStats(matchIds: string[], rows: MatchSummary[]): Promise<void>;
  /** Planner summaries for these players from other tournaments, newest first, plus (from this tournament)
   *  only which games have no trusted clock. This tournament's own games are worked out on the device. */
  matchStats(playerIds: string[], tid: string): Promise<{ rows: MatchSummary[]; untimed: string[] }>;
  insert(table: Table, rows: Row[]): Promise<void>;
  update(table: Table, match: Row, patch: Row): Promise<void>;
  /** tid: the tournament, so other devices following it hear about the delete */
  remove(table: Table, match: Row, tid?: string): Promise<void>;
  deleteTournament(id: string): Promise<void>;
  /** onResync: the live connection dropped and came back – changes may have been missed */
  subscribe(tournamentId: string, cb: ChangeHandler, onResync?: () => void): () => void;
}

export const keyOf = (table: Table, row: Row): Row =>
  table === 'tournament_players' ? { tournament_id: row.tournament_id, player_id: row.player_id } : { id: row.id };

/** Same rules as the call_match database function (kept in step with 007_calls_results.sql). */
export function callCheck(all: Match[], m: Match | undefined, board: string, marker: string | null, force: boolean): { result: CallResult; marker: string | null } {
  if (!m) return { result: 'gone', marker };
  if (m.status !== 'pending' || m.bull_up_winner_id || m.bull_up_skipped || !m.player1_id || !m.player2_id) return { result: 'taken', marker };
  if (force) return { result: 'ok', marker };
  if (m.board) return { result: 'taken', marker };
  const active = all.filter((x) => x.id !== m.id && x.tournament_id === m.tournament_id && x.player1_id && x.player2_id && (x.status === 'live' || (x.status === 'pending' && !!x.board)));
  if (active.some((x) => x.board === board)) return { result: 'board_busy', marker };
  const busy = (p: string) => active.some((x) => x.player1_id === p || x.player2_id === p || x.marker_player_id === p);
  if (busy(m.player1_id) || busy(m.player2_id)) return { result: 'player_busy', marker };
  return { result: 'ok', marker: marker && busy(marker) ? null : marker };
}

// only what the app uses (no created_at): visits are most of what's downloaded
const VISIT_COLS = 'id,match_id,tournament_id,leg_no,seq,player_id,darts,total,darts_used,dbl_attempts,bust';

// ---------------------------------------------------------------- Supabase
class SupabaseBackend implements Backend {
  mode = 'supabase' as const;
  sb: SupabaseClient;
  constructor(url: string, key: string) {
    this.sb = createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true } });
  }
  private uid: string | null = null;
  private initP: Promise<void> | null = null;
  init() {
    return (this.initP ??= (async () => {
      const { data } = await this.sb.auth.getSession();
      if (data.session) { this.uid = data.session.user.id; return; }
      const r = await this.sb.auth.signInAnonymously();
      if (r.error) { this.initP = null; throw new Error('Could not start a session: ' + r.error.message + ' (enable Anonymous sign-ins in Supabase → Authentication → Providers)'); }
      this.uid = r.data.user?.id ?? null;
    })());
  }
  me() { return this.uid; }
  async claimMatch(matchId: string, name: string, force: boolean) {
    return this.ok(await this.sb.rpc('claim_match', { p_match: matchId, p_name: name, p_force: force })) as any;
  }
  async releaseMatch(matchId: string) { this.ok(await this.sb.rpc('release_match', { p_match: matchId })); }
  private noCallFn = false;
  async callMatch(matchId: string, board: string, marker: string | null, force: boolean): Promise<CallResult> {
    if (!this.noCallFn) {
      const r = await this.sb.rpc('call_match', { p_match: matchId, p_board: board, p_marker: marker, p_force: force });
      if (!r.error) return r.data as CallResult;
      // setup part 7 not run yet: fall back to a plain update (works, just not collision-proof)
      if (!/call_match|could not find the function/i.test(r.error.message ?? '')) this.ok(r);
      this.noCallFn = true;
    }
    this.ok(await this.sb.from('matches').update({ board, marker_player_id: marker }).eq('id', matchId));
    return 'ok';
  }
  private ok<T>(r: { data: T; error: any; status?: number }): T {
    if (r.error) throw Object.assign(new Error(r.error.message || 'Request failed'), { code: r.error.code, status: r.status });
    return r.data;
  }
  async createTournament(name: string, pin: string, config: TournamentConfig) {
    return this.ok(await this.sb.rpc('create_tournament', { p_name: name, p_pin: pin, p_config: config })) as Membership;
  }
  async join(code: string, pin?: string) {
    return this.ok(await this.sb.rpc('join_tournament', { p_code: code, p_pin: pin ?? null })) as Membership;
  }
  async setPin(tournamentId: string, pin: string) { this.ok(await this.sb.rpc('set_admin_pin', { p_tournament: tournamentId, p_pin: pin })); }
  async load(id: string): Promise<TournamentData> {
    const t = this.ok(await this.sb.from('tournaments').select('*').eq('id', id).single()) as Tournament;
    const [groups, entrants, matches, legs, visits] = await Promise.all([
      this.sb.from('groups').select('*').eq('tournament_id', id),
      this.sb.from('tournament_players').select('*').eq('tournament_id', id),
      this.sb.from('matches').select('*').eq('tournament_id', id),
      this.sb.from('legs').select('*').eq('tournament_id', id),
      this.allVisits(id),
    ].map((p) => Promise.resolve(p).then((r: any) => this.ok(r))));
    const ids = (entrants as any[]).map((e) => e.player_id);
    const players = ids.length ? (this.ok(await this.sb.from('players').select('id,name').in('id', ids)) as Player[]) : [];
    return { tournament: t, groups: groups as any, entrants: entrants as any, matches: matches as any, legs: legs as any, visits: visits as any, players };
  }
  private async allVisits(id: string) {
    // page through (PostgREST caps rows per request)
    const out: Visit[] = [];
    for (let from = 0; ; from += 1000) {
      const r = await this.sb.from('visits').select(VISIT_COLS).eq('tournament_id', id).order('id').range(from, from + 999);
      if (r.error) return r;
      out.push(...(r.data as Visit[]));
      if (r.data.length < 1000) return { data: out, error: null };
    }
  }
  async listPlayers() { return this.ok(await this.sb.from('players').select('id,name,created_at').order('name')) as Player[]; }
  async career(playerId: string) { return this.ok(await this.sb.rpc('player_career', { p_player: playerId })) as Career; }
  async results() {
    const r = await this.sb.rpc('results_feed');
    if (r.error && /results_feed|could not find the function/i.test(r.error.message)) throw new Error('Rankings need one more setup step: run setup part 5 (004_results_feed.sql) in Supabase.');
    return this.ok(r) as Results;
  }
  private noStats = false;
  async saveMatchStats(matchIds: string[], rows: MatchSummary[]) {
    if (this.noStats || !matchIds.length) return;
    const r = await this.sb.rpc('save_match_stats', { p_matches: matchIds, p_rows: rows });
    if (r.error && /save_match_stats|could not find the function/i.test(r.error.message ?? '')) { this.noStats = true; return; } // part 9 not run yet
    this.ok(r);
  }
  async matchStats(playerIds: string[], tid: string) {
    const none = { rows: [] as MatchSummary[], untimed: [] as string[] };
    if (!playerIds.length) return none;
    const rows: MatchSummary[] = [];
    for (let i = 0; i < playerIds.length; i += 60) {
      const r = await this.sb.from('match_stats').select('*').in('player_id', playerIds.slice(i, i + 60)).neq('tournament_id', tid).order('completed_at', { ascending: false }).limit(5000);
      if (r.error) { if (/match_stats/.test(r.error.message ?? '')) return none; this.ok(r); }
      rows.push(...((r.data ?? []) as MatchSummary[]));
    }
    const u = await this.sb.from('match_stats').select('match_id').eq('tournament_id', tid).is('duration_s', null);
    return { rows, untimed: [...new Set(((u.data ?? []) as { match_id: string }[]).map((x) => x.match_id))] };
  }
  async insert(table: Table, rows: Row[]) { if (rows.length) this.ok(await this.sb.from(table).insert(rows)); }
  async update(table: Table, match: Row, patch: Row) { this.ok(await this.sb.from(table).update(patch).match(match)); }
  async remove(table: Table, match: Row, tid?: string) {
    this.ok(await this.sb.from(table).delete().match(match));
    // Database delete events can't be filtered by tournament (every device on every tournament would get
    // them), so deletes are announced only to devices following this tournament.
    const ch = tid ? this.channels.get(tid) : undefined;
    if (ch) ch.send({ type: 'broadcast', event: 'del', payload: { table, row: match } }).catch(() => {});
  }
  private channels = new Map<string, ReturnType<SupabaseClient['channel']>>();
  async deleteTournament(id: string) { this.ok(await this.sb.from('tournaments').delete().eq('id', id)); }
  subscribe(tid: string, cb: ChangeHandler, onResync?: () => void) {
    const ch = this.sb.channel('t-' + tid, { config: { broadcast: { self: false } } });
    const tables: Table[] = ['groups', 'tournament_players', 'matches', 'legs', 'visits'];
    for (const table of tables)
      for (const event of ['INSERT', 'UPDATE'] as const)
        ch.on('postgres_changes' as any, { event, schema: 'public', table, filter: `tournament_id=eq.${tid}` }, (p: any) => cb(table, event, p.new));
    ch.on('postgres_changes' as any, { event: 'UPDATE', schema: 'public', table: 'tournaments', filter: `id=eq.${tid}` }, (p: any) => cb('tournaments', 'UPDATE', p.new));
    ch.on('broadcast', { event: 'del' }, ({ payload }: any) => payload?.table && payload?.row && cb(payload.table, 'DELETE', payload.row));
    let joined = false;
    ch.subscribe((status) => {
      if (status !== 'SUBSCRIBED') return;
      if (joined) onResync?.(); // back after a drop: catch up on anything missed
      joined = true;
    });
    this.channels.set(tid, ch);
    return () => { this.channels.delete(tid); this.sb.removeChannel(ch); };
  }
}

// ---------------------------------------------------------------- Local
type LocalDB = Record<Table, Row[]> & { pins: Record<string, string> };
const LS_KEY = 'oche-local-db-v1';

class LocalBackend implements Backend {
  mode = 'local' as const;
  bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('oche-local') : null;
  private read(): LocalDB {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) return JSON.parse(raw);
    } catch { /* ignore */ }
    return { players: [], tournaments: [], groups: [], tournament_players: [], matches: [], legs: [], visits: [], pins: {} };
  }
  private write(db: LocalDB) { localStorage.setItem(LS_KEY, JSON.stringify(db)); }
  private emit(table: Table, event: 'INSERT' | 'UPDATE' | 'DELETE', row: Row) { this.bc?.postMessage({ table, event, row }); }
  private matches = (row: Row, m: Row) => Object.entries(m).every(([k, v]) => row[k] === v);
  private deviceId = (() => {
    try {
      let id = localStorage.getItem('oche-device-id');
      if (!id) { id = uid(); localStorage.setItem('oche-device-id', id); }
      return id;
    } catch { return uid(); }
  })();
  async init() {}
  me() { return this.deviceId; }
  /** ?local&net simulates a network: writes fail like a real dropped connection while the browser is offline. */
  private net() {
    if (typeof location !== 'undefined' && /[?&]net\b/.test(location.search) && typeof navigator !== 'undefined' && !navigator.onLine) throw new TypeError('Failed to fetch');
  }
  async claimMatch(matchId: string, name: string, force: boolean) {
    const db = this.read();
    const m = db.matches.find((x) => x.id === matchId);
    if (!m) throw new Error('Match not found');
    const fresh = m.marker_seen_at && Date.now() - Date.parse(m.marker_seen_at) < 120_000;
    if (m.marker_id && m.marker_id !== this.deviceId && fresh && !force) throw new Error(`This match is already being marked by ${m.marker_name ?? 'another device'}`);
    const patch = { marker_id: this.deviceId, marker_name: name || m.marker_name || 'Marker', marker_seen_at: new Date().toISOString() };
    Object.assign(m, patch); this.write(db); this.emit('matches', 'UPDATE', m);
    return patch;
  }
  async releaseMatch(matchId: string) {
    this.net();
    const db = this.read();
    const m = db.matches.find((x) => x.id === matchId);
    if (!m || (m.marker_id && m.marker_id !== this.deviceId)) return;
    Object.assign(m, { marker_id: null, marker_name: null, marker_seen_at: null }); this.write(db); this.emit('matches', 'UPDATE', m);
  }
  async callMatch(matchId: string, board: string, marker: string | null, force: boolean): Promise<CallResult> {
    this.net();
    const db = this.read();
    const m = db.matches.find((x) => x.id === matchId);
    const r = callCheck(db.matches as Match[], m as Match | undefined, board, marker, force);
    if (r.result !== 'ok') return r.result;
    Object.assign(m!, { board, marker_player_id: r.marker, called_at: new Date().toISOString() });
    this.write(db); this.emit('matches', 'UPDATE', m!);
    return 'ok';
  }
  async createTournament(name: string, pin: string, config: TournamentConfig) {
    if (pin.length < 4) throw new Error('Admin PIN must be at least 4 characters');
    const db = this.read();
    const t: Tournament = { id: uid(), name, code: generateCode(), status: 'setup', config, winner_id: null, created_at: new Date().toISOString() };
    db.tournaments.push(t); db.pins[t.id] = pin; this.write(db);
    return { id: t.id, code: t.code, role: 'admin' as Role };
  }
  async join(code: string, pin?: string) {
    const db = this.read();
    const t = db.tournaments.find((x) => x.code === code.trim().toUpperCase());
    if (!t) throw new Error('No tournament with that code on this device');
    if (pin && db.pins[t.id] !== pin) throw new Error('Wrong admin PIN');
    return { id: t.id, code: t.code, role: (pin ? 'admin' : 'scorer') as Role };
  }
  async setPin(id: string, pin: string) { const db = this.read(); db.pins[id] = pin; this.write(db); }
  async load(id: string): Promise<TournamentData> {
    const db = this.read();
    const tournament = db.tournaments.find((t) => t.id === id) as Tournament;
    if (!tournament) throw new Error('Tournament not found');
    const f = (tbl: Table) => db[tbl].filter((r) => r.tournament_id === id) as any[];
    const entrants = f('tournament_players');
    const ids = new Set(entrants.map((e) => e.player_id));
    return { tournament, groups: f('groups'), entrants, matches: f('matches'), legs: f('legs'), visits: f('visits'), players: db.players.filter((p) => ids.has(p.id)) as Player[] };
  }
  async listPlayers() { return [...this.read().players].sort((a, b) => a.name.localeCompare(b.name)) as Player[]; }
  async career(pid: string): Promise<Career> {
    const db = this.read();
    const matches = db.matches.filter((m) => m.player1_id === pid || m.player2_id === pid) as Match[];
    const mids = new Set(matches.map((m) => m.id));
    const tids = new Set(db.tournament_players.filter((e) => e.player_id === pid).map((e) => e.tournament_id));
    return { tournaments: db.tournaments.filter((t) => tids.has(t.id)) as any, matches, legs: db.legs.filter((l) => mids.has(l.match_id)) as any, visits: db.visits.filter((v) => mids.has(v.match_id)) as any };
  }
  async results(): Promise<Results> {
    const db = this.read();
    return {
      tournaments: db.tournaments.filter((t) => !t.config.quick).map((t) => ({ id: t.id, name: t.name, status: t.status, winner_id: t.winner_id, created_at: t.created_at })),
      matches: db.matches.filter((m) => m.status === 'complete' && m.player1_id && m.player2_id && !db.tournaments.find((t) => t.id === m.tournament_id)?.config?.quick).map((m) => {
        const h = db.tournaments.find((t) => t.id === m.tournament_id)?.config?.handicaps ?? {};
        return { ...m, handicap: h[m.player1_id] !== undefined || h[m.player2_id] !== undefined };
      }) as any,
      players: db.players.map((p) => ({ id: p.id, name: p.name })),
    };
  }
  private statsKey = 'oche-local-stats';
  private readStats(): MatchSummary[] { try { return JSON.parse(localStorage.getItem(this.statsKey) || '[]'); } catch { return []; } }
  async saveMatchStats(matchIds: string[], rows: MatchSummary[]) {
    this.net();
    const ids = new Set(matchIds);
    localStorage.setItem(this.statsKey, JSON.stringify([...this.readStats().filter((r) => !ids.has(r.match_id)), ...rows.filter((r) => ids.has(r.match_id))]));
  }
  async matchStats(playerIds: string[], tid: string) {
    const ids = new Set(playerIds), all = this.readStats();
    return {
      rows: all.filter((r) => ids.has(r.player_id) && r.tournament_id !== tid).sort((a, b) => b.completed_at.localeCompare(a.completed_at)),
      untimed: [...new Set(all.filter((r) => r.tournament_id === tid && r.duration_s === null).map((r) => r.match_id))],
    };
  }
  async insert(table: Table, rows: Row[]) {
    this.net();
    const db = this.read();
    for (const r of rows) {
      const k = keyOf(table, r);
      if (db[table].some((x) => this.matches(x, k))) throw new Error('duplicate key');
      db[table].push({ ...r });
    }
    this.write(db); rows.forEach((r) => this.emit(table, 'INSERT', r));
  }
  async update(table: Table, m: Row, patch: Row) {
    this.net();
    const db = this.read();
    const changed: Row[] = [];
    db[table] = db[table].map((r) => (this.matches(r, m) ? (changed.push({ ...r, ...patch }), { ...r, ...patch }) : r));
    this.write(db); changed.forEach((r) => this.emit(table, 'UPDATE', r));
  }
  async remove(table: Table, m: Row) {
    this.net();
    const db = this.read();
    const gone = db[table].filter((r) => this.matches(r, m));
    db[table] = db[table].filter((r) => !this.matches(r, m));
    if (table === 'matches') {
      const ids = new Set(gone.map((g) => g.id)); db.visits = db.visits.filter((v) => !ids.has(v.match_id)); db.legs = db.legs.filter((l) => !ids.has(l.match_id));
      localStorage.setItem(this.statsKey, JSON.stringify(this.readStats().filter((r) => !ids.has(r.match_id)))); // like the database's cascade
    }
    this.write(db); gone.forEach((r) => this.emit(table, 'DELETE', r));
  }
  async deleteTournament(id: string) {
    const db = this.read();
    for (const t of ['groups', 'tournament_players', 'matches', 'legs', 'visits'] as Table[]) db[t] = db[t].filter((r) => r.tournament_id !== id);
    db.tournaments = db.tournaments.filter((t) => t.id !== id);
    delete db.pins[id];
    localStorage.setItem(this.statsKey, JSON.stringify(this.readStats().filter((r) => r.tournament_id !== id)));
    this.write(db);
  }
  subscribe(tid: string, cb: ChangeHandler, _onResync?: () => void) {
    if (!this.bc) return () => {};
    const h = (e: MessageEvent) => { const { table, event, row } = e.data; if (table === 'tournaments' ? row.id === tid : row.tournament_id === tid) cb(table, event, row); };
    this.bc.addEventListener('message', h);
    return () => this.bc?.removeEventListener('message', h);
  }
}

const URL_ = SUPABASE_URL;
const KEY_ = SUPABASE_KEY;
// ?local in the address forces device-only mode (handy for testing)
const forceLocal = typeof location !== 'undefined' && /[?&]local\b/.test(location.search);
export const backend: Backend = !forceLocal && URL_ && KEY_ && !URL_.includes('YOUR-PROJECT') ? new SupabaseBackend(URL_, KEY_) : new LocalBackend();

// remembered tournaments on this device
const MEM_KEY = 'oche-memberships';
export const memberships = {
  list(): Membership[] { try { return JSON.parse(localStorage.getItem(MEM_KEY) || '[]'); } catch { return []; } },
  save(m: Membership) {
    const all = memberships.list().filter((x) => x.id !== m.id);
    const prev = memberships.list().find((x) => x.id === m.id);
    all.unshift({ ...prev, ...m, role: prev?.role === 'admin' ? 'admin' : m.role });
    localStorage.setItem(MEM_KEY, JSON.stringify(all));
  },
  forget(id: string) { localStorage.setItem(MEM_KEY, JSON.stringify(memberships.list().filter((x) => x.id !== id))); },
  get(id: string) { return memberships.list().find((x) => x.id === id); },
};
