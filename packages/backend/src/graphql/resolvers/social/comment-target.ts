import { and, eq, isNull, sql } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import * as dbSchema from '@boardsesh/db/schema';
import type { ConnectionContext, SocialEntityType } from '@boardsesh/shared-schema';
import type { DbTransaction } from '../../../db/after-commit';
import { db } from '../../../db/client';
import { lockActiveBoardForWrite } from '../../../services/board-reference-lock';
import { likeableVideoQuery, lockLikeableVideo } from '../../../services/hosted-beta/likes';
import { lockReferencedClimb } from '../climbs/spray-climb-lock';
import { areCommentsOpen, requireVideoCommenting, viewerOf } from '../climb-videos/access';
import { commentPrivacyCondition, socialEntityPrivacyCondition } from '../shared/activity-privacy';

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
 * Comments on a video have a switch, and close with the video: while it is hidden not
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
  return (await areCommentsOpen(ctx)) && (await likeableVideoQuery(db, entityId, viewerOf(ctx))).length > 0;
}

/** What a kind of item asks of somebody before they comment on it at all. */
export async function requireCommenting(ctx: ConnectionContext, item: CommentTarget, userId: string) {
  if (item.entityType === 'climb_video') {
    await requireVideoCommenting(ctx, userId);
  }
  if (await isCommentOnVideo(item)) {
    throw new Error('Content not available');
  }
}

/** Under a video a reply answers the comment, never another reply. */
export function requireRoomForReply(entityType: SocialEntityType, parent: { parentCommentId: number | null }) {
  if (entityType === 'climb_video' && parent.parentCommentId !== null) {
    throw new GraphQLError('Reply to the comment, not to a reply', { extensions: { code: 'BAD_USER_INPUT' } });
  }
}

/**
 * Holds what is commented on until the comment is written.
 *
 * The checks before this run outside any transaction, and a spray climb can be
 * hard-deleted by its setter (`deleteClimb`, #5960). Without the lock a comment could
 * land after the delete's sweep, orphaned, and notify about a climb that is gone. The
 * same goes for a video. A merge of two boards or gyms either waits for the insert or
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
