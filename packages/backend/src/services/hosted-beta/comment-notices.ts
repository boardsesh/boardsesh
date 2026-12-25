import { randomUUID } from 'node:crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { comments, notifications, userProfiles, users } from '@boardsesh/db/schema';
import type { Notification, SocialEvent } from '@boardsesh/shared-schema';
import type { DbTransaction } from '../../db/after-commit';
import { db } from '../../db/client';
import type { RecipientInfo } from '../../events/recipient-resolution';
import { notificationPrivacyCondition } from '../../graphql/resolvers/shared/activity-privacy';
import { pubsub } from '../../pubsub/index';
import { logger } from '../../utils/logger';
import { lockAccounts } from '../lock-accounts';
import { lockCommentPushes, queueVideoCommentPush } from './comment-push';
import { enrichVideoSocialNotices, likeableVideoQuery } from './likes';
import { readVideoNotificationSettings } from './notification-settings';
import { areCommentsOpenFor } from './switches';

// Notices about a comment on a video (docs/product/video-comments.md, "Notices"). Both
// writers in events/ come here for them, so they have one set of rules.

const PREVIEW_LENGTH = 100;

/** Whether the inbox would show this notice to them. It isn't written yet. */
async function wouldShow(
  tx: DbTransaction,
  { recipientId, notificationType }: RecipientInfo,
  sent: { actorId: string; entityId: string; commentId: number },
): Promise<boolean> {
  const [answer] = await tx
    .select({
      isShown: notificationPrivacyCondition(recipientId, {
        type: sql`${notificationType}::text`,
        uuid: sql`NULL::text`,
        actorId: sql`${sent.actorId}::text`,
        commentId: sql`${sent.commentId}::bigint`,
        entityType: sql`'climb_video'::text`,
        entityId: sql`${sent.entityId}::text`,
      }),
    })
    .from(sql`(SELECT 1) one_notice`);
  return answer?.isShown === true;
}

/** Null when they don't get one, or have it already. */
async function writeNotice(
  tx: DbTransaction,
  recipient: RecipientInfo,
  event: SocialEvent,
): Promise<Notification | null> {
  const { recipientId, notificationType } = recipient;
  const { actorId, entityId } = event;
  // One at a time for each of them. A second delivery of the same event then finds the
  // notice of the first, and two comments at once can't both take the last push.
  await lockCommentPushes(tx, recipientId);
  // When one of them is gone, so are its comments, and its video belongs to nobody. Nothing
  // is found below then.
  await lockAccounts(tx, [recipientId, actorId]);
  if (!(await readVideoNotificationSettings(recipientId, tx)).comments) {
    return null;
  }
  // Account, video, comment, notice: whoever hides or deletes one of them takes them in
  // that order too. So that is over before this, or it finds the notice.
  const [video] = await likeableVideoQuery(tx, entityId, recipientId).for('share');
  const [comment] = await tx
    .select({ id: comments.id, body: comments.body, name: users.name, image: users.image })
    .from(comments)
    .innerJoin(users, eq(users.id, comments.userId))
    .where(
      and(
        eq(comments.uuid, event.metadata.commentUuid),
        eq(comments.userId, actorId),
        eq(comments.entityType, 'climb_video'),
        eq(comments.entityId, entityId),
        isNull(comments.deletedAt),
      ),
    )
    .limit(1)
    .for('share', { of: comments });
  if (!video || !comment || !(await wouldShow(tx, recipient, { actorId, entityId, commentId: comment.id }))) {
    return null;
  }
  const [known] = await tx
    .select({ id: notifications.id })
    .from(notifications)
    .where(
      and(
        eq(notifications.actorId, actorId),
        eq(notifications.recipientId, recipientId),
        eq(notifications.type, notificationType),
        eq(notifications.entityId, entityId),
        eq(notifications.commentId, comment.id),
      ),
    )
    .limit(1);
  if (known) {
    return null;
  }
  const [notice] = await tx
    .insert(notifications)
    .values({
      uuid: randomUUID(),
      recipientId,
      actorId,
      type: notificationType,
      entityType: 'climb_video',
      entityId,
      commentId: comment.id,
    })
    .returning({ id: notifications.id, uuid: notifications.uuid });
  try {
    // A savepoint: they still get the notice when the push can't be queued.
    await tx.transaction((push) => queueVideoCommentPush(push, { ...notice, recipientId, videoId: video.id }));
  } catch (error) {
    logger.error('[HostedBeta] A push about a comment was not queued', {
      reason: error instanceof Error ? error.name : 'unknown',
    });
  }
  const [profile] = await tx
    .select({ displayName: userProfiles.displayName, avatarUrl: userProfiles.avatarUrl })
    .from(userProfiles)
    .where(eq(userProfiles.userId, actorId));
  return {
    uuid: notice.uuid,
    type: notificationType,
    actorId,
    actorDisplayName: profile?.displayName || comment.name || undefined,
    actorAvatarUrl: profile?.avatarUrl || comment.image || undefined,
    entityType: 'climb_video',
    entityId,
    commentBody: comment.body.length > PREVIEW_LENGTH ? `${comment.body.slice(0, PREVIEW_LENGTH)}...` : comment.body,
    isRead: false,
    createdAt: new Date().toISOString(),
  };
}

/**
 * Tells one climber about a comment on a video: in the inbox, in the open app, and with
 * a push if they may get one now. Nothing for whoever wrote it, or while comments are
 * switched off for the receiver.
 */
export async function tellAboutVideoComment(recipient: RecipientInfo, event: SocialEvent): Promise<void> {
  const { recipientId } = recipient;
  // The switch is asked over the network, so before anything is held.
  if (recipientId === event.actorId || !event.metadata.commentUuid || !(await areCommentsOpenFor(recipientId))) {
    return;
  }
  const notification = await db.transaction((tx) => writeNotice(tx, recipient, event));
  if (!notification) {
    return;
  }
  await enrichVideoSocialNotices([notification], recipientId);
  pubsub.publishNotificationEvent(recipientId, { notification });
}
