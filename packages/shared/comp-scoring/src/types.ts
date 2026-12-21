/**
 * Domain types for gym competitions (epic #8916). Field names follow the
 * `comp_*` tables in camelCase. The fold and helpers accept the narrower
 * `Fold*` picks, so a database row or a GraphQL object with extra fields
 * (dates, names, revisions) can be passed as it is.
 */

export const COMP_STATUSES = ['draft', 'scheduled', 'live', 'finished', 'cancelled'] as const;
export type CompStatus = (typeof COMP_STATUSES)[number];

/** `finished` may return to `live`; `published` makes results public. */
export const CATEGORY_STATUSES = ['draft', 'ready', 'live', 'paused', 'finished', 'published'] as const;
export type CategoryStatus = (typeof CATEGORY_STATUSES)[number];

/** Kept as a field so later formats (league, scramble) need no migration. */
export const CATEGORY_FORMATS = ['ladder_knockout'] as const;
export type CategoryFormat = (typeof CATEGORY_FORMATS)[number];

export const RUNG_STATES = ['pending', 'live', 'done', 'skipped'] as const;
export type RungState = (typeof RUNG_STATES)[number];

export const ENTRANT_REGISTRATION_STATUSES = ['registered', 'checked_in', 'no_show', 'withdrawn'] as const;
export type EntrantRegistrationStatus = (typeof ENTRANT_REGISTRATION_STATUSES)[number];

export const STAFF_ROLES = ['host', 'judge'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export const SCORE_EVENT_KINDS = ['top', 'fall', 'withdraw', 'void', 'rung_swapped', 'rung_skipped'] as const;
export type ScoreEventKind = (typeof SCORE_EVENT_KINDS)[number];

export const MIN_LIVES = 1;
export const MAX_LIVES = 5;
export const DEFAULT_LIVES = 3;
export const SCREEN_NAME_MAX_LENGTH = 16;

export interface Comp {
  id: string;
  gymId: string;
  boardId: string;
  name: string;
  status: CompStatus;
  revision: number;
}

export interface CompCategory {
  id: string;
  compId: string;
  name: string;
  /** Board angle in degrees; every rung is climbed at this angle. */
  angle: number;
  /** Lives each entrant starts with, MIN_LIVES to MAX_LIVES. */
  lives: number;
  format: CategoryFormat;
  status: CategoryStatus;
  revision: number;
}

/** A podium inside a category. Its entrants climb from `startRungPosition` up. */
export interface CompDivision {
  id: string;
  categoryId: string;
  name: string;
  startRungPosition: number;
}

/**
 * One step of the ladder. A rung with `spareOfRungId` set is a spare: it is not
 * a step of its own and only takes over its rung's position after `rung_swapped`.
 */
export interface CompRung {
  id: string;
  categoryId: string;
  position: number;
  climbUuid: string;
  mirrored: boolean;
  gradeLabel: string;
  spareOfRungId: string | null;
  state: RungState;
}

export interface CompEntrant {
  id: string;
  categoryId: string;
  divisionId: string;
  /** What every screen shows, at most SCREEN_NAME_MAX_LENGTH characters. */
  screenName: string;
  userId: string | null;
  nameConsent: boolean;
  runningOrder: number;
  status: EntrantRegistrationStatus;
}

export interface CompStaff {
  compId: string;
  userId: string;
  role: StaffRole;
}

/** Append-only. Nothing is ever deleted or updated; `void` cancels an earlier event. */
export interface CompScoreEvent {
  /** Generated on the judge's device: the idempotency key. */
  id: string;
  categoryId: string;
  /** Server-stamped, strictly increasing per category. */
  seq: number;
  kind: ScoreEventKind;
  /** Null for `rung_swapped`, `rung_skipped` and `void`. */
  entrantId: string | null;
  /** Null only for `void`. */
  rungId: string | null;
  /** Set only for `void`. */
  targetEventId: string | null;
  recordedBy: string;
  /** ISO 8601. */
  recordedAt: string;
}

export type FoldCategory = Pick<CompCategory, 'id' | 'lives' | 'status'>;
export type FoldDivision = Pick<CompDivision, 'id' | 'categoryId' | 'startRungPosition'>;
export type FoldRung = Pick<CompRung, 'id' | 'categoryId' | 'position' | 'spareOfRungId' | 'state'>;
export type FoldEntrant = Pick<CompEntrant, 'id' | 'categoryId' | 'divisionId' | 'runningOrder' | 'status'>;
/**
 * `kind` is widened to string: an older client can meet a kind a newer server
 * wrote, and the fold reports it as `unknown_kind` instead of crashing.
 */
export type FoldScoreEvent = Pick<
  CompScoreEvent,
  'id' | 'categoryId' | 'seq' | 'entrantId' | 'rungId' | 'targetEventId'
> & {
  kind: string;
};
