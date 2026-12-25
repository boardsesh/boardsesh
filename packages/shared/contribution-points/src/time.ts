/**
 * Time and order helpers. Two orders (`science-alignment.md` 1.1):
 * - pick order, `(climbed_at, ticks.id)`, chooses WHICH tick counts (the
 *   science's order);
 * - server order, `(created_at, ticks.id)`, decides WHEN it counts:
 *   `earned_at`, the cap bucket and the rank inside a cap.
 * Weeks are ISO weeks of the UTC instant; months are UTC months.
 */

export const DAY_MS = 86_400_000;

/** `YYYY-MM-DD` of the UTC day. */
export function utcDay(at: Date): string {
  return at.toISOString().slice(0, 10);
}

/** `YYYY-MM` of the UTC month. */
export function utcMonth(at: Date): string {
  return at.toISOString().slice(0, 7);
}

/** 00:00 UTC on the 1st of the month of `YYYY-MM`. */
export function utcMonthStart(month: string): Date {
  return new Date(`${month}-01T00:00:00Z`);
}

/** Monday 00:00 UTC of the ISO week holding `at`. */
export function isoWeekMonday(at: Date): Date {
  const dayStart = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate());
  const daysSinceMonday = (at.getUTCDay() + 6) % 7;
  return new Date(dayStart - daysSinceMonday * DAY_MS);
}

/** `YYYY-Www`: the ISO week (Monday start, week 1 holds the year's first Thursday) of the UTC instant. */
export function isoWeek(at: Date): string {
  const monday = isoWeekMonday(at);
  const thursday = new Date(monday.getTime() + 3 * DAY_MS);
  const weekYear = thursday.getUTCFullYear();
  const firstThursdayOrdinal = (thursday.getTime() - Date.UTC(weekYear, 0, 1)) / DAY_MS;
  const weekNumber = Math.floor(firstThursdayOrdinal / 7) + 1;
  return `${weekYear}-W${String(weekNumber).padStart(2, '0')}`;
}

const ISO_WEEK = /^(\d{4})-W(\d{2})$/;

/** Monday 00:00 UTC of a `YYYY-Www` label. Throws on a malformed label. */
export function isoWeekStart(week: string): Date {
  const match = ISO_WEEK.exec(week);
  if (!match) {
    throw new Error(`contribution-points: not an ISO week: ${week}`);
  }
  const [, weekYear, weekNumber] = match;
  // 4 January is always in ISO week 1.
  const weekOneMonday = isoWeekMonday(new Date(Date.UTC(Number(weekYear), 0, 4)));
  return new Date(weekOneMonday.getTime() + (Number(weekNumber) - 1) * 7 * DAY_MS);
}

export function isIsoWeek(candidate: string): boolean {
  return ISO_WEEK.test(candidate);
}

/** Code-unit string order: identical in every locale and runtime. */
export function compareKeys(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  return left > right ? 1 : 0;
}

/** Order by time, then by a stable key, so equal times never depend on input order. */
export function compareTimeThenKey(leftTime: Date, leftKey: string, rightTime: Date, rightKey: string): number {
  const timeDelta = leftTime.getTime() - rightTime.getTime();
  return timeDelta !== 0 ? timeDelta : compareKeys(leftKey, rightKey);
}

/** The science's pick order: `climbed_at`, then `ticks.id` (`empirical_user_weeks.sql:72`). */
export function comparePickOrder(
  left: { climbedAt: Date; tickId: number },
  right: { climbedAt: Date; tickId: number },
): number {
  return left.climbedAt.getTime() - right.climbedAt.getTime() || left.tickId - right.tickId;
}

/** Server order: `created_at`, then `ticks.id`. */
export function compareServerOrder(
  left: { createdAt: Date; tickId: number },
  right: { createdAt: Date; tickId: number },
): number {
  return left.createdAt.getTime() - right.createdAt.getTime() || left.tickId - right.tickId;
}

/** The fields of a beta row its total order reads. */
export type BetaOrderKey = {
  /** Parsed `created_at` in microseconds; null when null, empty or unparseable. */
  epochMicros: number | null;
  boardType: string;
  canonicalClimbUuid: string;
  climbUuid: string;
  link: string;
};

/**
 * Beta order (`science-alignment.md` 2.2.3): parsed `created_at`, then
 * `board_type`, canonical climb, raw `climb_uuid`, `link`. A total order,
 * since `(board_type, climb_uuid, link)` is the table's primary key. A row
 * with no usable time sorts first: it blocks every other row and earns nothing.
 */
export function compareBetaOrder(left: BetaOrderKey, right: BetaOrderKey): number {
  const leftMicros = left.epochMicros ?? Number.NEGATIVE_INFINITY;
  const rightMicros = right.epochMicros ?? Number.NEGATIVE_INFINITY;
  if (leftMicros !== rightMicros) {
    return leftMicros < rightMicros ? -1 : 1;
  }
  return (
    compareKeys(left.boardType, right.boardType) ||
    compareKeys(left.canonicalClimbUuid, right.canonicalClimbUuid) ||
    compareKeys(left.climbUuid, right.climbUuid) ||
    compareKeys(left.link, right.link)
  );
}
