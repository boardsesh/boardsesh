import { sql, type SQLWrapper } from 'drizzle-orm';

// What the queues of reports have in common: about climbers and about comments.

const PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;

/** So many reports on one item, at most. */
export const MAX_REPORTS_SHOWN = 50;

export const reportPageSize = (limit: number | null | undefined) =>
  Math.min(Math.max(limit ?? PAGE_SIZE, 1), MAX_PAGE_SIZE);

/**
 * The place of a report among those on the same item: the ones that wait, oldest first,
 * and then the newest answered. Whatever is over the limit is then newer than what an
 * admin saw.
 */
export const placeOnItem = (item: SQLWrapper, { id, resolvedAt }: { id: SQLWrapper; resolvedAt: SQLWrapper }) =>
  sql<number>`row_number() OVER (PARTITION BY ${item}
    ORDER BY CASE WHEN ${resolvedAt} IS NULL THEN ${id} END, ${id} DESC)`;

/**
 * What an admin's answer goes up to: the last report they see that waits. When another
 * admin answers between two queries nothing in here waits, and nothing up to the
 * oldest does either.
 */
export const answersUpTo = (shown: { id: number; resolvedAt: Date | null }[], oldest: number | null) =>
  String(shown.filter(({ resolvedAt }) => !resolvedAt).at(-1)?.id ?? oldest);
