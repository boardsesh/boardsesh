/**
 * Admin vetoes (#8409, plan 5.5 hook 6). `revokeContribution` writes a
 * `contribution_overrides` row and drops the keys that replan the vetoed row,
 * in the caller's transaction. The planners drop a vetoed candidate before
 * ranking (`science-alignment.md` 1.4), so the worker revokes the row (reason
 * `corrected`), the next candidate takes the freed cap slot, and a full
 * rebuild keeps it revoked. Which keys a veto dirties is the package's
 * `vetoReplanKeys` (6.2).
 *
 * `restoreContribution` is the inverse: it deletes the override in force and
 * drops the same keys, so the worker restores the row (or writes it, if the
 * veto came before the row did).
 *
 * Every change to `contribution_overrides` adds one row to the append-only
 * `contribution_override_events` audit, in the same transaction, so the
 * history survives a restore (`referral-integration.md` 5.2, 10).
 *
 * Callers: the admin invite veto in `/admin/affiliates` (`referral-veto.ts`),
 * and later a report-a-video moderation path.
 */
import { and, eq } from 'drizzle-orm';
import { contributionOverrideEvents, contributionOverrides } from '@boardsesh/db/schema';
import type { ContributionDirtyExecutor } from '@boardsesh/db/queries';
import { vetoReplanKeys, type ContributionKind } from '@boardsesh/contribution-points';
import type { FeedTransaction } from '../logbook-feed';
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

/** A restore deletes the override, so it needs `delete` as well as the insert a veto needs. */
export type ContributionRestoreExecutor = ContributionDirtyExecutor & Pick<FeedTransaction, 'delete'>;

/**
 * Veto one ledger row identity. Idempotent: a second veto of the same row
 * keeps the first record, writes no audit row and returns false.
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
  if (inserted.length === 0) {
    return false;
  }
  await executor.insert(contributionOverrideEvents).values({ ...auditOf(revocation), action: 'vetoed' });
  // Only the earner's buckets that held the candidate (`science-alignment.md` 1.4, 6.2).
  const replanKeys = vetoReplanKeys(revocation.userId, revocation.kind, revocation.sourceId);
  await enqueueContributionReplan(executor, replanKeys, 'admin_veto');
  return true;
}

/**
 * Lift the veto on one ledger row identity. `reason` and `adminId` describe the
 * restore, for the audit trail. Idempotent: with no veto in force it writes
 * nothing and returns false.
 */
export async function restoreContribution(
  executor: ContributionRestoreExecutor,
  revocation: ContributionRevocation,
): Promise<boolean> {
  const deleted = await executor
    .delete(contributionOverrides)
    .where(
      and(
        eq(contributionOverrides.userId, revocation.userId),
        eq(contributionOverrides.kind, revocation.kind),
        eq(contributionOverrides.sourceId, revocation.sourceId),
      ),
    )
    .returning({ userId: contributionOverrides.userId });
  if (deleted.length === 0) {
    return false;
  }
  await executor.insert(contributionOverrideEvents).values({ ...auditOf(revocation), action: 'restored' });
  const replanKeys = vetoReplanKeys(revocation.userId, revocation.kind, revocation.sourceId);
  await enqueueContributionReplan(executor, replanKeys, 'admin_restore');
  return true;
}

function auditOf({ userId, kind, sourceId, reason, adminId }: ContributionRevocation) {
  return { userId, kind, sourceId, reason, adminId };
}
