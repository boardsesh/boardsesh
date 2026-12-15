/**
 * Values on a raw Kilter `climb_ratings` row that Postgres would refuse or
 * misread, coerced before applyClimbRatings writes them.
 */

/**
 * Kilter's per-user climb rating is a 1-5 star value; it also sends 0 to mean
 * "cleared / no opinion". board_climb_ratings has a CHECK (rating IS NULL OR
 * 1..5), so a raw 0 (or any out-of-range value) aborts the whole ratings batch
 * insert and permanently fails that user's sync. Map anything outside 1-5 to
 * NULL ("unrated") so the row is accepted. Exported for unit testing.
 */
export function sanitizeKilterRating(rating: number | null | undefined): number | null {
  if (rating == null) {
    return null;
  }
  const value = Number(rating);
  if (!Number.isFinite(value) || value < 1 || value > 5) {
    return null;
  }
  return value;
}

// A trailing `Z`, or a `±HH:MM` / `±HHMM` / `±HH` offset that follows a clock
// time (the clock-time prefix is what keeps a date-only `2024-03-05` from
// reading its `-05` as an offset). Anything else is a bare wall clock with no
// zone information.
const TIMESTAMP_UTC_SUFFIX = /Z$/i;
const TIMESTAMP_OFFSET_SUFFIX = /\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?\s*[+-]\d{2}(?::?\d{2})?$/;

function hasZoneInfo(value: string): boolean {
  return TIMESTAMP_UTC_SUFFIX.test(value) || TIMESTAMP_OFFSET_SUFFIX.test(value);
}

// Pin a zone-less value to UTC. A date-only value gets a full midnight time
// component: `2024-03-05Z` is outside the ECMAScript date-time grammar, so
// `Date.parse` would be free to reject it.
function toUtcIsoString(value: string): string {
  const withTimeSeparator = value.replace(/\s+/, 'T');
  return withTimeSeparator.includes('T') ? `${withTimeSeparator}Z` : `${withTimeSeparator}T00:00:00Z`;
}

/**
 * Kilter timestamps observed on the wire are `Z`-suffixed UTC ISO strings.
 * A value that carries a `Z` or a `±HH:MM` offset is normalised to that
 * instant. A bare wall clock with no zone (`"2024-03-05 18:30:00"`) is read as
 * UTC rather than left to `Date.parse`, which would apply the *host process's*
 * timezone and skew the stored date by the container's offset. Reading it as
 * UTC matches `applyLogs`, which writes the upstream string straight into a
 * `mode: 'string'` column where Postgres stores the wall clock verbatim.
 * Returns undefined when the value is missing or unparseable, so the caller's
 * insert falls back to the column default instead of writing an Invalid Date.
 */
export function parseKilterTimestamp(value: string | null | undefined): Date | undefined {
  if (!value) {
    return undefined;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return undefined;
  }
  const normalized = hasZoneInfo(trimmed) ? trimmed : toUtcIsoString(trimmed);
  const parsedMs = Date.parse(normalized);
  if (!Number.isFinite(parsedMs)) {
    return undefined;
  }
  return new Date(parsedMs);
}
