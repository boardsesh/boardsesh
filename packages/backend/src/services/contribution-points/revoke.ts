/**
 * Admin vetoes (#8409, plan 5.5 hook 6). `revokeContribution` writes a
 * `contribution_overrides` row and drops the keys that replan the vetoed row,
 * in the caller's transaction. The planners drop a vetoed candidate before
 * ranking (`science-alignment.md` 1.4), so the worker revokes the row (reason
 * `corrected`), the next candidate takes the freed cap slot, and a full
 * rebuild keeps it revoked. Which keys a veto dirties is the package's
 * `vetoReplanKeys` (6.2).
 *
 * Callers: the personal-referral exclusion in `/admin/affiliates` (#8409 PR 8),
 * and later a report-a-video moderation path.
 */
import { contributionOverrides } from '@boardsesh/db/schema';
import type { ContributionDirtyExecutor } from '@boardsesh/db/queries';
import { vetoReplanKeys, type ContributionKind } from '@boardsesh/contribution-points';
import { enqueueContributionReplan } from './enqueue';

export type ContributionRevocation = {
  /** The earner whose row is vetoed. */
  userId: string;
  kind: ContributionKind;
  /** The row's `source_id`, in its kind's shape (`ContributionSourceType`). */
  sourceId: string;
  /** Why, for the audit trail. Never shown to the earner. */
  reason: string;
  adminId: string;
};

/**
 * Veto one ledger row identity. Idempotent: a second veto of the same row
 * keeps the first record and returns false.
 */
export async function revokeContribution(
  executor: ContributionDirtyExecutor,
  revocation: ContributionRevocation,
): Promise<boolean> {
  const inserted = await executor
    .insert(contributionOverrides)
    .values(revocation)
    .onConflictDoNothing()
    .returning({ userId: contributionOverrides.userId });
  if (inserted.length > 0) {
    // Only the earner's buckets that held the candidate (`science-alignment.md` 1.4, 6.2).
    const replanKeys = vetoReplanKeys(revocation.userId, revocation.kind, revocation.sourceId);
    await enqueueContributionReplan(executor, replanKeys, 'admin_veto');
  }
  return inserted.length > 0;
}
