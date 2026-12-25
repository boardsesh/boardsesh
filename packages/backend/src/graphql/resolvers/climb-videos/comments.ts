import { and, eq, exists, isNull, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { entityOwnerCondition } from '@boardsesh/db/queries';
import { comments, type HostedBetaRow } from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { transactionWithAfterCommit } from '../../../db/after-commit';
import { db } from '../../../db/client';
import { commentsSwitch } from '../../../services/hosted-beta/switches';
import { logger } from '../../../utils/logger';
import { notFound } from '../privacy/errors';
import { countComments } from '../shared/comment-counts';
import { commentPrivacyCondition } from '../shared/comment-privacy';
import { applyRateLimit, requireAuthenticated, validateInput } from '../shared/helpers';
import { removeComment } from '../social/comment-removal';
import { CommentUuidSchema } from './input';

type VideoInList = { video: Pick<HostedBetaRow, 'id' | 'hiddenAt'>; isWatchable: boolean };

/** A thread has no place for a reply whose comment went with somebody's account. */
function hasPlaceInThread(): SQL {
  const parent = alias(comments, 'answered_comment');
  const isAnswered = db.select({ id: parent.id }).from(parent).where(eq(parent.id, comments.parentCommentId));
  return or(isNull(comments.parentCommentId), exists(isAnswered))!;
}

/**
 * How many comments this viewer finds under each of these videos, replies too, in one
 * query for all of them. None under a video whose thread is closed to them.
 */
export async function countVideoComments(rows: VideoInList[], viewerId: string | null): Promise<Map<string, number>> {
  const open = rows.filter(({ video, isWatchable }) => isWatchable && !video.hiddenAt).map(({ video }) => video.id);
  if (open.length === 0 || !(await commentsSwitch.isOnFor(viewerId))) {
    return new Map();
  }
  return countComments('climb_video', open, and(commentPrivacyCondition(viewerId), hasPlaceInThread())!);
}

export const climbVideoCommentMutations = {
  // No switch and nothing about the state of the video: somebody can always take a
  // comment off what is theirs.
  removeCommentFromClimbVideo: async (_: unknown, args: { commentUuid: string }, ctx: ConnectionContext) => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 30, 'climb-video-comment-removal');
    const commentUuid = validateInput(CommentUuidSchema, args.commentUuid, 'commentUuid');
    // One answer for a comment that is somewhere else and one that never was.
    const isOnOwnVideo = sql`${comments.entityType} = 'climb_video'
      AND ${entityOwnerCondition(comments.entityType, comments.entityId, ctx.userId)}`;
    const wasThere = await transactionWithAfterCommit((tx) => removeComment(tx, commentUuid, isOnOwnVideo));
    if (!wasThere) {
      notFound();
    }
    logger.info('[HostedBeta] Comment taken off a video by its climber', { commentUuid });
    return true;
  },
};
