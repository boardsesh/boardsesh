import { and, isNull, type SQL } from 'drizzle-orm';
import { gymNotices, type GymNoticeRow } from '@boardsesh/db/schema';
import type { DbTransaction } from '../../../../db/after-commit';

/** Takes down the notices `which` selects that are not down yet. Gives back whether there was one. */
export async function takeDownNotice(
  tx: DbTransaction,
  which: SQL,
  { by, reason, at = new Date() }: { by: string; reason: NonNullable<GymNoticeRow['removalReason']>; at?: Date },
): Promise<boolean> {
  const takenDown = await tx
    .update(gymNotices)
    .set({ removedAt: at, removedBy: by, removalReason: reason })
    .where(and(which, isNull(gymNotices.removedAt)))
    .returning({ expiresAt: gymNotices.expiresAt });
  return takenDown.some(({ expiresAt }) => expiresAt > at);
}
