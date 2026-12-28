import { and, eq, isNotNull, isNull, lte, or, sql, type SQL } from 'drizzle-orm';
import { hostedBetaVideos as videos } from '@boardsesh/db/schema';
import { transactionWithAfterCommit } from '../../db/after-commit';
import { db } from '../../db/client';
import { logger } from '../../utils/logger';
import { captureBackendEvent } from '../analytics/posthog';
import { lockAccounts } from '../lock-accounts';
import { sendFriendNotice } from './friend-notices';
import { workThrough } from './work-through';

// Videos that wait for a friend's yes, and don't get it
// (docs/operations/hosted-beta.md, "A video for a friend").

const WAIT_FOR_YES_MS = 30 * 24 * 60 * 60 * 1000;
const MOST_AT_ONCE = 100;

const isWaiting = and(isNotNull(videos.awaitingSince), isNotNull(videos.userId));

/**
 * Takes the video from whoever filmed it, so that the sweep deletes it, and tells them that
 * there was no yes. False when no such video waits any more: two answers at once are settled
 * by the lock on the row.
 */
async function endWait(id: string, isIt: SQL | undefined, reason: 'DECLINED' | 'EXPIRED'): Promise<boolean> {
  const isTheOne = and(eq(videos.id, id), isWaiting, isIt);
  const isEnded = await transactionWithAfterCommit(async (tx) => {
    const [seen] = await tx.select({ userId: videos.userId, forUserId: videos.forUserId }).from(videos).where(isTheOne);
    if (!seen?.userId) {
      return false;
    }
    const people = await lockAccounts(tx, [seen.userId, seen.forUserId]);
    const [ended] = await tx.update(videos).set({ userId: null }).where(isTheOne).returning();
    if (!ended) {
      return false;
    }
    if (people.has(seen.userId)) {
      const actorId = seen.forUserId && people.has(seen.forUserId) ? seen.forUserId : null;
      await sendFriendNotice(tx, ended, { type: 'climb_video_not_approved', recipientId: seen.userId, actorId });
    }
    return true;
  });
  if (isEnded) {
    captureBackendEvent('Climb Video Not Approved', { properties: { reason } });
  }
  return isEnded;
}

/** The friend says no. It works for one that they can't watch any more too. */
export const declineVideo = (id: string, friendId: string) => endWait(id, eq(videos.forUserId, friendId), 'DECLINED');

/**
 * Lets go of what waited 30 days, and of what waits for an account that is gone. One that
 * an admin still has to look at waits for them.
 */
export async function endLongWaits(now: Date) {
  const isOver = or(
    isNull(videos.forUserId),
    and(lte(videos.awaitingSince, new Date(now.getTime() - WAIT_FOR_YES_MS)), isNull(videos.reviewSince)),
  );
  const over = await db
    .select({ id: videos.id })
    .from(videos)
    .where(and(isWaiting, isOver))
    .orderBy(sql`random()`)
    .limit(MOST_AT_ONCE);
  const failures = await workThrough(over, ({ id }) => endWait(id, isOver, 'EXPIRED'));
  if (failures > 0) {
    logger.warn('[HostedBeta] Could not end every wait for a yes', { failures });
  }
}
