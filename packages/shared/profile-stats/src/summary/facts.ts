// The inputs of the Profile summary: one slim fact per visible tick, plus the
// scope the climber picked. A producer (the `profileSummary` resolver, the
// share-card image route, a test) selects these facts and hands them to
// `buildProfileSummary`; every builder in this folder is pure — no I/O, no
// clock, no locale — so they can never disagree with each other.
//
// Every type here is a plain object of scalars, nullable scalars and arrays,
// with dates as strings, so it maps 1:1 onto a GraphQL type.

export type ProfileTickStatus = 'flash' | 'send' | 'attempt';

/**
 * `boardsesh_ticks.origin`: where the tick came from. `native` and `comp` (a
 * comp judge logged it for the climber) were made in Boardsesh; every other
 * origin is imported.
 */
export type ProfileTickOrigin = 'native' | 'aurora_pull' | 'kilter_pull' | 'json_import' | 'moonboard_import' | 'comp';

/** Whether a tick came from outside Boardsesh: an upstream pull, an export or a MoonBoard import. */
export function isImportedTickOrigin(origin: ProfileTickOrigin): boolean {
  return origin !== 'native' && origin !== 'comp';
}

/**
 * One tick, as the summary needs it.
 *
 * The producer applies the same row filters `userTicks` does BEFORE building
 * facts: the viewer's privacy and spray visibility rules, and
 * `notAuroraTwinDuplicate` (Aurora's own duplicate ascents show up once,
 * #3535). The builders never see a hidden or duplicate row, so they carry no
 * Aurora bookkeeping columns.
 */
export type ProfileTickFact = {
  /** The tick's own uuid. Breaks ties so no output depends on input order. */
  uuid: string;
  boardType: string;
  /** The climb's layout. Null when the climb row is gone or hidden from the viewer. */
  layoutId: number | null;
  /**
   * The CANONICAL climb uuid (dedup aliases resolved, as the `ticks` resolver's
   * `board_climb_aliases` join does), so a merged climb counts once.
   */
  climbUuid: string;
  climbName: string | null;
  angle: number;
  isMirror: boolean;
  /**
   * The effective grade: COALESCE(the climber's grade, the climb's consensus at
   * this angle) — the `effective_difficulty` `userProfileStats` buckets by.
   * Null when neither is known.
   */
  difficulty: number | null;
  status: ProfileTickStatus;
  /** Tries the tick records. Carried for the logbook grouping; no summary total reads it. */
  attemptCount: number;
  /**
   * `boardsesh_ticks.climbed_at`, a UTC instant: either the naive
   * `YYYY-MM-DD HH:MM:SS` column string (read as UTC, never as device time) or
   * ISO 8601 with an offset.
   */
  climbedAt: string;
  /**
   * The climber reported a calendar day, not an instant: a native tick with
   * `reporting_time_precision = 'day'`, or a date-only import (MoonBoard CSV
   * rows are stored at noon UTC on the reported day). Such a tick buckets by
   * its reported day in every time zone, never shifted by an offset.
   */
  dayPrecision: boolean;
  /**
   * `boardsesh_ticks.reporting_date` (`YYYY-MM-DD`), read only when
   * `dayPrecision` is true. When null the day written in `climbedAt` is used.
   */
  reportingDate: string | null;
  /** `boardsesh_ticks.session_id`: explicit and (since #2663) inferred sessions alike. */
  sessionId: string | null;
  /**
   * A separately carried inferred session, for producers that still have one.
   * The server folded inferred sessions into `session_id` in #2663, so the
   * resolver passes null here.
   */
  inferredSessionId: string | null;
  origin: ProfileTickOrigin;
};

/** What a summary covers: one local month, one local calendar year, or everything. */
export type ProfilePeriod = 'month' | 'year' | 'allTime';

/** Whose profile it is: the climber's own (second person) or someone else's (third person). */
export type ProfilePerspective = 'self' | 'other';

/** The scope the climber asked for. Every field but `period` is optional. */
export type ProfileSummaryScopeInput = {
  period: ProfilePeriod;
  /** `YYYY-MM`, read when `period` is `month`. Missing or malformed means the current local month. */
  month?: string | null;
  /** Read when `period` is `year`. Missing, fractional or outside 1–9999 means the current local year. */
  year?: number | null;
  /** Null or missing means every board. */
  boardType?: string | null;
  /** One layout of `boardType`; null means all of its layouts. Ignored without a `boardType`. */
  layoutId?: number | null;
};

/** A grade with the board it was set on: MoonBoard labels its ids its own way (6A is V2). */
export type ProfileGradeRef = {
  difficulty: number;
  boardType: string;
};

export function isSendStatus(status: ProfileTickStatus): status is 'flash' | 'send' {
  return status === 'flash' || status === 'send';
}

/**
 * The unit of a "send": one distinct climb on one board, whatever the angle and
 * however often it was repeated. Matches `userProfileStats`
 * (`count(distinct climb_uuid)` over flash/send ticks) and
 * `buildPeriodComparison`'s distinct-climb tally.
 */
export function climbKeyOf(fact: Pick<ProfileTickFact, 'boardType' | 'climbUuid'>): string {
  return `${fact.boardType}\u0000${fact.climbUuid}`;
}

/** One climb at one angle: the unit of the top-sends shelf, where each angle is its own board render. */
export function climbAngleKeyOf(fact: Pick<ProfileTickFact, 'boardType' | 'climbUuid' | 'angle'>): string {
  return `${climbKeyOf(fact)}\u0000${fact.angle}`;
}

/**
 * Orders strings by UTF-16 code unit, the same in every runtime. Tie-breaks use
 * it rather than `localeCompare`, whose collation varies by locale and engine
 * (upper- and lower-case uuids from Aurora and Boardsesh sort differently) and
 * ignores the NUL separators in the keys above, so two different keys can tie.
 */
export function compareCodePoints(left: string, right: string): number {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}
