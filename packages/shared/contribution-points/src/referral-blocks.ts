/**
 * Lasting invite-points blocks (#8409 PR 8, `referral-integration.md` 10).
 * A per-invite veto names one referred id, so it can't cover an invite that
 * does not exist yet. A block is a `contribution_overrides` row of kind
 * `community_referral_activation` whose `source_id` names a whole signup
 * month of one inviter, or every invite of that inviter. The referral planner
 * treats it as a veto of every matching invite, now and later
 * (`countsInReferralRanking`). No account id starts with `cohort:` or
 * `inviter:`, and the closed-account rewrite only touches account ids, so a
 * block never collides with an invite veto.
 */

const COHORT_BLOCK_PREFIX = 'cohort:';
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** The `source_id` of a block on every invite of one inviter, now and later. */
export const REFERRAL_INVITER_BLOCK_SOURCE_ID = 'inviter:*';

/** The `source_id` of a block on one inviter's invites of one UTC signup month (`YYYY-MM`), now and later. */
export function referralCohortBlockSourceId(month: string): string {
  return `${COHORT_BLOCK_PREFIX}${month}`;
}

export type ReferralBlock = { type: 'cohort'; month: string } | { type: 'inviter' };

/** The block a referral-family `source_id` names, or null for an invite (a referred id). */
export function parseReferralBlock(sourceId: string): ReferralBlock | null {
  if (sourceId === REFERRAL_INVITER_BLOCK_SOURCE_ID) {
    return { type: 'inviter' };
  }
  if (sourceId.startsWith(COHORT_BLOCK_PREFIX)) {
    const month = sourceId.slice(COHORT_BLOCK_PREFIX.length);
    return MONTH.test(month) ? { type: 'cohort', month } : null;
  }
  return null;
}
