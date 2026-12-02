// Tournament logic: group distribution, round-robin fixtures, league tables,
// tie-breaks, qualification and knockout bracket generation/progression.
import type { Group, KoDraw, Match, Stage, TieBreaker, TournamentConfig, TournamentData, TournamentPlayer } from './types';
import { computeStats } from './stats';

export const uid = (): string => crypto.randomUUID();
export const groupName = (i: number) => 'Group ' + String.fromCharCode(65 + i);
export const groupLetter = (g: Group) => g.name.replace(/^Group\s+/i, '');

export const defaultConfig = (): TournamentConfig => ({
  startScore: 501,
  outRule: 'double',
  numGroups: 4,
  playersPerGroup: 3,
  qualifiersPerGroup: 2,
  pointsWin: 2,
  pointsLoss: 0,
  tieBreakers: ['legDiff', 'legsFor', 'h2h'],
  lengths: { group: 3, R16: 5, QF: 5, SF: 7, F: 9, '3P': 5, plate: 3 },
  alternateStart: true,
  decidingLegBullUp: false,
  thirdPlace: false,
  plate: false,
  seedingMethod: 'serpentine',
});

/** Distribute seeded player ids into groups. Serpentine: A B C D D C B A ... */
export function distribute(seeded: string[], numGroups: number, method: 'serpentine' | 'straight'): string[][] {
  const out: string[][] = Array.from({ length: numGroups }, () => []);
  seeded.forEach((p, i) => {
    const row = Math.floor(i / numGroups);
    let g = i % numGroups;
    if (method === 'serpentine' && row % 2 === 1) g = numGroups - 1 - g;
    out[g].push(p);
  });
  return out;
}

/** Round-robin rounds using the circle method. Returns rounds of [a, b] pairs. */
export function roundRobin(ids: string[]): [string, string][][] {
  const list: (string | null)[] = [...ids];
  if (list.length % 2) list.push(null);
  const n = list.length;
  const rounds: [string, string][][] = [];
  for (let r = 0; r < n - 1; r++) {
    const round: [string, string][] = [];
    for (let i = 0; i < n / 2; i++) {
      const a = list[i], b = list[n - 1 - i];
      if (a && b) round.push(r % 2 === 0 ? [a, b] : [b, a]);
    }
    rounds.push(round);
    list.splice(1, 0, list.pop()!); // rotate all but first
  }
  return rounds;
}

/** Build group fixtures for every group, interleaved round by round so boards stay busy. */
export function buildGroupFixtures(tournamentId: string, groups: Group[], entrants: TournamentPlayer[], bestOf: number): Match[] {
  const perGroup = groups
    .sort((a, b) => a.position - b.position)
    .map((g) => ({ g, rounds: roundRobin(entrants.filter((e) => e.group_id === g.id).sort((a, b) => a.group_pos - b.group_pos).map((e) => e.player_id)) }));
  const maxRounds = Math.max(0, ...perGroup.map((x) => x.rounds.length));
  const matches: Match[] = [];
  let order = 1;
  for (let r = 0; r < maxRounds; r++)
    for (const { g, rounds } of perGroup)
      (rounds[r] ?? []).forEach(([a, b], slot) =>
        matches.push(blankMatch({ tournament_id: tournamentId, stage: 'group', round: 'G', round_index: r, slot, group_id: g.id, player1_id: a, player2_id: b, best_of: bestOf, order_no: order++ })));
  return matches;
}

export function blankMatch(p: Partial<Match> & Pick<Match, 'tournament_id' | 'stage' | 'round' | 'best_of'>): Match {
  return {
    id: uid(), round_index: 0, slot: 0, group_id: null, player1_id: null, player2_id: null,
    status: 'pending', bull_up_winner_id: null, bull_up_skipped: false, winner_id: null,
    p1_legs: 0, p2_legs: 0, board: null, order_no: 0, started_at: null, completed_at: null,
    marker_id: null, marker_name: null, marker_seen_at: null, marker_player_id: null, ...p,
  };
}

// ---- league tables ---------------------------------------------------------
export interface TableRow {
  playerId: string; played: number; won: number; lost: number;
  legsFor: number; legsAgainst: number; legDiff: number; points: number;
  /** 3-dart average in this group's matches (only when visits are given) */
  avg?: number;
  position: number; tied: boolean; // tied = unresolved by tie-breakers -> playoff needed
}

export function groupTable(groupId: string, data: Pick<TournamentData, 'entrants' | 'matches'> & Partial<Pick<TournamentData, 'legs' | 'visits'>>, cfg: TournamentConfig): TableRow[] {
  const ids = data.entrants.filter((e) => e.group_id === groupId).sort((a, b) => a.group_pos - b.group_pos).map((e) => e.player_id);
  const ms = data.matches.filter((m) => m.stage === 'group' && m.group_id === groupId && m.status === 'complete' && m.result_type !== 'void');
  const rows = new Map<string, TableRow>(ids.map((id) => [id, { playerId: id, played: 0, won: 0, lost: 0, legsFor: 0, legsAgainst: 0, legDiff: 0, points: 0, position: 0, tied: false }]));
  for (const m of ms) {
    const a = rows.get(m.player1_id!), b = rows.get(m.player2_id!);
    if (!a || !b || m.result_type === 'void' || !m.winner_id) continue; // void matches count for nothing
    a.played++; b.played++;
    a.legsFor += m.p1_legs; a.legsAgainst += m.p2_legs;
    b.legsFor += m.p2_legs; b.legsAgainst += m.p1_legs;
    const aWon = m.winner_id === m.player1_id;
    (aWon ? a : b).won++; (aWon ? b : a).lost++;
    (aWon ? a : b).points += cfg.pointsWin; (aWon ? b : a).points += cfg.pointsLoss;
  }
  for (const r of rows.values()) r.legDiff = r.legsFor - r.legsAgainst;
  // averages only when they're used (tie-break, or a ranked knockout draw) – they need every visit replayed
  if (data.visits && (cfg.tieBreakers.includes('avg') || cfg.koDraw === 'ranked')) {
    // 3-dart average over this group's played matches (walkovers/voids have no darts that count)
    const ids = new Set(ms.map((m) => m.id));
    const t = { id: '', name: '', code: '', status: 'groups', config: cfg, winner_id: null, created_at: '' } as const;
    const st = computeStats(ms.map((match) => ({ match, tournament: t as any })), data.legs ?? [], data.visits.filter((v) => ids.has(v.match_id)), [...rows.keys()], { includeHandicap: true });
    for (const r of rows.values()) r.avg = Math.round((st.get(r.playerId)?.avg ?? 0) * 100) / 100;
  }

  const h2hPoints = (pid: string, among: string[]) => ms
    .filter((m) => among.includes(m.player1_id!) && among.includes(m.player2_id!) && m.winner_id === pid).length;

  const key = (r: TableRow, tb: TieBreaker, among: string[]) =>
    tb === 'points' ? r.points : tb === 'legDiff' ? r.legDiff : tb === 'legsFor' ? r.legsFor : tb === 'avg' ? r.avg ?? 0 : h2hPoints(r.playerId, among);

  // Sort by points, then resolve ties group-by-group using the configured breakers in order.
  const order: TieBreaker[] = ['points', ...cfg.tieBreakers.filter((t) => t !== 'points')];
  const rank = (list: TableRow[], level: number): TableRow[][] => {
    if (list.length <= 1 || level >= order.length) return [list];
    const among = list.map((r) => r.playerId);
    const buckets = new Map<number, TableRow[]>();
    for (const r of list) { const k = key(r, order[level], among); if (!buckets.has(k)) buckets.set(k, []); buckets.get(k)!.push(r); }
    return [...buckets.entries()].sort((x, y) => y[0] - x[0]).flatMap(([, b]) => rank(b, level + 1));
  };
  const tiers = rank([...rows.values()], 0);
  const sorted: TableRow[] = [];
  for (const tier of tiers) {
    tier.sort((a, b) => ids.indexOf(a.playerId) - ids.indexOf(b.playerId));
    for (const r of tier) { r.tied = tier.length > 1 && r.played > 0; sorted.push(r); }
  }
  // Admin override (e.g. after a deciding playoff) replaces the computed order.
  const ov = cfg.groupOrderOverride?.[groupId];
  if (ov && ov.length) {
    sorted.sort((a, b) => ov.indexOf(a.playerId) - ov.indexOf(b.playerId));
    sorted.forEach((r) => (r.tied = false));
  }
  sorted.forEach((r, i) => (r.position = i + 1));
  return sorted;
}

export const groupStageComplete = (data: Pick<TournamentData, 'matches'>) => {
  const g = data.matches.filter((m) => m.stage === 'group');
  return g.length > 0 && g.every((m) => m.status === 'complete');
};

// ---- knockout --------------------------------------------------------------
export function roundName(size: number): string {
  // size = number of players in that round
  if (size === 2) return 'F';
  if (size === 4) return 'SF';
  if (size === 8) return 'QF';
  return 'R' + size;
}
export const ROUND_LABEL: Record<string, string> = { F: 'Final', SF: 'Semi-finals', QF: 'Quarter-finals', '3P': 'Third-place playoff', G: 'Group' };
export const roundLabel = (r: string) => ROUND_LABEL[r] ?? `Last ${r.slice(1)}`;

/** Standard seeded bracket order, e.g. 8 -> [1,8,4,5,2,7,3,6]. */
export function bracketOrder(size: number): number[] {
  let order = [1, 2];
  while (order.length < size) {
    const n = order.length * 2 + 1;
    order = order.flatMap((s) => [s, n - s]);
  }
  return order;
}

export interface Entrant { playerId: string; group: string; rank: number }

/** Seed qualifiers: all group winners first, then runners-up (reverse group order) etc. */
export function seedQualifiers(groupResults: { group: string; order: string[] }[], from: number, count: number): Entrant[] {
  const out: Entrant[] = [];
  for (let r = from; r < from + count; r++) {
    const row = groupResults.filter((g) => g.order[r]).map((g) => ({ playerId: g.order[r], group: g.group, rank: r + 1 }));
    out.push(...(r % 2 === 1 ? row.reverse() : row));
  }
  return out;
}

/** First-round pairings with byes for top seeds; avoids same-group first-round meetings when possible. */
export function firstRoundPairs(entrants: Entrant[]): { size: number; pairs: [Entrant | null, Entrant | null][] } {
  let size = 2;
  while (size < entrants.length) size *= 2;
  const order = bracketOrder(size);
  const pairs: [Entrant | null, Entrant | null][] = [];
  for (let i = 0; i < order.length; i += 2) pairs.push([entrants[order[i] - 1] ?? null, entrants[order[i + 1] - 1] ?? null]);
  const clash = (p: [Entrant | null, Entrant | null]) => !!p[0] && !!p[1] && p[0].group === p[1].group;
  for (let i = 0; i < pairs.length; i++) {
    if (!clash(pairs[i])) continue;
    for (let j = 0; j < pairs.length; j++) {
      if (i === j || !pairs[j][1]) continue;
      const a: [Entrant | null, Entrant | null] = [pairs[i][0], pairs[j][1]];
      const b: [Entrant | null, Entrant | null] = [pairs[j][0], pairs[i][1]];
      if (!clash(a) && !clash(b)) { const t = pairs[i][1]; pairs[i][1] = pairs[j][1]; pairs[j][1] = t; break; }
    }
  }
  return { size, pairs };
}

/** Create every match of a knockout bracket. Later rounds start empty and fill as winners progress. */
export function buildBracket(tournamentId: string, stage: Stage, entrants: Entrant[], cfg: TournamentConfig, startOrder: number): Match[] {
  if (entrants.length < 2) return [];
  const { size, pairs } = firstRoundPairs(entrants);
  const matches: Match[] = [];
  let order = startOrder;
  const lengthFor = (round: string) => (stage === 'plate' ? cfg.lengths.plate : cfg.lengths[round] ?? cfg.lengths.QF);
  let roundSize = size, ri = 0;
  while (roundSize >= 2) {
    const round = roundName(roundSize);
    for (let slot = 0; slot < roundSize / 2; slot++) {
      const m = blankMatch({ tournament_id: tournamentId, stage, round, round_index: ri, slot, best_of: lengthFor(round), order_no: order++ });
      if (ri === 0) { m.player1_id = pairs[slot][0]?.playerId ?? null; m.player2_id = pairs[slot][1]?.playerId ?? null; }
      matches.push(m);
    }
    roundSize /= 2; ri++;
  }
  if (stage === 'ko' && cfg.thirdPlace && size >= 4)
    matches.push(blankMatch({ tournament_id: tournamentId, stage, round: '3P', round_index: ri - 1, slot: 1, best_of: cfg.lengths['3P'], order_no: order++ }));
  return matches;
}

/** True when a first-round slot is a bye (one player, the other side permanently empty). */
export const isBye = (m: Match, all: Match[]) => {
  if (m.round_index !== 0 || m.round === '3P') return false;
  return (!!m.player1_id) !== (!!m.player2_id) && m.status !== 'complete';
};

/**
 * Work out what should change after results: byes auto-advance, winners fill the next
 * round, semi-final losers fill the third-place playoff. Returns patches to apply.
 */
export function progressBracket(matches: Match[]): { id: string; patch: Partial<Match> }[] {
  const patches: { id: string; patch: Partial<Match> }[] = [];
  const work = matches.map((m) => ({ ...m }));
  const now = new Date().toISOString();
  for (const stage of ['ko', 'plate'] as Stage[]) {
    const ms = work.filter((m) => m.stage === stage && m.round !== '3P');
    if (!ms.length) continue;
    const at = (ri: number, slot: number) => ms.find((m) => m.round_index === ri && m.slot === slot);
    const set = (m: Match, patch: Partial<Match>) => {
      Object.assign(m, patch);
      const existing = patches.find((p) => p.id === m.id);
      if (existing) Object.assign(existing.patch, patch); else patches.push({ id: m.id, patch: { ...patch } });
    };
    // byes
    for (const m of ms.filter((m) => m.round_index === 0 && m.status !== 'complete')) {
      const one = m.player1_id ?? m.player2_id;
      if (one && !(m.player1_id && m.player2_id)) set(m, { status: 'complete', winner_id: one, completed_at: now });
    }
    const maxRi = Math.max(...ms.map((m) => m.round_index));
    for (let ri = 0; ri < maxRi; ri++) {
      for (const m of ms.filter((x) => x.round_index === ri)) {
        const next = at(ri + 1, Math.floor(m.slot / 2));
        if (!next || next.status !== 'pending') continue;
        const key = m.slot % 2 === 0 ? 'player1_id' : 'player2_id';
        const want = m.status === 'complete' ? m.winner_id : null;
        if (next[key] !== want) set(next, { [key]: want } as Partial<Match>);
      }
    }
    const third = work.find((m) => m.stage === stage && m.round === '3P');
    if (third && third.status === 'pending') {
      const sfs = ms.filter((m) => m.round === 'SF').sort((a, b) => a.slot - b.slot);
      const loser = (m?: Match) => (m && m.status === 'complete' && m.player1_id && m.player2_id ? (m.winner_id === m.player1_id ? m.player2_id : m.player1_id) : null);
      const l1 = loser(sfs[0]), l2 = loser(sfs[1]);
      if (third.player1_id !== l1 || third.player2_id !== l2) set(third, { player1_id: l1, player2_id: l2 });
    }
  }
  return patches;
}

/** Group standings in the form used for seeding the knockout. */
export function groupResults(data: TournamentData) {
  return [...data.groups].sort((a, b) => a.position - b.position).map((g) => ({
    group: groupLetter(g),
    order: groupTable(g.id, data, data.tournament.config).map((r) => r.playerId),
  }));
}

/**
 * Put qualifiers in seed order for the chosen draw:
 *  - seeded: group winners first (group order), then runners-up, … (classic)
 *  - ranked: by finishing position, then points per match, leg difference per match, legs won per match, average
 *  - random: a random draw (group-mates are still kept apart in the first round where possible)
 */
export function drawQualifiers(entrants: Entrant[], draw: KoDraw = 'seeded', rows: Map<string, TableRow> = new Map(), random: () => number = Math.random): Entrant[] {
  if (draw === 'random') {
    const a = [...entrants];
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  if (draw === 'ranked') {
    const per = (e: Entrant, f: (r: TableRow) => number) => { const r = rows.get(e.playerId); return r && r.played ? f(r) / r.played : 0; };
    return [...entrants].sort((a, b) => a.rank - b.rank
      || per(b, (r) => r.points) - per(a, (r) => r.points)
      || per(b, (r) => r.legDiff) - per(a, (r) => r.legDiff)
      || per(b, (r) => r.legsFor) - per(a, (r) => r.legsFor)
      || (rows.get(b.playerId)?.avg ?? 0) - (rows.get(a.playerId)?.avg ?? 0));
  }
  return entrants;
}

export function buildKnockout(data: TournamentData, random: () => number = Math.random): Match[] {
  const cfg = data.tournament.config;
  const res = groupResults(data);
  const rows = new Map<string, TableRow>();
  if ((cfg.koDraw ?? 'seeded') === 'ranked') for (const g of data.groups) for (const r of groupTable(g.id, data, cfg)) rows.set(r.playerId, r);
  const draw = (e: Entrant[]) => drawQualifiers(e, cfg.koDraw ?? 'seeded', rows, random);
  const startOrder = Math.max(0, ...data.matches.map((m) => m.order_no)) + 1;
  const main = buildBracket(data.tournament.id, 'ko', draw(seedQualifiers(res, 0, cfg.qualifiersPerGroup)), cfg, startOrder);
  let plate: Match[] = [];
  if (cfg.plate) {
    const maxSize = Math.max(...res.map((r) => r.order.length));
    plate = buildBracket(data.tournament.id, 'plate', draw(seedQualifiers(res, cfg.qualifiersPerGroup, maxSize - cfg.qualifiersPerGroup)), cfg, startOrder + main.length);
  }
  return [...main, ...plate];
}

export const finalMatch = (matches: Match[], stage: Stage = 'ko') => {
  const ms = matches.filter((m) => m.stage === stage && m.round !== '3P');
  if (!ms.length) return undefined;
  const maxRi = Math.max(...ms.map((m) => m.round_index));
  return ms.find((m) => m.round_index === maxRi);
};

export function generateCode(len = 6) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

/**
 * Randomise the group-stage schedule without touching the groups.
 * Only fixtures that haven't started are changed: their play order, which round they fall in
 * and who is listed first. Every pairing is kept, and order numbers already used by started
 * matches stay put. Returns patches to apply.
 */
export function shuffleGroupFixtures(matches: Match[], groups: Group[], random: () => number = Math.random): { id: string; patch: Partial<Match> }[] {
  const shuffle = <T,>(a: T[]) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
  const open = matches.filter((m) => m.stage === 'group' && m.status === 'pending' && !m.bull_up_winner_id && !m.bull_up_skipped && m.player1_id && m.player2_id);
  if (open.length < 2) return [];
  const key = (a: string, b: string) => [a, b].sort().join('|');
  const rounds: { m: Match; round: number }[][] = [];
  for (const g of [...groups].sort((a, b) => a.position - b.position)) {
    const ms = open.filter((m) => m.group_id === g.id);
    if (!ms.length) continue;
    const players = shuffle([...new Set(ms.flatMap((m) => [m.player1_id!, m.player2_id!]))]);
    const roundOf = new Map<string, number>();
    roundRobin(players).forEach((r, i) => r.forEach(([a, b]) => roundOf.set(key(a, b), i)));
    const extra = 1000; // duplicate / manually added pairings go after a full cycle
    const used = new Set<string>();
    const placed = shuffle(ms).map((m) => {
      const k = key(m.player1_id!, m.player2_id!);
      const r = roundOf.has(k) && !used.has(k) ? roundOf.get(k)! : extra + Math.floor(random() * 100);
      used.add(k);
      return { m, round: r };
    });
    placed.forEach((x) => { (rounds[x.round] ??= []).push(x); });
  }
  // interleave groups round by round (keeps boards busy and gives players a rest)
  const sequence = rounds.filter(Boolean).flatMap((r) => shuffle(r)).map((x) => x.m);
  const slots = open.map((m) => m.order_no).sort((a, b) => a - b);
  return sequence.map((m, i) => {
    const swap = random() < 0.5;
    return { id: m.id, patch: { order_no: slots[i], player1_id: swap ? m.player2_id : m.player1_id, player2_id: swap ? m.player1_id : m.player2_id } };
  });
}

// ---------------------------------------------------------------- board caller
/** Group fixtures go in fixture order (order_no, which the queue arrows and Skip change); knockout rounds go in round order. */
export const koRound = (m: Match) => (m.stage === 'group' ? 0 : m.round_index);

/** A match is "on" a board when it's live there, or called there and waiting to start. */
export const boardBusy = (matches: Match[], board: string) =>
  matches.some((m) => m.board === board && (m.status === 'live' || (m.status === 'pending' && !!m.player1_id && !!m.player2_id)));

/** Players who are playing, called to play, or down to mark a live/called match right now. */
export function busyPlayers(matches: Match[]) {
  const active = matches.filter((m) => m.player1_id && m.player2_id && (m.status === 'live' || (m.status === 'pending' && m.board)));
  return {
    playing: new Set(active.flatMap((m) => [m.player1_id!, m.player2_id!])),
    marking: new Set(active.map((m) => m.marker_player_id).filter(Boolean) as string[]),
  };
}

/**
 * Who should mark `match` on `board`:
 *  - 'loser' / 'winner': that player from the last finished match on this board, if they're free
 *  - otherwise (or 'free'): a free player who has marked least so far, preferring one whose own next
 *    match is furthest away (so marking doesn't hold up the next fixtures)
 *  - 'none': nobody is asked
 */
export function chooseMarker(matches: Match[], match: Match, board: string, rule: 'loser' | 'winner' | 'free' | 'none' = 'loser', players: string[] = []): string | null {
  if (rule === 'none') return null;
  const { playing, marking } = busyPlayers(matches.filter((m) => m.id !== match.id));
  const free = (p: string | null | undefined) => !!p && p !== match.player1_id && p !== match.player2_id && !playing.has(p) && !marking.has(p);
  if (rule === 'loser' || rule === 'winner') {
    const last = matches.filter((m) => m.board === board && m.status === 'complete' && m.winner_id && m.player1_id && m.player2_id)
      .sort((a, b) => (b.completed_at ?? '').localeCompare(a.completed_at ?? ''))[0];
    if (last) {
      const loser = last.winner_id === last.player1_id ? last.player2_id : last.player1_id;
      const want = rule === 'loser' ? loser : last.winner_id;
      if (free(want)) return want!;
    }
  }
  const marks = new Map<string, number>();
  for (const m of matches) if (m.marker_player_id) marks.set(m.marker_player_id, (marks.get(m.marker_player_id) ?? 0) + 1);
  const lastPlayed = new Map<string, string>();
  for (const m of matches) if (m.status === 'complete' && m.completed_at) for (const p of [m.player1_id, m.player2_id]) if (p && (lastPlayed.get(p) ?? '') < m.completed_at) lastPlayed.set(p, m.completed_at);
  // prefer someone whose own next match is furthest away, so marking doesn't hold up the next fixtures
  const nextMatch = new Map<string, number>();
  for (const m of matches) if (m.id !== match.id && m.status === 'pending' && m.player1_id && m.player2_id)
    for (const p of [m.player1_id, m.player2_id]) nextMatch.set(p, Math.min(nextMatch.get(p) ?? Infinity, m.order_no));
  const pool = (players.length ? players : [...new Set(matches.flatMap((m) => [m.player1_id, m.player2_id]).filter(Boolean) as string[])]).filter(free);
  pool.sort((a, b) => (marks.get(a) ?? 0) - (marks.get(b) ?? 0)
    || (nextMatch.get(b) ?? Infinity) - (nextMatch.get(a) ?? Infinity)
    || (lastPlayed.get(a) ?? '').localeCompare(lastPlayed.get(b) ?? '') || a.localeCompare(b));
  return pool[0] ?? null;
}

/**
 * Choose fixtures for free boards. Rules, in order:
 *  - only matches with both players known and not yet called/started
 *  - nobody plays on two boards at once (a player already live or called is skipped)
 *  - group stage before knockout, plate after main knockout rounds of the same depth
 *  - give a rest: avoid players who finished one of the last few matches, when another match is available
 *  - otherwise follow the fixture order
 */
export function callMatches(matches: Match[], boards: string[], onlyBoards?: string[], opts: { markerRule?: 'loser' | 'winner' | 'free' | 'none'; players?: string[]; out?: string[]; away?: Set<string>; leave?: Map<string, number>; fast?: boolean } = {}): { id: string; patch: Partial<Match> }[] {
  const work = matches.map((m) => ({ ...m }));
  const patches: { id: string; patch: Partial<Match> }[] = [];
  const completed = work.filter((m) => m.status === 'complete' && m.completed_at && m.player1_id && m.player2_id)
    .sort((a, b) => (b.completed_at ?? '').localeCompare(a.completed_at ?? ''));
  const recent = new Set(completed.slice(0, Math.max(1, boards.length)).flatMap((m) => [m.player1_id!, m.player2_id!]));
  const stageRank = (m: Match) => (m.stage === 'group' ? 0 : 1);
  for (const board of onlyBoards ?? boards) {
    if (!boards.includes(board) || opts.out?.includes(board) || boardBusy(work, board)) continue;
    const { playing, marking } = busyPlayers(work);
    const busy = new Set([...playing, ...marking, ...(opts.away ?? [])]); // marking elsewhere or not here yet: can't be called to play
    const eligible = work.filter((m) => m.status === 'pending' && !m.board && m.player1_id && m.player2_id && !busy.has(m.player1_id) && !busy.has(m.player2_id));
    if (!eligible.length) continue;
    const tired = (m: Match) => (recent.has(m.player1_id!) || recent.has(m.player2_id!) ? 1 : 0);
    // players leaving early get their matches first (soonest leaver first)
    const leaving = (m: Match) => Math.min(opts.leave?.get(m.player1_id!) ?? Infinity, opts.leave?.get(m.player2_id!) ?? Infinity);
    // fast: no resting – players with the most games left go first; otherwise rest anyone who just played
    const left = new Map<string, number>();
    if (opts.fast) for (const m of work) if (m.status === 'pending' && m.player1_id && m.player2_id) for (const p of [m.player1_id, m.player2_id]) left.set(p, (left.get(p) ?? 0) + 1);
    const load = (m: Match) => { const a = left.get(m.player1_id!) ?? 0, b = left.get(m.player2_id!) ?? 0; return Math.max(a, b) * 100 + Math.min(a, b); };
    // a group's turn is its earliest unplayed, uncalled fixture; a playable game of that group takes the turn
    const turn = new Map<string, number>();
    for (const m of work) if (m.stage === 'group' && m.group_id && m.status === 'pending' && !m.board) turn.set(m.group_id, Math.min(turn.get(m.group_id) ?? Infinity, m.order_no));
    const turnOf = (m: Match) => (m.stage === 'group' && m.group_id ? turn.get(m.group_id) ?? m.order_no : m.order_no);
    eligible.sort((a, b) => stageRank(a) - stageRank(b) || (leaving(a) === leaving(b) ? 0 : leaving(a) < leaving(b) ? -1 : 1)
      || (opts.fast ? load(b) - load(a) : tired(a) - tired(b)) || koRound(a) - koRound(b) || turnOf(a) - turnOf(b) || a.order_no - b.order_no);
    const pick = eligible[0];
    pick.board = board;
    pick.marker_player_id = chooseMarker(work, pick, board, opts.markerRule ?? 'loser', opts.players);
    patches.push({ id: pick.id, patch: { board, marker_player_id: pick.marker_player_id } });
  }
  return patches;
}

/** Matches called to a board that haven't started after `mins` minutes. */
export function staleCalls(matches: Match[], now: number, mins = 5) {
  return matches.filter((m) => m.status === 'pending' && m.board && m.player1_id && m.player2_id && !m.bull_up_winner_id && !m.bull_up_skipped
    && m.called_at && now - Date.parse(m.called_at) >= mins * 60_000);
}

/** Order number that puts a match at the back of the queue (after every unplayed match). */
export const backOfQueue = (matches: Match[]) => Math.max(0, ...matches.map((m) => m.order_no)) + 1;

/** The result patch for awarding a match without playing it (or voiding it). */
export function resultPatch(m: Match, kind: 'walkover' | 'void', winner: string | null, now = new Date().toISOString()): Partial<Match> {
  if (kind === 'void') return { result_type: 'void', status: 'complete', winner_id: null, p1_legs: 0, p2_legs: 0, completed_at: now };
  const need = Math.ceil(m.best_of / 2);
  return { result_type: 'walkover', status: 'complete', winner_id: winner, p1_legs: winner === m.player1_id ? need : 0, p2_legs: winner === m.player2_id ? need : 0, completed_at: now };
}
