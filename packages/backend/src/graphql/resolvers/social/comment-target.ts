import { and, eq, isNull, sql } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import * as dbSchema from '@boardsesh/db/schema';
import type { ConnectionContext, SocialEntityType } from '@boardsesh/shared-schema';
import type { DbTransaction } from '../../../db/after-commit';
import { db } from '../../../db/client';
import { lockActiveBoardForWrite } from '../../../services/board-reference-lock';
import { likeableVideoQuery, lockLikeableVideo } from '../../../services/hosted-beta/likes';
import { holdLog, isThreadPlace, threadOf } from '../../../services/hosted-beta/log-thread';
import { isWatchingOn } from '../../../services/hosted-beta/switches';
import { lockReferencedClimb } from '../climbs/spray-climb-lock';
import { lockAccounts } from '../../../services/lock-accounts';
import { requireLogCommenting, requireVideoCommenting, viewerOf } from '../climb-videos/access';
import { commentPrivacyCondition, socialEntityPrivacyCondition } from '../shared/activity-privacy';
import { isAtPlace } from '../shared/social-places';

type CommentTarget = { entityType: SocialEntityType; entityId: string };

/** A comment is an item too, and one on a video would have a thread that nothing here guards. */
async function isCommentOnVideo({ entityType, entityId }: { entityType: string; entityId: string }) {
  if (entityType !== 'comment') {
    return false;
  }
  const { comments } = dbSchema;
  const [found] = await db
    .select({ id: comments.id })
    .from(comments)
    .where(and(eq(comments.uuid, entityId), eq(comments.entityType, 'climb_video')))
    .limit(1);
  return found !== undefined;
}

/**
 * Comments on a video are for whoever can watch, and close with the video: while it is hidden not
 * even its own climber reads them. A comment on a video has no thread of its own.
 * Everything else is open to whoever can read the item.
 */
export async function isThreadOpen(
  ctx: ConnectionContext,
  item: { entityType: string; entityId: string },
): Promise<boolean> {
  const { entityType, entityId } = item;
  if (entityType !== 'climb_video') {
    return !(await isCommentOnVideo(item));
  }
  return isWatchingOn() && (await likeableVideoQuery(db, entityId, viewerOf(ctx))).length > 0;
}

/**
 * What a kind of item asks of somebody before they comment on it at all.
 *
 * `sent` is the `AddCommentInput`, for the rules on a log: a client can show them when it says so,
 * or when it wrote under a video and the comment only went to the log because it answers one there.
 * No client that edits a comment on a log can show them, so an edit leaves it out.
 */
export async function requireCommenting(
  item: CommentTarget,
  userId: string,
  sent?: { entityType: SocialEntityType; canShowVideoRules?: boolean | null },
) {
  if (item.entityType === 'climb_video') {
    await requireVideoCommenting(userId);
  } else if (item.entityType === 'tick') {
    const canShowVideoRules = sent?.canShowVideoRules === true || sent?.entityType === 'climb_video';
    await requireLogCommenting(item.entityId, userId, canShowVideoRules);
  }
  if (await isCommentOnVideo(item)) {
    throw new Error('Content not available');
  }
}

/**
 * Where a comment goes: to the comment it answers when that is at the other end of the same
 * thread, on the log or on another video of it, and otherwise where it was written. A reply
 * is always with its comment, so what happens to one happens to both. Ask it before
 * anything else, because what a comment needs depends on where it goes.
 */
export async function placeForComment(
  { entityType, entityId }: CommentTarget,
  parentCommentUuid: string | undefined,
  userId: string,
): Promise<{ target: CommentTarget; sharesThread: boolean }> {
  const target = { entityType, entityId };
  if (!parentCommentUuid || !isThreadPlace(target)) {
    return { target, sharesThread: false };
  }
  const thread = await threadOf(target, userId);
  const { comments } = dbSchema;
  const [parent] = await db
    .select({ entityType: comments.entityType, entityId: comments.entityId })
    .from(comments)
    .where(and(eq(comments.uuid, parentCommentUuid), isAtPlace(comments, thread)))
    .limit(1);
  return { target: parent ?? target, sharesThread: thread.length > 1 };
}

/** Under a video a reply answers the comment, never another reply. Neither on a log with one. */
export function requireRoomForReply(isUnderVideo: boolean, parent: { parentCommentId: number | null }) {
  if (isUnderVideo && parent.parentCommentId !== null) {
    throw new GraphQLError('Reply to the comment, not to a reply', { extensions: { code: 'BAD_USER_INPUT' } });
  }
}

/**
 * Holds what is commented on until the comment is written.
 *
 * The checks before this run outside any transaction, and a spray climb can be
 * hard-deleted by its setter (`deleteClimb`, #5960). Without the lock a comment could
 * land after the delete's sweep, orphaned, and notify about a climb that is gone. The
 * same goes for a video and a log. A merge of two boards or gyms either waits for the insert or
 * wins first and refuses the stale id.
 */
export async function holdCommentTarget(
  tx: DbTransaction,
  { entityType, entityId, parentCommentUuid, userId }: CommentTarget & { parentCommentUuid?: string; userId: string },
) {
  if (entityType === 'climb') {
    await lockReferencedClimb(tx, entityId);
  } else if (entityType === 'climb_video') {
    await lockLikeableVideo(tx, entityId, userId);
  } else if (entityType === 'tick') {
    // The account before the log, as in `lockLikeableVideo`.
    await lockAccounts(tx, [userId]);
    await holdLog(tx, entityId);
  } else if (entityType === 'board') {
    if (!(await lockActiveBoardForWrite(tx, { uuid: entityId }))) {
      throw new Error('Content not available');
    }
  } else if (entityType === 'gym') {
    const [gym] = await tx
      .select({ id: dbSchema.gyms.id })
      .from(dbSchema.gyms)
      .where(
        and(eq(dbSchema.gyms.uuid, entityId), isNull(dbSchema.gyms.deletedAt), isNull(dbSchema.gyms.mergedIntoGymId)),
      )
      .for('share')
      .limit(1);
    if (!gym) {
      throw new Error('Content not available');
    }
  }
  if (entityType === 'board' || entityType === 'gym') {
    // Again, now that a merge can no longer change the answer.
    const [visibility] = await tx
      .select({
        allowed: socialEntityPrivacyCondition(sql`${entityType}`, sql`${entityId}`, userId, 'by-reference'),
      })
      .from(sql`(SELECT 1) privacy_check`);
    if (visibility?.allowed !== true) {
      throw new Error('Content not available');
    }
  }
  if (parentCommentUuid) {
    // Whoever deletes the comment waits for its reply, and keeps a place for it.
    const [parent] = await tx
      .select({ id: dbSchema.comments.id })
      .from(dbSchema.comments)
      .where(
        and(
          eq(dbSchema.comments.uuid, parentCommentUuid),
          eq(dbSchema.comments.entityType, entityType),
          eq(dbSchema.comments.entityId, entityId),
          isNull(dbSchema.comments.deletedAt),
          commentPrivacyCondition(userId, dbSchema.comments, { entityType, entityId }),
        ),
      )
      .for('share')
      .limit(1);
    if (!parent) {
      throw new Error('Parent comment not found');
    }
  }
}
