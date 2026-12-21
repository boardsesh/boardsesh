/** Server-time helpers. Every bucket is a UTC day or UTC month of a server timestamp. */

export const MINUTE_MS = 60_000;
export const DAY_MS = 86_400_000;

/** `YYYY-MM-DD` of the UTC day. */
export function utcDay(at: Date): string {
  return at.toISOString().slice(0, 10);
}

/** `YYYY-MM` of the UTC month. */
export function utcMonth(at: Date): string {
  return at.toISOString().slice(0, 7);
}

export function laterOf(first: Date, second: Date): Date {
  return first.getTime() >= second.getTime() ? first : second;
}

/** Order by time, then by a stable key, so equal times never depend on input order. */
export function compareTimeThenKey(leftTime: Date, leftKey: string, rightTime: Date, rightKey: string): number {
  const timeDelta = leftTime.getTime() - rightTime.getTime();
  if (timeDelta !== 0) {
    return timeDelta;
  }
  return compareKeys(leftKey, rightKey);
}

/** Code-unit string order: identical in every locale and runtime. */
export function compareKeys(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  return left > right ? 1 : 0;
}

/** Ticks in server order: `created_at`, then `tick_uuid`. */
export function compareTicks(
  left: { createdAt: Date; tickUuid: string },
  right: { createdAt: Date; tickUuid: string },
): number {
  return compareTimeThenKey(left.createdAt, left.tickUuid, right.createdAt, right.tickUuid);
}
