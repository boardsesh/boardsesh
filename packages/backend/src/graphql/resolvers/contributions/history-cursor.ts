import { z } from 'zod';

/**
 * The keyset cursor of `myContributionHistory`. A history group's place in
 * the order is seven values, each sorted ascending, so a page continues with
 * one row comparison `(keys) > (cursor)`:
 *
 * 1. `monthKey`: minus (year * 12 + month) of the UTC month, so newer months first.
 * 2. `monthGroup`: 0 for day groups, 1 for referral (month) groups, which sit at the end of their month.
 * 3. `dayKey`: minus the UTC day number of a day group, 0 for a month group.
 * 4. `kindOrder`: sends, first beta, ratings, referral.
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

const CursorTupleSchema = z.tuple([
  z.number().int().min(-1_000_000).max(0),
  z.number().int().min(0).max(1),
  z.number().int().min(-1_000_000).max(0),
  z.number().int().min(0).max(3),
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

/**
 * The first instant after the cursor's month. Every later group is in that
 * month or an earlier one, so the reader bounds `earned_at` below it and the
 * `(user_id, earned_at)` index skips the newer rows.
 */
export function cursorMonthEnd(cursor: HistoryCursor): Date {
  const monthIndex = -cursor.monthKey;
  const year = Math.floor((monthIndex - 1) / 12);
  const month = monthIndex - year * 12;
  // `month` is 1-based, so as a 0-based Date.UTC month it is the next month.
  return new Date(Date.UTC(year, month, 1));
}
