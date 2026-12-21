import { REFERRAL_SIGNUP_FLOOR } from '@boardsesh/contribution-points';

/**
 * Referral points vest only once the inviter has 5 counted signups (owner
 * decision 5, `referral-contract.md` section 3), the floor Codex's referral
 * dashboard uses before it shows any activation or retention count. Below it,
 * the standing reads `communityPoints: 0` and the history leaves referral
 * groups out entirely, even if a ledger row is still waiting for the worker to
 * revoke it.
 *
 * Counted signups are non-excluded `referrals` rows by `referrer_id`. That
 * table arrives with the referrals work (#8934); until then nobody has a
 * counted signup, so nobody is over the floor. The referral ledger step (#8409
 * PR 8) makes this read Codex's `getCounts(reader, userId).signups`.
 */
export async function meetsReferralSignupFloor(_userId: string): Promise<boolean> {
  const countedSignups = 0;
  return countedSignups >= REFERRAL_SIGNUP_FLOOR;
}
