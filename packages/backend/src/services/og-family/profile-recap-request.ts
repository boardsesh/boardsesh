import { ProfileSummaryInputSchema } from '../../validation/schemas';
import type { ProfileRecapCardRequest } from './load-profile-recap';
import { verifyProfileRecapLink, type ProfileRecapSpan } from './profile-recap-link';
import { canonicalTimeZone, isRecapMonthOpen } from './profile-recap-model';
import { isRecapYearOpen } from './profile-year-recap-model';

/** A year in one spelling only, so a signed link is one string. */
const YEAR_PARAM = /^\d{4}$/;

/** `month=YYYY-MM` or `year=YYYY`, exactly one of them, else null. */
function spanOf(month: string | null, year: string | null): ProfileRecapSpan | null {
  if (month !== null && year === null) {
    return { month };
  }
  if (year !== null && month === null && YEAR_PARAM.test(year)) {
    return { year: Number(year) };
  }
  return null;
}

/**
 * The recap card a query asks for, or null for the 404. `userId` has passed
 * the family's id check. Everything else is checked before any database work:
 * exactly one of `month` and `year`, the values as `profileSummary` checks
 * them, the owner's signature over the exact values when the link carries one,
 * and the span against the zone's calendar. The zone is then canonicalised, so
 * spellings of one zone share one cache entry and a caller cannot mint fresh
 * work from them.
 */
export function parseProfileRecapRequest(
  userId: string,
  searchParams: URLSearchParams,
  now: number,
): ProfileRecapCardRequest | null {
  const span = spanOf(searchParams.get('month'), searchParams.get('year'));
  const rawTimeZone = searchParams.get('timeZone');
  const rawBoardType = searchParams.get('boardType');
  const exp = searchParams.get('exp');
  const sig = searchParams.get('sig');
  if (!span) {
    return null;
  }
  const parsed = ProfileSummaryInputSchema.safeParse({
    ...(span.year === undefined ? { period: 'month', month: span.month } : { period: 'year', year: span.year }),
    timeZone: rawTimeZone,
    boardType: rawBoardType,
  });
  if (!parsed.success) {
    return null;
  }

  // Half a signature is no signature. Either way the answer is the one 404, so
  // a caller learns nothing about the profile from a broken link.
  const signed = exp !== null || sig !== null;
  if (
    signed &&
    (exp === null ||
      sig === null ||
      rawTimeZone === null ||
      !verifyProfileRecapLink({ userId, ...span, timeZone: rawTimeZone, boardType: rawBoardType }, exp, sig, now))
  ) {
    return null;
  }

  const timeZone = canonicalTimeZone(parsed.data.timeZone);
  const open =
    span.year === undefined ? isRecapMonthOpen(span.month, timeZone, now) : isRecapYearOpen(span.year, timeZone, now);
  if (!open) {
    return null;
  }
  return { userId, ...span, timeZone, boardType: parsed.data.boardType ?? null, signedByOwner: signed };
}
