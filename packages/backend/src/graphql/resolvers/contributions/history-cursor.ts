import { z } from 'zod';
import { HISTORY_KIND_GROUP_ORDER } from '@boardsesh/contribution-points';
import type { ContributionKindGroup } from '@boardsesh/shared-schema/generated';

/**
 * The keyset cursor of `myContributionHistory`. A history group's place in
 * the order is seven values, each sorted ascending, so a page continues with
 * one row comparison `(keys) > (cursor)`:
 *
 * 1. `monthKey`: minus (year * 12 + month) of the period's UTC month, so newer months first;
 *    `LIFETIME_MONTH_KEY` for the lifetime (referral) groups, which come before every month.
 * 2. `monthGroup`: 0 for day and week groups, 1 for lifetime groups.
 * 3. `dayKey`: minus the UTC day number of the period's first day, 0 for a lifetime group.
 * 4. `kindOrder`: the kind group's place in `KIND_GROUP_ORDER` (the history model's order).
 * 5. `climbKey`: `board:climb`, `unreadable`, or `*` for groups over many climbs (byte order).
 * 6. `revokedKey`: live (0) before taken back (1).
 * 7. `reasonKey`: the shown reason, empty for live groups (byte order).
 *
 * Together they are the group's identity, so no two groups share a cursor.
 * The cursor is opaque to clients: base64url of the JSON array.
 */
export type HistoryCursor = {
  monthKey: number;
  monthGroup: number;
  dayKey: number;
  kindOrder: number;
  climbKey: string;
  revokedKey: number;
  reasonKey: string;
};

/**
 * The history model's order of kind groups inside one period, shared with
 * `buildHistoryGroups`; `satisfies` checks every model group is a GraphQL one.
 */
export const KIND_GROUP_ORDER = HISTORY_KIND_GROUP_ORDER satisfies readonly ContributionKindGroup[];

/**
 * The `monthKey` of the lifetime (referral) groups: below every real month's
 * `-(year * 12 + month)`, so they sort first and need no month of their own.
 */
export const LIFETIME_MONTH_KEY = -1_000_000;

const CursorTupleSchema = z.tuple([
  z.number().int().min(LIFETIME_MONTH_KEY).max(0),
  z.number().int().min(0).max(1),
  z.number().int().min(-1_000_000).max(0),
  z
    .number()
    .int()
    .min(0)
    .max(KIND_GROUP_ORDER.length - 1),
  z.string().max(300),
  z.number().int().min(0).max(1),
  z.string().max(40),
]);

export function encodeHistoryCursor(cursor: HistoryCursor): string {
  const tuple = [
    cursor.monthKey,
    cursor.monthGroup,
    cursor.dayKey,
    cursor.kindOrder,
    cursor.climbKey,
    cursor.revokedKey,
    cursor.reasonKey,
  ];
  return Buffer.from(JSON.stringify(tuple), 'utf8').toString('base64url');
}

/** Null for anything that is not a cursor this reader wrote. */
export function decodeHistoryCursor(encoded: string): HistoryCursor | null {
  if (encoded.length > 600) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  const result = CursorTupleSchema.safeParse(parsed);
  if (!result.success) {
    return null;
  }
  const [monthKey, monthGroup, dayKey, kindOrder, climbKey, revokedKey, reasonKey] = result.data;
  return { monthKey, monthGroup, dayKey, kindOrder, climbKey, revokedKey, reasonKey };
}

/** One UTC month: `start` inclusive, `end` (the next month's start) exclusive. */
export type MonthWindow = { start: Date; end: Date };

/** The UTC month an instant falls in. */
export function monthWindowOf(instant: Date): MonthWindow {
  const year = instant.getUTCFullYear();
  const month = instant.getUTCMonth();
  return { start: new Date(Date.UTC(year, month, 1)), end: new Date(Date.UTC(year, month + 1, 1)) };
}

/**
 * The UTC month of the cursor's group. Groups are ordered month first, so the
 * next page starts in this month and the reader never looks at a newer row.
 * Never called with a lifetime group's cursor, which has no month.
 */
export function cursorMonthWindow(cursor: HistoryCursor): MonthWindow {
  const monthIndex = -cursor.monthKey;
  const year = Math.floor((monthIndex - 1) / 12);
  const month = monthIndex - year * 12;
  // `month` is 1-based; Date.UTC takes a 0-based month.
  return monthWindowOf(new Date(Date.UTC(year, month - 1, 1)));
}
