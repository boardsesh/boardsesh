/**
 * Admin vetoes (#8409, plan 5.5 hook 6). `revokeContribution` writes a
 * `contribution_overrides` row and drops the keys that replan the vetoed row,
 * in the caller's transaction. The planners treat an override as "never
 * earns", so the worker revokes the row (reason `corrected`) and a full
 * rebuild keeps it revoked.
 *
 * Callers: the personal-referral exclusion in `/admin/affiliates` (#8409 PR 8),
 * and later a report-a-video moderation path.
 */
import { contributionOverrides } from '@boardsesh/db/schema';
import { contributionBetaKey, type ContributionDirtyExecutor } from '@boardsesh/db/queries';
import {
  climbAngleGroupKey,
  climbGroupKey,
  kindConfig,
  referralGroupKey,
  senderGroupKey,
  type ContributionKind,
} from '@boardsesh/contribution-points';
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
 * The outbox keys whose replan re-reads a veto on this row. A vetoed setting
 * row frees a slot in the sender's pair caps, so their other climbs replan
 * too; a vetoed first beta frees one in the poster's daily cap, which the
 * beta source key's expansion covers. Kinds nothing plans yet need none.
 */
export function vetoReplanKeys(kind: ContributionKind, sourceId: string): string[] {
  const [boardType, climbUuid, ...rest] = sourceId.split(':');
  switch (kindConfig(kind).sourceType) {
    case 'climb_sender':
      return rest.length > 0 ? [climbGroupKey(boardType, climbUuid), senderGroupKey(rest.join(':'))] : [];
    case 'climb':
      return climbUuid ? [contributionBetaKey(boardType, climbUuid)] : [];
    case 'climb_angle': {
      const angle = Number(rest[0]);
      return rest.length === 1 && Number.isInteger(angle) ? [climbAngleGroupKey(boardType, climbUuid, angle)] : [];
    }
    case 'referral':
      return [referralGroupKey(sourceId)];
    default:
      return [];
  }
}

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
    await enqueueContributionReplan(executor, vetoReplanKeys(revocation.kind, revocation.sourceId), 'admin_veto');
  }
  return inserted.length > 0;
}
