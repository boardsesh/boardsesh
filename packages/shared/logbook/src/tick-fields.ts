import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';

dayjs.extend(utc);

/**
 * Readers of a logbook tick's raw fields, shared by the day-divider and the
 * session-header builders. Internal to the package (not re-exported).
 */

/**
 * `boardsesh_ticks.climbed_at` is a naive `timestamp` column serialized with no
 * `Z` suffix; parsing it as local time would shift day buckets by the device's
 * UTC offset. Parse as UTC, then convert to local — the same recovery
 * `@boardsesh/profile-stats`' `parseTickTime` does. Duplicated here (3 lines)
 * rather than importing it so this package doesn't take profile-stats' whole
 * transitive dependency surface for one date wrapper; if the tick timestamp
 * format ever changes, update both.
 */
export function parseTickTimeLocal(climbedAt: string) {
  if (!climbedAt) {
    throw new TypeError('day bucketing requires a non-empty timestamp string');
  }
  return dayjs.utc(climbedAt).local();
}

/** Epoch ms of a tick or session timestamp, whatever its serialization (naive UTC or ISO with offset). */
export function tickTimeMs(timestamp: string): number {
  return parseTickTimeLocal(timestamp).valueOf();
}

/** The grade fields the effective-grade readers look at; AscentFeedItem satisfies this. */
export type TickGradeFields = {
  difficulty?: number | null;
  consensusDifficulty?: number | null;
  difficultyName?: string | null;
  consensusDifficultyName?: string | null;
};

/** The climber's own grade, falling back to the crowd's. */
export function effectiveDifficulty(item: TickGradeFields): number | null {
  return item.difficulty ?? item.consensusDifficulty ?? null;
}

/** The display name matching `effectiveDifficulty`. */
export function effectiveDifficultyName(item: TickGradeFields): string | null {
  if (item.difficulty != null) {
    return item.difficultyName ?? null;
  }
  if (item.consensusDifficulty != null) {
    return item.consensusDifficultyName ?? null;
  }
  return null;
}
