/**
 * What `foldCategory` returns. Plain arrays and objects only, so a snapshot can
 * go through GraphQL, Redis or JSON unchanged.
 */

/**
 * - `waiting`: their division's start rung has not been reached yet.
 * - `in`: on the live rung, not yet topped, lives left.
 * - `through`: topped the live rung (or, between rungs, the last one climbed).
 * - `out`: finished climbing; see `outReason` and `outRungId`.
 * - `no_show`: marked as a no-show on the roster; unranked.
 */
export type EntrantStatus = 'waiting' | 'in' | 'through' | 'out' | 'no_show';

/**
 * - `lives`: lost their last life.
 * - `withdrawn`: a `withdraw` event, or the roster status `withdrawn`.
 * - `rung_closed`: the host moved past (or ended on) a rung they had not topped.
 */
export type OutReason = 'lives' | 'withdrawn' | 'rung_closed';

/** Where a ladder position stands. Skipped positions are never climbed. */
export type LadderPhase = 'pending' | 'live' | 'closed' | 'skipped';

export interface LadderPositionState {
  position: number;
  /** The rung climbed at this position: the original, or its spare after a swap. */
  rungId: string;
  primaryRungId: string;
  /** Rungs swapped out at this position, oldest first. Their goes do not count. */
  replacedRungIds: string[];
  phase: LadderPhase;
}

export interface EntrantRungRecord {
  /** The rung climbed at this position (after any swap). */
  rungId: string;
  position: number;
  goes: number;
  topped: boolean;
  /** 1 for a first-go top. Null when not topped. */
  toppedOnGo: number | null;
}

export interface EntrantState {
  entrantId: string;
  divisionId: string;
  runningOrder: number;
  status: EntrantStatus;
  livesLeft: number;
  /** Set when `status` is `out`; null if they withdrew before reaching any rung. */
  outRungId: string | null;
  outReason: OutReason | null;
  highestToppedRungId: string | null;
  highestToppedPosition: number | null;
  /** Goes spent on the rungs they topped: the first tie-break. */
  goesOnToppedRungs: number;
  /** Goes so far on the live rung (0 when there is none). */
  goesOnLiveRung: number;
  /** Every rung they went on, lowest position first. */
  rungs: EntrantRungRecord[];
}

export interface StandingRow {
  entrantId: string;
  /** Competition ranking (1, 2, =3, =3, 5). Null for no-shows. */
  place: number | null;
  /** True when another entrant has the same place ("=5th"). */
  sharedPlace: boolean;
  status: EntrantStatus;
  highestToppedRungId: string | null;
  highestToppedPosition: number | null;
  goesOnToppedRungs: number;
}

export interface DivisionStandings {
  divisionId: string;
  /** Best first; equal places by running order; no-shows last. */
  rows: StandingRow[];
}

export interface LiveRungState {
  rungId: string;
  position: number;
  /** Entrants still climbing this rung. */
  inCount: number;
  /** Entrants who have topped this rung. */
  throughCount: number;
  /** Nobody is left climbing it: everyone on it topped or went out. */
  complete: boolean;
  /** A later position that is not skipped exists. */
  hasNextRung: boolean;
}

/**
 * - `next_rung`: nobody is climbing, and someone is through or still waiting
 *   for a later start rung.
 * - `end_category`: nobody is climbing and nobody can climb further.
 * Only offered while the category is `live`.
 */
export type HostPrompt = 'next_rung' | 'end_category';

export type RejectionReason =
  | 'duplicate_id'
  | 'wrong_category'
  | 'unknown_kind'
  | 'missing_entrant'
  | 'unknown_entrant'
  | 'missing_rung'
  | 'unknown_rung'
  | 'missing_target'
  | 'unknown_target'
  | 'target_not_earlier'
  | 'rung_not_active'
  | 'rung_not_reached'
  | 'already_skipped'
  | 'no_spare'
  | 'entrant_no_show'
  | 'entrant_out'
  | 'below_start_rung'
  | 'not_through'
  | 'already_topped';

/** An event the fold ignored. The rest of the state is still folded. */
export interface RejectedEvent {
  eventId: string;
  seq: number;
  reason: RejectionReason;
}

export interface CategoryState {
  categoryId: string;
  lives: number;
  /** Ladder positions in climbing order, spares folded into their position. */
  ladder: LadderPositionState[];
  liveRung: LiveRungState | null;
  /** Entrant on the mat. Null when no rung is live or nobody is climbing. */
  upNow: string | null;
  /** The next two in rotation after `upNow`, assuming nobody tops or drops out. */
  upNext: string[];
  /** Every entrant of a known division, by running order. */
  entrants: EntrantState[];
  /** One entry per division, in the order the divisions were given. */
  standings: DivisionStandings[];
  hostPrompt: HostPrompt | null;
  /** Highest `seq` among this category's events, or null when there are none. */
  lastSeq: number | null;
  /** Events cancelled by a `void` that still stands. */
  voidedEventIds: string[];
  /**
   * The newest counted event an Undo button would void: a top, fall or withdraw
   * that still counts, or a swap or skip that still stands. Voids are not offered.
   */
  lastUndoableEventId: string | null;
  rejected: RejectedEvent[];
  /** Entrants of another category or of an unknown division: left out of the fold. */
  ignoredEntrantIds: string[];
}
