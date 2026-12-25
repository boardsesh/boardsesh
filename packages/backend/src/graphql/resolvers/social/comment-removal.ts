import { and, count, eq, or, type SQL } from 'drizzle-orm';
import { comments, feedItems, notifications, voteCounts, votes } from '@boardsesh/db/schema';
import { afterCommit, type DbTransaction } from '../../../db/after-commit';
import { pubsub } from '../../../pubsub/index';

/**
 * Takes a comment away, for whoever may do that: its author, or somebody named by
 * `allowed`. False when there is no such comment, true also when it was gone already.
 *
 * With replies under it the row stays as an empty place in the thread, and the replies
 * with it. Without any it goes. Its text also leaves the inboxes and the feeds, which
 * read it from the row.
 */
export async function removeComment(tx: DbTransaction, commentUuid: string, allowed: SQL): Promise<boolean> {
  // Held until the end, so no reply can come in between counting them and deleting.
  // Whatever deletes a whole thread holds its comments before the notices too.
  const [comment] = await tx
    .select()
    .from(comments)
    .where(and(eq(comments.uuid, commentUuid), allowed))
    .for('update');
  if (!comment) {
    return false;
  }
  if (comment.deletedAt) {
    return true;
  }
  const isAboutIt = (table: typeof votes | typeof voteCounts | typeof notifications | typeof feedItems) =>
    and(eq(table.entityType, 'comment'), eq(table.entityId, commentUuid));
  // `comment_id` is emptied when its comment goes, so the notices go first.
  await tx.delete(notifications).where(or(isAboutIt(notifications), eq(notifications.commentId, comment.id)));
  await tx.delete(feedItems).where(isAboutIt(feedItems));
  const [{ replies }] = await tx
    .select({ replies: count() })
    .from(comments)
    .where(eq(comments.parentCommentId, comment.id));
  if (replies > 0) {
    await tx.update(comments).set({ deletedAt: new Date() }).where(eq(comments.id, comment.id));
  } else {
    // The counts after the votes, because deleting a vote writes its count.
    await tx.delete(votes).where(isAboutIt(votes));
    await tx.delete(voteCounts).where(isAboutIt(voteCounts));
    await tx.delete(comments).where(eq(comments.id, comment.id));
  }
  const { userId: authorUserId, parentCommentId, entityType, entityId } = comment;
  afterCommit(tx, () =>
    pubsub.publishCommentEvent(`${entityType}:${entityId}`, {
      __typename: 'CommentDeleted',
      authorUserId,
      parentCommentId,
      commentUuid,
      entityType,
      entityId,
    }),
  );
  return true;
}
