/**
 * Reads and writes `contribution_points` and `contribution_totals` for one
 * worker page. Plan 5.4 step 4:
 * - every write is conditional and returns the rows it changed: an insert is
 *   `ON CONFLICT DO NOTHING RETURNING`, a revoke or restore an
 *   `UPDATE … WHERE revoked_at IS [NOT] NULL RETURNING`, and an invite restore
 *   also waits until no other inviter holds the invitee live;
 * - only returned rows move the totals, so replaying a page changes nothing;
 * - totals are upserted in `user_id` order, in the page's transaction.
 */
import { and, asc, eq, inArray, isNotNull, isNull, notExists, notInArray, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { contributionPoints, contributionTotals } from '@boardsesh/db/schema';
import {
  compareKeys,
  CONTRIBUTION_KIND_FAMILIES,
  earnerBucketKey,
  isContributionKind,
  kindFamilyOf,
  type ContributionCategory,
  type ContributionKindFamily,
  type ContributionRevokeReason,
  type ContributionSourceType,
  type DesiredRow,
  type ExistingRow,
  type RowDiffPlan,
} from '@boardsesh/contribution-points';
import type { FeedTransaction } from '../logbook-feed';
import { unique, type UserWeekRef } from './fact-reader';

const ledger = contributionPoints;
const INSERT_BATCH = 500;

/**
 * The ledger rows a replan owns: per kind family, the earner's rows in each
 * scoped bucket (`science-alignment.md` 1.1). Keyed by `earnerBucketKey`.
 */
export type LedgerScope = Partial<Record<ContributionKindFamily, ReadonlyMap<string, UserWeekRef>>>;

/** True when the row is one of the scope's (earner, family, bucket) rows. */
export function inLedgerScope(row: Pick<ExistingRow, 'userId' | 'kind' | 'bucket'>, scope: LedgerScope): boolean {
  const family = kindFamilyOf(row.kind);
  return family !== null && (scope[family]?.has(earnerBucketKey(row.userId, row.bucket)) ?? false);
}

function familyCondition(family: ContributionKindFamily, buckets: ReadonlyMap<string, UserWeekRef>): SQL | undefined {
  if (buckets.size === 0) {
    return undefined;
  }
  const refs = [...buckets.values()];
  return and(
    inArray(ledger.kind, [...CONTRIBUTION_KIND_FAMILIES[family]]),
    inArray(ledger.userId, unique(refs.map((ref) => ref.userId))),
    inArray(ledger.bucket, unique(refs.map((ref) => ref.week))),
  );
}

/**
 * Live and revoked rows in scope. Revoked rows are read because a desired row
 * that matches one exactly restores it instead of inserting a duplicate; a
 * revoked row in another bucket can never match, since the bucket is a value
 * column. Earners and buckets are matched separately, then exactly here.
 */
export async function readLedgerRows(transaction: FeedTransaction, scope: LedgerScope): Promise<ExistingRow[]> {
  const conditions = Object.entries(scope)
    .map(([family, buckets]) => (buckets ? familyCondition(family as ContributionKindFamily, buckets) : undefined))
    .filter((condition): condition is SQL => condition !== undefined);
  if (conditions.length === 0) {
    return [];
  }
  const rows = await transaction
    .select()
    .from(ledger)
    .where(or(...conditions))
    .orderBy(asc(ledger.id));
  return rows.flatMap((row) =>
    isContributionKind(row.kind) && inLedgerScope({ ...row, kind: row.kind }, scope)
      ? [
          {
            ...row,
            kind: row.kind,
            // The table's check constraints hold these to the package's unions.
            category: row.category as ContributionCategory,
            sourceType: row.sourceType as ContributionSourceType,
            revokeReason: row.revokeReason as ContributionRevokeReason | null,
          },
        ]
      : [],
  );
}

type ChangedRow = { userId: string; category: string; points: number };
type TotalsDelta = Record<ContributionCategory | 'lifetime', number>;

export type AppliedCounts = { inserted: number; revoked: number; superseded: number; restored: number };

const changedColumns = { userId: ledger.userId, category: ledger.category, points: ledger.points };

const CATEGORIES: readonly ContributionCategory[] = ['climbing', 'setting', 'help', 'community'];

function isCategory(candidate: string): candidate is ContributionCategory {
  return (CATEGORIES as readonly string[]).includes(candidate);
}

function addDeltas(deltas: Map<string, TotalsDelta>, rows: readonly ChangedRow[], sign: 1 | -1): void {
  for (const row of rows) {
    const delta = deltas.get(row.userId) ?? { lifetime: 0, climbing: 0, help: 0, setting: 0, community: 0 };
    const points = sign * row.points;
    delta.lifetime += points;
    if (isCategory(row.category)) {
      delta[row.category] += points;
    }
    deltas.set(row.userId, delta);
  }
}

async function revokeRows(
  transaction: FeedTransaction,
  ids: readonly number[],
  reason: ContributionRevokeReason,
): Promise<ChangedRow[]> {
  if (ids.length === 0) {
    return [];
  }
  return transaction
    .update(ledger)
    .set({ revokedAt: sql`now()`, revokeReason: reason })
    .where(and(inArray(ledger.id, [...ids]), isNull(ledger.revokedAt)))
    .returning(changedColumns);
}

const liveInvite = alias(ledger, 'live_invite');

/**
 * Restore revoked rows. An invite row is skipped, and returns nothing, while
 * another inviter holds a live row for the same invitee and kind: restoring it
 * would break `contribution_points_referral_once_idx` and roll back the whole
 * page (`referral-integration.md` 5.3). The insert path skips the same way
 * through `ON CONFLICT DO NOTHING`.
 */
async function restoreRows(transaction: FeedTransaction, ids: readonly number[]): Promise<ChangedRow[]> {
  if (ids.length === 0) {
    return [];
  }
  const referralKinds = [...CONTRIBUTION_KIND_FAMILIES.referral];
  const noOtherLiveInvite = or(
    notInArray(ledger.kind, referralKinds),
    notExists(
      transaction
        .select({ id: liveInvite.id })
        .from(liveInvite)
        .where(
          and(eq(liveInvite.kind, ledger.kind), eq(liveInvite.sourceId, ledger.sourceId), isNull(liveInvite.revokedAt)),
        ),
    ),
  );
  return transaction
    .update(ledger)
    .set({ revokedAt: null, revokeReason: null })
    .where(and(inArray(ledger.id, [...ids]), isNotNull(ledger.revokedAt), noOtherLiveInvite))
    .returning(changedColumns);
}

async function insertRows(transaction: FeedTransaction, rows: readonly DesiredRow[]): Promise<ChangedRow[]> {
  const inserted: ChangedRow[] = [];
  for (let start = 0; start < rows.length; start += INSERT_BATCH) {
    const batch = rows.slice(start, start + INSERT_BATCH);
    inserted.push(...(await transaction.insert(ledger).values(batch).onConflictDoNothing().returning(changedColumns)));
  }
  return inserted;
}

/** Fold the deltas into `contribution_totals`, one row per earner, in `user_id` order. */
async function writeTotals(transaction: FeedTransaction, deltas: Map<string, TotalsDelta>): Promise<void> {
  const rows = [...deltas]
    .filter(([, delta]) => Object.values(delta).some((points) => points !== 0))
    .sort(([left], [right]) => compareKeys(left, right))
    .map(([userId, delta]) => ({
      userId,
      lifetimePoints: delta.lifetime,
      climbingPoints: delta.climbing,
      helpPoints: delta.help,
      settingPoints: delta.setting,
      communityPoints: delta.community,
    }));
  if (rows.length === 0) {
    return;
  }
  await transaction
    .insert(contributionTotals)
    .values(rows)
    .onConflictDoUpdate({
      target: contributionTotals.userId,
      set: {
        lifetimePoints: sql`${contributionTotals.lifetimePoints} + excluded.lifetime_points`,
        climbingPoints: sql`${contributionTotals.climbingPoints} + excluded.climbing_points`,
        helpPoints: sql`${contributionTotals.helpPoints} + excluded.help_points`,
        settingPoints: sql`${contributionTotals.settingPoints} + excluded.setting_points`,
        communityPoints: sql`${contributionTotals.communityPoints} + excluded.community_points`,
        updatedAt: sql`now()`,
      },
    });
}

/**
 * Apply a diff in the order that keeps one live row per identity: revoke and
 * supersede, restore, insert. Then fold what actually changed into the totals.
 */
export async function applyLedgerPlan(transaction: FeedTransaction, plan: RowDiffPlan): Promise<AppliedCounts> {
  const deltas = new Map<string, TotalsDelta>();
  const revokedByReason = new Map<ContributionRevokeReason, number[]>([['superseded', [...plan.supersede]]]);
  for (const { id, reason } of plan.revoke) {
    revokedByReason.set(reason, [...(revokedByReason.get(reason) ?? []), id]);
  }
  const counts: AppliedCounts = { inserted: 0, revoked: 0, superseded: 0, restored: 0 };
  for (const [reason, ids] of revokedByReason) {
    const revoked = await revokeRows(transaction, ids, reason);
    addDeltas(deltas, revoked, -1);
    counts[reason === 'superseded' ? 'superseded' : 'revoked'] += revoked.length;
  }
  const restored = await restoreRows(transaction, plan.restore);
  addDeltas(deltas, restored, 1);
  counts.restored = restored.length;
  const inserted = await insertRows(transaction, plan.insert);
  addDeltas(deltas, inserted, 1);
  counts.inserted = inserted.length;
  await writeTotals(transaction, deltas);
  return counts;
}
