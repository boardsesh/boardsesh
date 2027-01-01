import { and, desc, eq, inArray, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { QueryBuilder } from 'drizzle-orm/pg-core';
import { boardseshTicks as ticks } from '@boardsesh/db/schema';
import { notAuroraTwinDuplicate, userActivityVisibilityCondition } from '@boardsesh/db/queries';
import { db } from '../../../db/client';
import { tickPrivacyCondition } from '../shared/activity-privacy';
import { sprayTickClimbExistsCondition } from '../shared/spray-tick-visibility';

export const PREVIEW_SIZE = 20;

// Keep this subquery independent of ALL caller filters, including the board,
// dates and search. Eligibility and deduplication happen before picking 20.
function newestPublicTicks(userId: string) {
  return new QueryBuilder()
    .select({ id: ticks.id })
    .from(ticks)
    .where(
      and(
        eq(ticks.userId, userId),
        userActivityVisibilityCondition(ticks.userId, null),
        notAuroraTwinDuplicate(ticks),
        tickPrivacyCondition(null),
        sprayTickClimbExistsCondition(null),
      ),
    )
    .orderBy(desc(ticks.climbedAt), desc(ticks.id));
}

export function guestPreviewCondition(userId: string, tickId: SQLWrapper = ticks.id): SQL {
  return inArray(sql`${tickId}`, newestPublicTicks(userId).limit(PREVIEW_SIZE));
}

export async function hasOlderActivity(userId: string) {
  const older = newestPublicTicks(userId).offset(PREVIEW_SIZE).limit(1).as('older');
  return (await db.select({ id: older.id }).from(older)).length > 0;
}

export function historyCondition(userId: string, viewerId: string | null) {
  // Callers constrain ticks.user_id to this profile. With a constant the
  // planner can decide profile access once, even on a very long logbook.
  return viewerId ? userActivityVisibilityCondition(sql`${userId}::text`, viewerId) : guestPreviewCondition(userId);
}
