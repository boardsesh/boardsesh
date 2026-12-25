import { and, count, desc, eq, gt, inArray, isNull, lt, lte, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { climbVideoEntityId } from '@boardsesh/db/queries';
import {
  boardClimbs,
  climbVideoCommentPushes as pushes,
  comments,
  hostedBetaVideos as videos,
  type notificationDeliveries,
  notifications,
  userProfiles,
  users,
} from '@boardsesh/db/schema';
import type { DbTransaction } from '../../db/after-commit';
import { notificationPrivacyCondition } from '../../graphql/resolvers/shared/activity-privacy';
import { pushDevicesOf, queuePushTo } from '../notification-push-queue';
import { pushStrings } from '../push-catalogs';
import { openableClimbCondition } from './admission';
import { readVideoNotificationSettings } from './notification-settings';
import { areCommentsOpenFor } from './switches';

export const COMMENT_PUSHES_PER_DAY = 5;
// The clock of the database, because every instance has its own.
const clock = sql`clock_timestamp()`;
const anHourAgo = sql`${clock} - interval '1 hour'`;
const aDayAgo = sql`${clock} - interval '1 day'`;
const COMMENT_PUSH_LOCK = 0x56434d54;

/** Whoever holds this is the only one who counts and spends the pushes of this climber. */
export async function lockCommentPushes(tx: DbTransaction, recipientId: string): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(${COMMENT_PUSH_LOCK}, hashtext(${recipientId}))`);
}

/**
 * Queues the push for a notice, unless they had one for this video in the last hour or
 * five in the last day. Those later comments are only in the inbox. Call it under
 * `lockCommentPushes`. A push that is never sent stays spent.
 */
export async function queueVideoCommentPush(
  tx: DbTransaction,
  notice: { id: number; uuid: string; recipientId: string; videoId: string },
): Promise<void> {
  const { recipientId, videoId } = notice;
  if (!(await readVideoNotificationSettings(recipientId, tx)).commentPushes) {
    return;
  }
  const devices = await pushDevicesOf(tx, recipientId);
  if (devices.length === 0) {
    return;
  }
  await tx.delete(pushes).where(and(eq(pushes.recipientId, recipientId), lte(pushes.pushedAt, aDayAgo)));
  const [spent] = await tx
    .select({
      today: count(),
      thisVideo:
        sql<number>`COUNT(*) FILTER (WHERE ${pushes.videoId} = ${videoId} AND ${pushes.pushedAt} > ${anHourAgo})`.mapWith(
          Number,
        ),
    })
    .from(pushes)
    .where(eq(pushes.recipientId, recipientId));
  if (spent.today >= COMMENT_PUSHES_PER_DAY || spent.thisVideo > 0) {
    return;
  }
  await tx.insert(pushes).values({ recipientId, notificationId: notice.id, videoId, pushedAt: clock });
  await queuePushTo(tx, devices, notice.uuid, recipientId);
}

/** How many comments on their video this push is about: all since the one before it that they haven't read. */
async function countNewComments(tx: DbTransaction, recipientId: string, videoId: string, noticeId: number) {
  const [previous] = await tx
    .select({ noticeId: pushes.notificationId })
    .from(pushes)
    .where(and(eq(pushes.recipientId, recipientId), eq(pushes.videoId, videoId), lt(pushes.notificationId, noticeId)))
    .orderBy(desc(pushes.notificationId))
    .limit(1);
  const [found] = await tx
    .select({ total: count() })
    .from(notifications)
    .where(
      and(
        eq(notifications.recipientId, recipientId),
        isNull(notifications.readAt),
        gt(notifications.createdAt, aDayAgo),
        eq(notifications.type, 'comment_on_climb_video'),
        eq(notifications.entityId, videoId),
        gt(notifications.id, previous?.noticeId ?? 0),
        lte(notifications.id, noticeId),
        notificationPrivacyCondition(recipientId),
      ),
    );
  return found.total;
}

type Delivery = Pick<
  typeof notificationDeliveries.$inferSelect,
  'notificationUuid' | 'recipientId' | 'locale' | 'ticketId'
>;

/**
 * What goes to the phone, asked again before each try to send it. Null once the
 * comment, the video or their wish for a push is gone, comments are switched off, they
 * read the notice, or it is over an hour old. Never the words of the comment.
 */
// i18n-keep notifications.push.videoCommentTitle
// i18n-keep notifications.push.videoCommentBody
// i18n-keep notifications.push.videoCommentsBody
// i18n-keep notifications.push.videoReplyBody
export async function videoCommentPushTarget(
  { notificationUuid, recipientId, locale, ticketId }: Delivery,
  tx: DbTransaction,
) {
  // Over the network, so before the lock.
  if (!(await areCommentsOpenFor(recipientId))) {
    return null;
  }
  await lockCommentPushes(tx, recipientId);
  const settings = await readVideoNotificationSettings(recipientId, tx);
  if (!settings.comments || !settings.commentPushes) {
    return null;
  }
  const answered = alias(comments, 'answered_comment');
  const [notice] = await tx
    .select({
      id: notifications.id,
      type: notifications.type,
      videoId: videos.id,
      commentUuid: comments.uuid,
      parentCommentUuid: answered.uuid,
      climbName: boardClimbs.name,
      writerName: sql<string | null>`COALESCE(NULLIF(${userProfiles.displayName}, ''), ${users.name})`,
    })
    .from(notifications)
    .innerJoin(comments, eq(comments.id, notifications.commentId))
    .innerJoin(users, eq(users.id, comments.userId))
    .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
    .leftJoin(answered, eq(answered.id, comments.parentCommentId))
    .innerJoin(videos, eq(videos.id, climbVideoEntityId(notifications.entityId)))
    .leftJoin(
      boardClimbs,
      and(
        eq(boardClimbs.uuid, videos.climbUuid),
        eq(boardClimbs.boardType, videos.boardName),
        openableClimbCondition(recipientId),
      ),
    )
    .where(
      and(
        eq(notifications.uuid, notificationUuid),
        eq(notifications.recipientId, recipientId),
        inArray(notifications.type, ['comment_on_climb_video', 'comment_reply']),
        eq(notifications.entityType, 'climb_video'),
        // The clock and not `now()`: this can have waited for the lock.
        gt(notifications.createdAt, anHourAgo),
        // The later look, for what became of a push that is out, goes on when they read it.
        ticketId ? undefined : isNull(notifications.readAt),
        notificationPrivacyCondition(recipientId),
      ),
    )
    .limit(1);
  if (!notice) {
    return null;
  }
  if (!ticketId) {
    // The hour runs from when it goes out, which can be well after it was queued.
    await tx
      .update(pushes)
      .set({ pushedAt: clock })
      .where(and(eq(pushes.recipientId, recipientId), eq(pushes.notificationId, notice.id)));
  }
  const push = pushStrings(locale);
  const name = notice.writerName || push.requestAnonymous;
  let body = push.videoReplyBody;
  if (notice.type === 'comment_on_climb_video') {
    const total = await countNewComments(tx, recipientId, notice.videoId, notice.id);
    body = total > 1 ? push.videoCommentsBody.replaceAll('{{count}}', String(total)) : push.videoCommentBody;
  }
  return {
    copy: {
      title: notice.climbName || push.videoCommentTitle,
      // A function, so that a `$&` in somebody's name stays what it is.
      body: body.replaceAll('{{name}}', () => name),
    },
    data: {
      type: notice.type,
      notificationUuid,
      videoId: notice.videoId,
      commentUuid: notice.commentUuid,
      parentCommentUuid: notice.parentCommentUuid,
    },
  };
}
