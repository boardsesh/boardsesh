/**
 * Reads and writes `contribution_points` and `contribution_totals` for one
 * worker page. Plan 5.4 step 4:
 * - every write is conditional and returns the rows it changed: an insert is
 *   `ON CONFLICT DO NOTHING RETURNING`, a revoke or restore an
 *   `UPDATE … WHERE revoked_at IS [NOT] NULL RETURNING`;
 * - only returned rows move the totals, so replaying a page changes nothing;
 * - totals are upserted in `user_id` order, in the page's transaction.
 */
import { and, asc, inArray, isNotNull, isNull, notExists, or, eq, sql, type SQL } from 'drizzle-orm';
import { contributionPoints, contributionTotals, users } from '@boardsesh/db/schema';
import {
  compareKeys,
  isContributionKind,
  SETTING_SEND_KINDS,
  type ContributionCategory,
  type ContributionRevokeReason,
  type ContributionSourceType,
  type DesiredRow,
  type ExistingRow,
  type RowDiffPlan,
} from '@boardsesh/contribution-points';
import type { FeedTransaction } from '../logbook-feed';
import type { ClimbRef } from './fact-reader';

const ledger = contributionPoints;
const INSERT_BATCH = 500;

export const RATING_KINDS = ['help_rating', 'help_rating_scarce'] as const;

/** The ledger rows the planners could want, per planner: the same scope the planners ran with. */
export type LedgerScope = {
  settingClimbs: readonly ClimbRef[];
  settingActorIds: readonly string[];
  ratingSourceIds: readonly string[];
  raterIds: readonly string[];
  firstBetaSourceIds: readonly string[];
  posterIds: readonly string[];
};

function climbsCondition(refs: readonly ClimbRef[]): SQL | undefined {
  return refs.length === 0
    ? undefined
    : and(
        inArray(ledger.boardType, [...new Set(refs.map((ref) => ref.boardType))]),
        inArray(ledger.climbUuid, [...new Set(refs.map((ref) => ref.climbUuid))]),
      );
}

function inList(
  column: typeof ledger.sourceId | typeof ledger.actorId | typeof ledger.userId,
  values: readonly string[],
) {
  return values.length === 0 ? undefined : inArray(column, [...values]);
}

/**
 * Live and revoked rows in scope. Revoked rows are read because a desired row
 * that matches one exactly restores it instead of inserting a duplicate.
 * Board type and climb are matched separately for the index; the caller
 * filters the few rows a cross-board uuid match could add.
 */
export async function readLedgerRows(transaction: FeedTransaction, scope: LedgerScope): Promise<ExistingRow[]> {
  const settingCondition = or(climbsCondition(scope.settingClimbs), inList(ledger.actorId, scope.settingActorIds));
  const ratingCondition = or(inList(ledger.sourceId, scope.ratingSourceIds), inList(ledger.userId, scope.raterIds));
  const firstBetaCondition = or(
    inList(ledger.sourceId, scope.firstBetaSourceIds),
    inList(ledger.userId, scope.posterIds),
  );
  const conditions = [
    settingCondition && and(inArray(ledger.kind, [...SETTING_SEND_KINDS]), settingCondition),
    ratingCondition && and(inArray(ledger.kind, [...RATING_KINDS]), ratingCondition),
    firstBetaCondition && and(eq(ledger.kind, 'help_first_beta'), firstBetaCondition),
  ].filter((condition): condition is SQL => condition !== undefined);
  if (conditions.length === 0) {
    return [];
  }
  const rows = await transaction
    .select()
    .from(ledger)
    .where(or(...conditions))
    .orderBy(asc(ledger.id));
  return rows.flatMap((row) =>
    isContributionKind(row.kind)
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
type TotalsDelta = { lifetime: number; help: number; setting: number; community: number };

export type AppliedCounts = { inserted: number; revoked: number; superseded: number; restored: number };

const changedColumns = { userId: ledger.userId, category: ledger.category, points: ledger.points };

function addDeltas(deltas: Map<string, TotalsDelta>, rows: readonly ChangedRow[], sign: 1 | -1): void {
  for (const row of rows) {
    const delta = deltas.get(row.userId) ?? { lifetime: 0, help: 0, setting: 0, community: 0 };
    const points = sign * row.points;
    delta.lifetime += points;
    if (row.category === 'help' || row.category === 'setting' || row.category === 'community') {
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

async function restoreRows(transaction: FeedTransaction, ids: readonly number[]): Promise<ChangedRow[]> {
  if (ids.length === 0) {
    return [];
  }
  return transaction
    .update(ledger)
    .set({ revokedAt: null, revokeReason: null })
    .where(and(inArray(ledger.id, [...ids]), isNotNull(ledger.revokedAt)))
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

/**
 * Plan 5.5, account deletion: once a deleted climber's rows as actor are
 * revoked, nothing in the ledger may name or point at them. The earner keeps a
 * "Send removed" row with no actor, no tick and a `source_id` of its own id.
 * Only accounts that no longer exist are touched.
 */
export async function anonymiseDeletedActors(
  transaction: FeedTransaction,
  actorIds: readonly string[],
): Promise<number> {
  if (actorIds.length === 0) {
    return 0;
  }
  const anonymised = await transaction
    .update(ledger)
    .set({ actorId: null, tickUuid: null, sourceId: sql`'closed:' || ${ledger.id}` })
    .where(
      and(
        inArray(ledger.actorId, [...new Set(actorIds)]),
        isNotNull(ledger.revokedAt),
        notExists(transaction.select({ id: users.id }).from(users).where(eq(users.id, ledger.actorId))),
      ),
    )
    .returning({ id: ledger.id });
  return anonymised.length;
}
