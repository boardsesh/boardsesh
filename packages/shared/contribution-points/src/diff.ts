/**
 * The ledger diff as a pure function, modelled on the new-benchmarks
 * `planBenchmarkMarkDiff`. Given what the planners want live and what the
 * ledger holds for the same groups, decide what to insert, revoke, restore and
 * supersede. Rows are never repriced in place and never deleted.
 *
 * The worker applies a plan in this order, so the partial unique index on live
 * `(user_id, kind, source_id)` never sees two live rows:
 * 1. `supersede` and `revoke` (set `revoked_at`),
 * 2. `restore` (clear `revoked_at`),
 * 3. `insert`.
 * Re-running with the ledger the plan produced yields an empty plan.
 */
import type { ContributionRevokeReason, DesiredRow, ExistingRow } from './types';

export type RowRevoke = { id: number; reason: ContributionRevokeReason };

export type RowDiffPlan = {
  insert: DesiredRow[];
  /** Live rows that no longer qualify. */
  revoke: RowRevoke[];
  /** Live rows whose replacement differs in a value column: revoke as `superseded`. */
  supersede: number[];
  /** Revoked rows that match a desired row exactly: clear `revoked_at`. */
  restore: number[];
};

/** Every column but the identity. A difference in any of them supersedes the live row. */
export const ROW_VALUE_COLUMNS = [
  'actorId',
  'category',
  'sourceType',
  'points',
  'earnedAt',
  'bucket',
  'configVersion',
  'boardType',
  'layoutId',
  'boardId',
  'gymId',
  'climbUuid',
  'tickUuid',
] as const satisfies readonly (keyof DesiredRow)[];

/** The identity of a row: one live row per `(user_id, kind, source_id)`. NUL cannot appear in any part. */
export function rowIdentity(row: Pick<DesiredRow, 'userId' | 'kind' | 'sourceId'>): string {
  return `${row.userId}\u0000${row.kind}\u0000${row.sourceId}`;
}

export function hasSameValues(left: DesiredRow, right: DesiredRow): boolean {
  return ROW_VALUE_COLUMNS.every((column) => {
    const leftValue = left[column];
    const rightValue = right[column];
    if (leftValue instanceof Date && rightValue instanceof Date) {
      return leftValue.getTime() === rightValue.getTime();
    }
    return leftValue === rightValue;
  });
}

/**
 * Plan the diff for one or more groups.
 *
 * - A desired row equal to its live row on every value column: nothing.
 * - A desired row that differs: supersede the live row, then restore an exact
 *   revoked match (the newest by id) or insert.
 * - A desired row with no live row: restore an exact revoked match or insert.
 * - A live row with no desired row: revoke, with `revokeReasonFor(row)`.
 *
 * `existingLive` and `existingRevoked` must cover the same groups as
 * `desired`; a live row outside them would be revoked.
 */
export function diffRows(
  desired: readonly DesiredRow[],
  existingLive: readonly ExistingRow[],
  existingRevoked: readonly ExistingRow[],
  revokeReasonFor: (row: ExistingRow) => ContributionRevokeReason = () => 'corrected',
): RowDiffPlan {
  const desiredByIdentity = new Map<string, DesiredRow>();
  for (const row of desired) {
    const identity = rowIdentity(row);
    if (desiredByIdentity.has(identity)) {
      throw new Error(`contribution-points: two desired rows for ${row.kind} ${row.sourceId}`);
    }
    desiredByIdentity.set(identity, row);
  }
  const liveByIdentity = new Map(existingLive.map((row) => [rowIdentity(row), row]));
  const revokedByIdentity = new Map<string, ExistingRow[]>();
  for (const row of [...existingRevoked].sort((left, right) => right.id - left.id)) {
    const identity = rowIdentity(row);
    revokedByIdentity.set(identity, [...(revokedByIdentity.get(identity) ?? []), row]);
  }

  const plan: RowDiffPlan = { insert: [], revoke: [], supersede: [], restore: [] };
  for (const [identity, desiredRow] of desiredByIdentity) {
    const liveRow = liveByIdentity.get(identity);
    if (liveRow && hasSameValues(liveRow, desiredRow)) {
      continue;
    }
    if (liveRow) {
      plan.supersede.push(liveRow.id);
    }
    const exactRevoked = (revokedByIdentity.get(identity) ?? []).find((row) => hasSameValues(row, desiredRow));
    if (exactRevoked) {
      plan.restore.push(exactRevoked.id);
    } else {
      plan.insert.push(desiredRow);
    }
  }
  for (const [identity, liveRow] of liveByIdentity) {
    if (!desiredByIdentity.has(identity)) {
      plan.revoke.push({ id: liveRow.id, reason: revokeReasonFor(liveRow) });
    }
  }
  plan.supersede.sort((left, right) => left - right);
  plan.restore.sort((left, right) => left - right);
  plan.revoke.sort((left, right) => left.id - right.id);
  return plan;
}

/** True when a plan writes nothing. */
export function isEmptyDiff(plan: RowDiffPlan): boolean {
  return plan.insert.length + plan.revoke.length + plan.supersede.length + plan.restore.length === 0;
}
