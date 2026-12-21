import { db } from '../../../db/client';
import { getCounts } from '../../../services/referrals/dashboard';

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
 * rung must go through this too.
 */
export async function countedReferralSignups(userId: string): Promise<number> {
  const counts = await getCounts(db, userId);
  return counts.signup;
}
