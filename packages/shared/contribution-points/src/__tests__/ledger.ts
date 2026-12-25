/** An in-memory ledger for the diff and whole-ledger tests: the worker's apply order, without Postgres. */
import type { RowDiffPlan } from '../diff';
import type { DesiredRow, ExistingRow } from '../types';
import { NOON } from './fixtures';

export const existing = (
  id: number,
  row: DesiredRow,
  revokedAt: Date | null = null,
  revokeReason: ExistingRow['revokeReason'] = null,
): ExistingRow => ({
  ...row,
  // A fresh Date proves equality is by instant, not by reference.
  earnedAt: new Date(row.earnedAt.getTime()),
  id,
  revokedAt,
  revokeReason,
});

/** Apply a plan to an in-memory ledger, in the worker's order. */
export function applyPlan(ledger: ExistingRow[], plan: RowDiffPlan): ExistingRow[] {
  const revokedIds = new Map<number, ExistingRow['revokeReason']>([
    ...plan.supersede.map((id): [number, ExistingRow['revokeReason']] => [id, 'superseded']),
    ...plan.revoke.map(({ id, reason }): [number, ExistingRow['revokeReason']] => [id, reason]),
  ]);
  const updated = ledger.map((row) => {
    if (revokedIds.has(row.id)) {
      return { ...row, revokedAt: NOON, revokeReason: revokedIds.get(row.id) ?? null };
    }
    return plan.restore.includes(row.id) ? { ...row, revokedAt: null, revokeReason: null } : row;
  });
  const nextId = Math.max(0, ...ledger.map((row) => row.id)) + 1;
  return [...updated, ...plan.insert.map((row, index) => existing(nextId + index, row))];
}

export const live = (ledger: ExistingRow[]) => ledger.filter((row) => row.revokedAt === null);
export const revoked = (ledger: ExistingRow[]) => ledger.filter((row) => row.revokedAt !== null);
