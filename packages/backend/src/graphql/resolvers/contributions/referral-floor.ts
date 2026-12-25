import { and, inArray } from 'drizzle-orm';
import { referrals } from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import { countedReferral, counters, getCounts } from '../../../services/referrals/dashboard';

/**
 * The inviter's counted signups, the input of the referral display floor
 * (`displayedTotals` / `showsReferrals` in @boardsesh/contribution-points;
 * `referral-integration.md` 9). Referral points are paid whatever this count;
 * below 5 counted signups they are only hidden: the standing leaves community
 * points out of the total, the split, the month and so the rung, and the
 * history leaves the lifetime invite groups out. Nothing is revoked, so the
 * points show again once the count is back at 5.
 *
 * Counted signups are non-excluded `referrals` rows by `referrer_id`: the
 * referral dashboard's own `signup` count (`getCounts`), so this floor and the
 * dashboard's (`visibleCounts`) always agree. Any public read of a climber's
 * rung must go through this too (`countedReferralSignupsByUser` for many).
 */
export async function countedReferralSignups(userId: string): Promise<number> {
  const counts = await getCounts(db, userId);
  return counts.signup;
}

/**
 * `countedReferralSignups` for many inviters in one query, for the public
 * standings a list of profiles reads. The same rows `getCounts` counts
 * (non-excluded, by `referrer_id`, on `referrals_by_owner`) with its own
 * condition and `signup` counter, so the two cannot count differently; an inviter with none
 * is left out of the map and reads as 0.
 */
export async function countedReferralSignupsByUser(userIds: readonly string[]): Promise<ReadonlyMap<string, number>> {
  if (userIds.length === 0) {
    return new Map();
  }
  const rows = await db
    .select({ referrerId: referrals.referrerId, signups: counters.signup })
    .from(referrals)
    .where(and(countedReferral, inArray(referrals.referrerId, [...userIds])))
    .groupBy(referrals.referrerId);
  return new Map(rows.map((row) => [row.referrerId, row.signups]));
}
