/**
 * The inviter's counted signups, the input of the referral display floor
 * (`displayedTotals` / `showsReferrals` in @boardsesh/contribution-points;
 * science-alignment 4.4). Referral points are paid as the science pays them,
 * whatever this count; below 5 counted signups they are only hidden: the
 * standing leaves community points out of the total, the split and the rung,
 * and the history leaves referral groups out. Nothing is revoked.
 *
 * Counted signups are non-excluded `referrals` rows by `referrer_id`, as the
 * referral dashboard's `getCounts` defines them. That table arrives with the
 * referrals work (#8934); until then nobody has a counted signup, so every
 * inviter is below the floor. The referral ledger step (#8409 PR 8) makes
 * this read `getCounts`.
 */
export async function countedReferralSignups(_userId: string): Promise<number> {
  return 0;
}
