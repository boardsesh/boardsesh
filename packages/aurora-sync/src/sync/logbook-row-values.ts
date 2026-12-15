import type { LogbookSyncSkipReason } from '@boardsesh/db/schema';

/**
 * Coercion and validation for the values on an Aurora ascent or bid row, before
 * apply-user-logbook writes it. A value Postgres would refuse is scrubbed, or the
 * row is rejected with a reason the skip quarantine records.
 */

export function toBool(value: unknown): boolean {
  return value === true || value === 1 || value === '1' || value === 'true';
}

function toNumberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

// --- Pre-write validation (#3871) -------------------------------------------
//
// Everything below exists to stop a value that survives JS coercion from being
// refused by Postgres inside a BATCHED statement. The row-by-row fallback in
// applyLogbookChunk is the backstop for what this doesn't anticipate, but it is
// NOT a substitute: `angle` also flows into recomputeClimbStatsBulk's own
// `jsonb_to_recordset(...) AS k(..., angle integer)` + INSERT INTO
// board_climb_stats, which runs AFTER the chunk loop and outside any write
// fallback. Validation is the only thing standing between a NaN angle and that
// second abort site. Deleting it does not just "lose a nicer error message".

const INT4_MIN = -2147483648;
const INT4_MAX = 2147483647;

function isInt4(value: number): boolean {
  return Number.isInteger(value) && value >= INT4_MIN && value <= INT4_MAX;
}

/** int4 or null. NaN, Infinity, 21.5 and out-of-range all become null. */
export function int4OrNull(value: unknown): number | null {
  const parsed = toNumberOrNull(value);
  return parsed !== null && isInt4(parsed) ? parsed : null;
}

/**
 * Code points Postgres cannot store in `text`: a NUL byte, and an unpaired
 * UTF-16 surrogate. Both abort the WHOLE batched statement — `::jsonb` rejects
 * the escapes JSON.stringify emits for them ("unsupported Unicode escape
 * sequence" / "invalid input syntax for type json"), and the text bind path
 * rejects the raw bytes — which is exactly the deterministic chunk-killer this
 * guard exists to stop.
 *
 * Matching the NUL control character is the entire purpose of the pattern, not
 * an accident, hence the disable below.
 */
// oxlint-disable-next-line no-control-regex
const UNSTORABLE_TEXT = /\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

export function stripUnstorableText(value: string): string {
  // String.replace resets a global regex's lastIndex itself, so this stays
  // stateless despite the /g flag.
  return value.replace(UNSTORABLE_TEXT, '');
}

/** A row Postgres could never accept, carrying the reason code for triage. */
export class LogbookRowRejected extends Error {
  readonly reason: LogbookSyncSkipReason;

  constructor(reason: LogbookSyncSkipReason, message: string) {
    super(message);
    this.name = 'LogbookRowRejected';
    this.reason = reason;
  }
}

/**
 * An identity column (`aurora_id`, `climb_uuid`) must be present and storable.
 * Unlike a comment these can't be scrubbed: they're what the row is keyed,
 * deduped and re-synced by, so a corrupted one makes the row unusable.
 */
export function requireStorableId(value: unknown, field: string): string {
  const text = value === null || value === undefined ? '' : String(value);
  if (text === '' || text === 'undefined' || text === 'null' || stripUnstorableText(text) !== text) {
    throw new LogbookRowRejected(
      'invalid_identity',
      `${field} is missing or not storable (got ${JSON.stringify(value)})`,
    );
  }
  return text;
}

/**
 * `angle` is `integer NOT NULL` and there is no honest default — a tick at a
 * guessed angle is wrong data — so an unusable angle is the one thing that
 * costs the whole row. That drop is only acceptable because the row is
 * quarantined in logbook_sync_skips with its payload intact and can be
 * replayed; see the table's doc comment.
 */
export function requireAngle(value: unknown): number {
  const angle = int4OrNull(value);
  if (angle === null) {
    throw new LogbookRowRejected('invalid_angle', `angle is not a storable integer (got ${JSON.stringify(value)})`);
  }
  return angle;
}

/**
 * `quality` carries a DB CHECK (boardsesh_ticks_quality_range: NULL or 1-5).
 * convertQuality honours that today, but a future change to the star scale
 * would re-poison the column silently — and losing a rating is much cheaper
 * than losing the send, so out-of-range becomes NULL rather than a drop.
 */
export function qualityWithinCheck(value: number | null): number | null {
  if (value === null) {
    return null;
  }
  return isInt4(value) && value >= 1 && value <= 5 ? value : null;
}
