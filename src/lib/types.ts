// Domain types. Rows mirror the Postgres tables in supabase/migrations.

export type OutRule = 'double' | 'straight' | 'master';
export type TieBreaker = 'points' | 'legDiff' | 'legsFor' | 'h2h' | 'avg';
/** How the knockout is drawn: by group finishing order (classic), ranked by group record, or a random draw. */
export type KoDraw = 'seeded' | 'ranked' | 'random';
export type Role = 'scorer' | 'admin';

/** A single dart. s = segment (0 miss, 1-20, 25 bull). m = multiplier (bull: 1 = 25, 2 = 50). */
export interface Dart { s: number; m: 1 | 2 | 3 }

export interface StageLengths {
  group: number;
  R64?: number; R32?: number; R16?: number;
  QF: number; SF: number; F: number;
  '3P': number;
  plate: number;
  [round: string]: number | undefined;
}

export interface TournamentConfig {
  startScore: number;            // 301 / 501 / 701 or custom
  outRule: OutRule;
  /** 'double': players start scoring only once they hit a double (default straight in) */
  inRule?: 'straight' | 'double';
  /** a one-off game (not a tournament): hidden from tournament lists, rankings and learning */
  quick?: boolean;
  numGroups: number;
  playersPerGroup: number;
  qualifiersPerGroup: number;
  pointsWin: number;             // 2 or 3
  pointsLoss: number;            // normally 0
  tieBreakers: TieBreaker[];     // applied in order after points
  lengths: StageLengths;         // best-of legs per stage
  alternateStart: boolean;       // starting player alternates each leg
  decidingLegBullUp: boolean;    // extra bull-up for a deciding leg
  thirdPlace: boolean;
  plate: boolean;                // plate knockout for non-qualifiers
  seedingMethod: 'serpentine' | 'straight';
  /** Knockout draw (default 'seeded') */
  koDraw?: KoDraw;
  /** Handicaps: a player's own starting score (e.g. 401 instead of 501) */
  handicaps?: Record<string, number>;
  /** Board names, e.g. ['1','2','3'] (board caller) */
  boards?: string[];
  /** Automatically call the next match to a board when it frees up */
  autoCall?: boolean;
  /** Boards temporarily out of use (broken board, dead iPad…): the caller skips them */
  boardsOut?: string[];
  /** Warn in the command centre when a called match hasn't started after this many minutes (default 5) */
  callAlertMins?: number;
  /** Who the board caller asks to mark: loser / winner of the last match on that board, anyone free, or nobody */
  markerRule?: 'loser' | 'winner' | 'free' | 'none';
  /** Night plan: start / finish-by times, arrivals and early leavers */
  schedule?: import('./schedule').ScheduleConfig;
  /** Admin overrides of final group order: groupId -> ordered player ids */
  groupOrderOverride?: Record<string, string[]>;
}

export type TournamentStatus = 'setup' | 'groups' | 'knockout' | 'complete';

export interface Tournament {
  id: string;
  name: string;
  code: string;
  status: TournamentStatus;
  config: TournamentConfig;
  winner_id: string | null;
  created_at: string;
}

export interface Player { id: string; name: string; created_at?: string }

export interface Group { id: string; tournament_id: string; name: string; position: number }

export interface TournamentPlayer {
  tournament_id: string;
  player_id: string;
  seed: number;          // seeding order (1 = top)
  group_id: string | null;
  group_pos: number;     // order within group
}

export type Stage = 'group' | 'ko' | 'plate';
export type MatchStatus = 'pending' | 'live' | 'complete';

export interface Match {
  id: string;
  tournament_id: string;
  stage: Stage;
  round: string;           // 'G' for group, else 'R16' | 'QF' | 'SF' | 'F' | '3P'
  round_index: number;     // 0 = first knockout round; group: fixture round
  slot: number;            // position within round
  group_id: string | null;
  player1_id: string | null;
  player2_id: string | null;
  best_of: number;
  status: MatchStatus;
  bull_up_winner_id: string | null;
  bull_up_skipped: boolean;
  winner_id: string | null;
  p1_legs: number;
  p2_legs: number;
  board: string | null;
  order_no: number;
  started_at: string | null;
  completed_at: string | null;
  /** The single device allowed to score this match */
  marker_id?: string | null;
  marker_name?: string | null;
  marker_seen_at?: string | null;
  /** The player the board caller has asked to mark this match */
  marker_player_id?: string | null;
  /** When the match was called to its board (set by the board caller) */
  called_at?: string | null;
  /** How the result came about: played, awarded without playing (walkover) or void (counts for nothing) */
  result_type?: ResultType | null;
}
export type ResultType = 'played' | 'walkover' | 'void';
/** True for a walkover or void: the result isn't from darts thrown, so it never counts in stats, ratings or head-to-head. */
export const notPlayed = (m: Pick<Match, 'result_type'>) => !!m.result_type && m.result_type !== 'played';

/** Records who started a leg when it was decided by a fresh bull-up (deciding leg). */
export interface LegRow {
  id: string;
  match_id: string;
  tournament_id: string;
  leg_no: number;
  starter_id: string;
}

export interface Visit {
  id: string;
  match_id: string;
  tournament_id: string;
  leg_no: number;
  seq: number;            // order within the leg
  player_id: string;
  /** Individual darts if entered dart-by-dart, otherwise null */
  darts: Dart[] | null;
  /** Visit total when entered as a total (ignored when darts given) */
  total: number;
  /** Darts used when a total-entry visit checks out (1-3), else 3 */
  darts_used: number;
  /** Darts thrown at a finishing double (total-entry mode only) */
  dbl_attempts: number;
  /** Bust declared on total entry (e.g. finished on a single) */
  bust?: boolean;
  created_at?: string;
}

export interface TournamentData {
  tournament: Tournament;
  players: Player[];
  groups: Group[];
  entrants: TournamentPlayer[];
  matches: Match[];
  legs: LegRow[];
  visits: Visit[];
}
