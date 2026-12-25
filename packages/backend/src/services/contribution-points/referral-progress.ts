/**
 * The worker's side of the referral lock path (`referral-integration.md` 5.5,
 * 6.2 and 6.3). Every page that plans referral cohorts:
 *
 * 1. locks the cohorts' inviters with `lockInviters` before it touches a
 *    ledger row: `users` rows `FOR KEY SHARE`, then `referral_accounts` rows
 *    `FOR UPDATE`, both in id order. It never calls Codex's `lockAccount`,
 *    which inserts a `referral_accounts` row for a user that is gone and fails
 *    on the foreign key, wedging every later page on the same key;
 * 2. drops the cohorts of inviters it did not lock: their account is gone,
 *    and their `referrals` and ledger rows cascaded with it;
 * 3. after `applyLedgerPlan`, records each changed inviter's referral
 *    progress (`recordInviterProgress`), loud or silent per 6.3, and always
 *    silent while the `contribution-points` flag is off. A loud record first
 *    advances, silently, the goals the inviter's older rows already reached,
 *    so only goals this page's fresh rows cross alert. An inviter known not
 *    to be shown points (a non-tester during QA) is not recorded on a loud
 *    page: the alert would be dropped at delivery and its stage spent.
 *
 * The `users` lock comes first so an account deletion of an inviter waits at
 * its first statement until the page commits; otherwise the deletion's
 * cascade into `referral_accounts` and the page's foreign-key checks on
 * `users` could wait on each other. `KEY SHARE` does not conflict with Codex's
 * own foreign-key checks.
 */
import { inArray } from 'drizzle-orm';
import { referralAccounts, users } from '@boardsesh/db/schema';
import {
  freshReferralActivations,
  isReferralKind,
  type ExistingRow,
  type RowDiffPlan,
} from '@boardsesh/contribution-points';
import { recordProgress } from '../referrals/alerts';
import { getCounts } from '../referrals/dashboard';
import type { FeedTransaction } from '../logbook-feed';
import { applyLedgerPlan, type AppliedCounts } from './apply';
import { isContributionPointsHiddenNow } from './read-flag';
import { unique } from './fact-reader';
import { closeReferralScopes, invitersOf, keepInviters } from './referral-facts';
import type { ReplanScopes, ScopedPlan } from './replan';

/**
 * Locks the live inviters among `inviterIds` and returns them. Call before
 * `applyLedgerPlan`. Never inserts for a user that is gone: the
 * `referral_accounts` insert names only ids whose `users` row this
 * transaction already holds, which keeps Codex's rule that every lock target
 * exists.
 */
export async function lockInviters(transaction: FeedTransaction, inviterIds: readonly string[]): Promise<Set<string>> {
  const wanted = unique(inviterIds);
  if (wanted.length === 0) {
    return new Set();
  }
  const live = await transaction
    .select({ id: users.id })
    .from(users)
    .where(inArray(users.id, wanted))
    .orderBy(users.id)
    .for('key share');
  const liveIds = live.map((row) => row.id);
  if (liveIds.length === 0) {
    return new Set();
  }
  await transaction
    .insert(referralAccounts)
    .values(liveIds.map((userId) => ({ userId })))
    .onConflictDoNothing();
  const locked = await transaction
    .select({ userId: referralAccounts.userId })
    .from(referralAccounts)
    .where(inArray(referralAccounts.userId, liveIds))
    .orderBy(referralAccounts.userId)
    .for('update');
  return new Set(locked.map((row) => row.userId));
}

/** `fresh`: the page's inserted or restored activation rows inside the alert window. */
export type InviterProgress = { userId: string; silent: boolean; fresh: number };

/**
 * `getCounts` and `recordProgress(tx, inviter, counts, null, { silent })` per
 * inviter, in id order. Takes only ids `lockInviters` returned, so two callers
 * never read the same old stage. With `paid` null no deal goal is evaluated,
 * so cash never moves here.
 *
 * It records even while the ledger is not readable (`contributorsEnabled`
 * false, shadow writes), but always silently. The launch backfill runs in
 * shadow mode, and stages are high-water marks: skipping them then would leave
 * every historic Community builder stage at 0, and the first loud
 * `recordProgress` after the flag turns on would alert for goals reached
 * months earlier. The ledger is complete in shadow mode, so the count is right.
 */
export async function recordInviterProgress(
  transaction: FeedTransaction,
  inviters: readonly InviterProgress[],
  contributorsEnabled: boolean,
): Promise<void> {
  const sorted = [...inviters].sort((left, right) => (left.userId < right.userId ? -1 : 1));
  for (const { userId, silent, fresh } of sorted) {
    const loud = !silent && contributorsEnabled;
    // Left unadvanced: once this inviter is shown points, the next loud record celebrates it.
    if (loud && isContributionPointsHiddenNow(userId)) {
      continue;
    }
    const counts = await getCounts(transaction, userId, undefined, { contributors: true });
    if (loud && counts.contributors !== null) {
      // Community builder goals the older rows reached advance silently first, so only a
      // goal this page's fresh rows cross alerts. Other goals are left to the loud call.
      const contributors = Math.max(0, counts.contributors - fresh);
      const options = { silent: true, targets: ['contributors'] as const };
      await recordProgress(transaction, userId, { ...counts, contributors }, null, options);
    }
    await recordProgress(transaction, userId, counts, null, { silent: !loud });
  }
}

/**
 * The inviters whose referral rows a diff changes (any insert, revoke,
 * supersede or restore), each loud or silent (6.3). Rebuild pages pass
 * `alwaysSilent`. Otherwise an inviter is loud only when the diff inserts or
 * restores one of their activation rows earned within 48 hours of the stored
 * cutoff (`isLoudReferralProgress`): historic credit stays silent.
 */
export function changedInviters(
  plan: RowDiffPlan,
  existing: readonly ExistingRow[],
  locked: ReadonlySet<string>,
  referralCutoff: Date | null,
  alwaysSilent: boolean,
): InviterProgress[] {
  const byId = new Map(existing.map((row) => [row.id, row]));
  const touched = new Map<string, { kind: ExistingRow['kind']; earnedAt: Date }[]>();
  const touch = (row: Pick<ExistingRow, 'userId' | 'kind' | 'earnedAt'> | undefined, credited: boolean) => {
    if (!row || !isReferralKind(row.kind) || !locked.has(row.userId)) {
      return;
    }
    const rows = touched.get(row.userId) ?? [];
    if (credited) {
      rows.push({ kind: row.kind, earnedAt: row.earnedAt });
    }
    touched.set(row.userId, rows);
  };
  plan.insert.forEach((row) => touch(row, true));
  plan.restore.forEach((id) => touch(byId.get(id), true));
  plan.supersede.forEach((id) => touch(byId.get(id), false));
  plan.revoke.forEach(({ id }) => touch(byId.get(id), false));
  return [...touched].map(([userId, credited]) => {
    const fresh = freshReferralActivations(credited, referralCutoff);
    return { userId, silent: alwaysSilent || fresh === 0, fresh };
  });
}

/**
 * Before a page plans: close its referral cohorts over shared invitees (5.3),
 * lock their inviters, and drop the cohorts of inviters that are gone (5.5).
 * Mutates `scopes.referral`; returns the locked inviters.
 */
export async function prepareReferralScopes(transaction: FeedTransaction, scopes: ReplanScopes): Promise<Set<string>> {
  if (scopes.referral.size === 0) {
    return new Set();
  }
  await closeReferralScopes(transaction, scopes.referral);
  const locked = await lockInviters(transaction, invitersOf(scopes.referral));
  keepInviters(scopes.referral, locked);
  return locked;
}

export type ProgressOptions = { alwaysSilent: boolean; contributorsEnabled: boolean };

/** Apply a page's diff, then record the referral progress of every locked inviter it changed. */
export async function applyWithReferralProgress(
  transaction: FeedTransaction,
  scoped: Pick<ScopedPlan, 'plan' | 'existing' | 'referralCutoff'>,
  locked: ReadonlySet<string>,
  options: ProgressOptions,
): Promise<AppliedCounts> {
  const counts = await applyLedgerPlan(transaction, scoped.plan);
  if (locked.size > 0) {
    const inviters = changedInviters(scoped.plan, scoped.existing, locked, scoped.referralCutoff, options.alwaysSilent);
    await recordInviterProgress(transaction, inviters, options.contributorsEnabled);
  }
  return counts;
}
