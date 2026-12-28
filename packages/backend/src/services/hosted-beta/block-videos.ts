import { and, eq, inArray, isNotNull, isNull, or } from 'drizzle-orm';
import { hostedBetaVideos as videos, notifications } from '@boardsesh/db/schema';
import type { DbTransaction } from '../../db/after-commit';
import { CLIMB_VIDEO_FRIEND_NOTICE_TYPES } from '../../graphql/resolvers/shared/notification-feed-types';

/**
 * One of these two blocks the other. What waits for a yes between them, in either direction,
 * loses its owner, and the sweep deletes it. Nobody is told: that would say who blocked whom.
 * One that the friend reported stays hidden until an admin has seen it (`endReportedWait`).
 * A video that got its yes before stays, and neither sees the name of the other any more.
 */
export async function endWaitsBetween(tx: DbTransaction, one: string, other: string) {
  const waiting = await tx
    .select({ id: videos.id })
    .from(videos)
    .where(
      and(
        isNotNull(videos.awaitingSince),
        isNull(videos.reviewSince),
        or(
          and(eq(videos.userId, one), eq(videos.forUserId, other)),
          and(eq(videos.userId, other), eq(videos.forUserId, one)),
        ),
      ),
    )
    .orderBy(videos.id)
    .for('update');
  if (waiting.length > 0) {
    const ids = waiting.map(({ id }) => id);
    await tx.update(videos).set({ userId: null }).where(inArray(videos.id, ids));
  }
  await tx
    .delete(notifications)
    .where(
      and(
        inArray(notifications.type, [...CLIMB_VIDEO_FRIEND_NOTICE_TYPES]),
        or(
          and(eq(notifications.actorId, one), eq(notifications.recipientId, other)),
          and(eq(notifications.actorId, other), eq(notifications.recipientId, one)),
        ),
      ),
    );
}
