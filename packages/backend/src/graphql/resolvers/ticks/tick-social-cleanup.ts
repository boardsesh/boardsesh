import { and, eq, inArray } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import type { DbTransaction } from '../../../db/after-commit';
import { enqueueBetaReplan } from '../../../services/contribution-points/enqueue';
import { purgeDetachedVideo } from '../../../services/hosted-beta/lifecycle';
import { detachVideos, detachVideosNaming } from '../../../services/hosted-beta/logs';
import { workThrough } from '../../../services/hosted-beta/work-through';
import { logger } from '../../../utils/logger';
import { invalidateRecentBetaLinksCache } from '../beta-videos/queries';

type RemovedWithTicks = { detachedBetaLinks: boolean; removedVideoIds: string[] };

/**
 * Removes what other people attached to ticks that are about to be deleted:
 * feed items, votes, comments and the notifications that point at them, and
 * the tick link on beta videos. Run it inside the transaction that deletes the
 * ticks, before the delete. Used by `deleteTick` and by the comp logbook writer
 * when it takes back a tick of its own.
 *
 * Climb videos on these ticks stay up on their own unless `isWithVideos` is true. Then
 * they are detached from their climber too, and `removedVideoIds` are what
 * `finishTickRemoval` needs once the transaction has committed. The sweep finds any that
 * a crash leaves behind.
 *
 * Returns whether a beta link lost its tick, so the caller can invalidate the
 * recent-beta cache once the transaction has committed. A video that lost its
 * send can no longer be first beta, so its climb replans contribution points
 * (#8409).
 */
export async function deleteTickSocialRows(
  tx: DbTransaction,
  tickUuids: string[],
  isWithVideos = false,
): Promise<RemovedWithTicks> {
  if (tickUuids.length === 0) {
    return { detachedBetaLinks: false, removedVideoIds: [] };
  }
  // Before the comments: whoever writes on a video holds the video first.
  const removedVideoIds = await detachVideos(tx, tickUuids, isWithVideos);
  // Comment notifications first: their commentId FK is SET NULL, so they would outlive the comments.
  // The comments are held before that, and in this order, as in `removeComment`.
  const tickComments = await tx
    .select({ id: dbSchema.comments.id, uuid: dbSchema.comments.uuid })
    .from(dbSchema.comments)
    .where(and(eq(dbSchema.comments.entityType, 'tick'), inArray(dbSchema.comments.entityId, tickUuids)))
    .orderBy(dbSchema.comments.id)
    .for('update');
  const commentIds = tickComments.map((comment) => comment.id);
  if (commentIds.length > 0) {
    await tx.delete(dbSchema.notifications).where(inArray(dbSchema.notifications.commentId, commentIds));
    // What hangs off the comments themselves: the likes on them, and the notices about those.
    // Reports on them stay, with the words, until an admin answers (docs/product/comment-reports.md).
    const commentUuids = tickComments.map((comment) => comment.uuid);
    for (const table of [dbSchema.notifications, dbSchema.feedItems, dbSchema.votes, dbSchema.voteCounts] as const) {
      await tx.delete(table).where(and(eq(table.entityType, 'comment'), inArray(table.entityId, commentUuids)));
    }
  }

  await tx
    .delete(dbSchema.feedItems)
    .where(and(eq(dbSchema.feedItems.entityType, 'tick'), inArray(dbSchema.feedItems.entityId, tickUuids)));
  await tx
    .delete(dbSchema.votes)
    .where(and(eq(dbSchema.votes.entityType, 'tick'), inArray(dbSchema.votes.entityId, tickUuids)));
  await tx
    .delete(dbSchema.voteCounts)
    .where(and(eq(dbSchema.voteCounts.entityType, 'tick'), inArray(dbSchema.voteCounts.entityId, tickUuids)));
  await tx
    .delete(dbSchema.comments)
    .where(and(eq(dbSchema.comments.entityType, 'tick'), inArray(dbSchema.comments.entityId, tickUuids)));
  await tx
    .delete(dbSchema.notifications)
    .where(and(eq(dbSchema.notifications.entityType, 'tick'), inArray(dbSchema.notifications.entityId, tickUuids)));
  // Detach explicitly instead of relying only on ON DELETE SET NULL, so a
  // successful-ascent beta disappearing from its tick invalidates the 24-hour
  // recent-beta cache after commit.
  const detachedBetaLinks = await tx
    .update(dbSchema.boardBetaLinks)
    // Both fields came from the log. Detaching it must not publish them.
    .set({ tickUuid: null, boardId: null, angle: null })
    .where(inArray(dbSchema.boardBetaLinks.tickUuid, tickUuids))
    .returning({
      link: dbSchema.boardBetaLinks.link,
      boardType: dbSchema.boardBetaLinks.boardType,
      climbUuid: dbSchema.boardBetaLinks.climbUuid,
    });
  await enqueueBetaReplan(tx, detachedBetaLinks);
  return { detachedBetaLinks: detachedBetaLinks.length > 0, removedVideoIds };
}

/** What is left to do once the ticks are gone for good. Nobody waits for it. */
export function finishTickRemoval({ detachedBetaLinks, removedVideoIds }: RemovedWithTicks) {
  if (detachedBetaLinks) {
    invalidateRecentBetaLinksCache().catch((err) => {
      logger.error('[deleteTick] recent-beta-links cache invalidation failed:', err);
    });
  }
  void workThrough(removedVideoIds, purgeDetachedVideo);
}

/** For `deleteTick` with its videos, when the server never got the log: the videos that wait for it. */
export async function deleteVideosOfMissingLog(tickUuid: string, userId: string) {
  finishTickRemoval({ detachedBetaLinks: false, removedVideoIds: await detachVideosNaming(tickUuid, userId) });
}
