import { sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import * as schema from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import { contentVisibilityCondition, entityOwnerCondition, notBlockedCondition } from '../../../services/privacy';

/**
 * Who may read a comment. Re-exported from `activity-privacy.ts`, which is
 * where readers import it from.
 */

/** The one item (tick, climb, session, ...) a statement reads comments on. */
export type CommentThreadItem = { entityType: string; entityId: string };

type CommentPrivacyColumns = {
  uuid: SQLWrapper;
  userId: SQLWrapper;
  parentCommentId: SQLWrapper;
  entityType: SQLWrapper;
  entityId: SQLWrapper;
};

/**
 * A comment is its author's activity, read through its own audience and the
 * audience of every ancestor above it: a public reply never widens a private
 * ancestor. Three exemptions sit on top:
 *
 * - The owner of the commented item (`entityOwnerCondition`) reads every comment
 *   on it, whoever wrote it.
 * - Whoever replied in a thread reads every ancestor of their reply: the
 *   viewer's own comments are walked up to their roots once per statement, and
 *   any comment on those paths is readable to them.
 * - An ancestor row that no longer exists is readable. Deleting an account
 *   cascades its comments, and that must not orphan the replies under them.
 *
 * None of them reaches across a block: a comment by someone the viewer blocks,
 * or who blocks the viewer, is hidden on the viewer's own items and threads
 * too, and what others replied under it goes with it, as under a private one.
 *
 * Pass `item` whenever the statement reads comments on one known item. A
 * comment and its ancestors always share their item, so the walk then starts
 * from the viewer's comments on that item only, and its cost follows the
 * thread instead of how many replies the viewer has written site-wide. Without
 * it (feeds, inboxes, a comment reached by uuid alone) the walk covers every
 * comment the viewer wrote.
 *
 * Structure still fails closed for everyone: the chain must end at a root or a
 * missing row within 32 ancestors, so a cycle or an over-deep chain never reads.
 */
export function commentPrivacyCondition(
  viewerId: string | null | undefined,
  comment: CommentPrivacyColumns = schema.comments,
  item?: CommentThreadItem,
): SQL {
  const ownComment = viewerId ? sql`COALESCE(${comment.userId} = ${viewerId}, false)` : sql`false`;
  // Bound constants, never the outer row: the walk stays uncorrelated.
  const viewerCommentsOnItem = item
    ? sql` AND privacy_mine.entity_type = ${item.entityType} AND privacy_mine.entity_id = ${item.entityId}`
    : sql``;
  // Every comment above one the viewer wrote, walked up with the same
  // 32-ancestor cap as `privacy_ancestors` (so a cycle stops too). It names no
  // outer column, so PostgreSQL runs it once per statement and probes the
  // result as a hashed set, instead of walking a thread for every row.
  const viewerThreadUuids = viewerId
    ? sql`(
      WITH RECURSIVE privacy_viewer_thread AS (
        SELECT privacy_replied_to.id, privacy_replied_to.uuid, privacy_replied_to.parent_comment_id, 1 AS depth
        FROM comments privacy_mine JOIN comments privacy_replied_to ON privacy_replied_to.id = privacy_mine.parent_comment_id
        WHERE privacy_mine.user_id = ${viewerId}${viewerCommentsOnItem}
        UNION ALL
        SELECT privacy_above.id, privacy_above.uuid, privacy_above.parent_comment_id, privacy_below.depth + 1
        FROM comments privacy_above JOIN privacy_viewer_thread privacy_below ON privacy_above.id = privacy_below.parent_comment_id
        WHERE privacy_below.depth < 32
      )
      SELECT privacy_viewer_thread.uuid FROM privacy_viewer_thread
    )`
    : null;
  const inViewerThread = (uuid: SQLWrapper): SQL =>
    viewerThreadUuids ? sql`${uuid} IN ${viewerThreadUuids}` : sql`false`;
  const readable = (uuid: SQLWrapper, userId: SQLWrapper): SQL =>
    sql`(${contentVisibilityCondition('comment', uuid, userId, viewerId)} OR (${inViewerThread(uuid)} AND ${notBlockedCondition(userId, viewerId)}))`;
  return sql`(
    WITH RECURSIVE privacy_ancestors AS (
      SELECT privacy_parent_seed.id, privacy_parent_seed.uuid, privacy_parent_seed.user_id, privacy_parent_seed.parent_comment_id, 1 AS depth FROM comments privacy_parent_seed WHERE privacy_parent_seed.id = ${comment.parentCommentId}
      UNION ALL
      SELECT parent.id, parent.uuid, parent.user_id, parent.parent_comment_id, child.depth + 1
      FROM comments parent JOIN privacy_ancestors child ON parent.id = child.parent_comment_id
      WHERE child.depth < 32
    )
    SELECT (
      ${comment.parentCommentId} IS NULL
      OR NOT EXISTS (SELECT 1 FROM comments privacy_gone_parent WHERE privacy_gone_parent.id = ${comment.parentCommentId})
      OR EXISTS (
        SELECT 1 FROM privacy_ancestors privacy_chain_end
        WHERE privacy_chain_end.parent_comment_id IS NULL
          OR (privacy_chain_end.depth < 32 AND NOT EXISTS (
            SELECT 1 FROM comments privacy_gone_ancestor WHERE privacy_gone_ancestor.id = privacy_chain_end.parent_comment_id
          ))
      )
    ) AND (
      (${entityOwnerCondition(comment.entityType, comment.entityId, viewerId)} AND ${notBlockedCondition(comment.userId, viewerId)})
      OR (
        ${readable(comment.uuid, comment.userId)}
        AND (${ownComment} OR NOT EXISTS (
          SELECT 1 FROM privacy_ancestors ancestor WHERE NOT ${readable(sql`ancestor.uuid`, sql`ancestor.user_id`)}
        ))
      )
    )
  )`;
}

/** A hard-deleted comment's tombstone, checked as if the row still existed. */
export async function canReadDeletedComment(
  deleted: {
    commentUuid: string;
    authorUserId: string;
    parentCommentId: number | null;
    entityType: string;
    entityId: string;
  },
  viewerId: string | null | undefined,
): Promise<boolean> {
  const [result] = await db
    .select({
      allowed: commentPrivacyCondition(
        viewerId,
        {
          uuid: sql`${deleted.commentUuid}::text`,
          userId: sql`${deleted.authorUserId}::text`,
          parentCommentId: sql`${deleted.parentCommentId}::bigint`,
          entityType: sql`${deleted.entityType}::text`,
          entityId: sql`${deleted.entityId}::text`,
        },
        { entityType: deleted.entityType, entityId: deleted.entityId },
      ),
    })
    .from(sql`(SELECT 1) privacy_deleted_comment`);
  return result?.allowed === true;
}
