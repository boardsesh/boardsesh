import { sql } from 'drizzle-orm';
import { entityOwnerCondition } from '@boardsesh/db/queries';
import { comments } from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { transactionWithAfterCommit } from '../../../db/after-commit';
import { logger } from '../../../utils/logger';
import { notFound } from '../privacy/errors';
import { applyRateLimit, requireAuthenticated, validateInput } from '../shared/helpers';
import { removeComment } from '../social/comment-removal';
import { CommentUuidSchema } from './input';

export const climbVideoCommentMutations = {
  // Off their video or off their log: the two show the same comments. No switch and nothing
  // about the state of the video, because somebody can always take a comment off what is theirs.
  removeCommentFromClimbVideo: async (_: unknown, args: { commentUuid: string }, ctx: ConnectionContext) => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 30, 'climb-video-comment-removal');
    const commentUuid = validateInput(CommentUuidSchema, args.commentUuid, 'commentUuid');
    // One answer for a comment that is somewhere else and one that never was.
    const isOnTheirs = sql`${comments.entityType} IN ('climb_video', 'tick')
      AND ${entityOwnerCondition(comments.entityType, comments.entityId, ctx.userId)}`;
    const wasThere = await transactionWithAfterCommit((tx) => removeComment(tx, commentUuid, isOnTheirs));
    if (!wasThere) {
      notFound();
    }
    logger.info('[HostedBeta] Comment taken off a video or a log by its climber', { commentUuid });
    return true;
  },
};
