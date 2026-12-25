import { sql, type SQL } from 'drizzle-orm';
import { feedItems } from '@boardsesh/db/schema';

/**
 * Rows fanned out before a climb was hidden by the community still sit in
 * feed_items; every tick / climb / proposal row carries the climb's uuid in
 * its metadata, so exclude them at read time instead of purging (an unhide
 * brings them straight back). Rows without a climb pass through.
 */
export const climbNotHiddenCondition = (): SQL => sql`NOT EXISTS (
  SELECT 1 FROM board_climbs hidden_climb
  WHERE hidden_climb.uuid = ${feedItems.metadata}->>'climbUuid'
    AND hidden_climb.is_hidden = true
)`;

/**
 * A row about a comment holds its words. `removeComment` takes the row away, but not one
 * from before it did that, and not one that was written in the same moment.
 */
export const commentNotDeletedCondition = (): SQL => sql`NOT EXISTS (
  SELECT 1 FROM comments deleted_comment
  WHERE ${feedItems.entityType} = 'comment'
    AND deleted_comment.uuid = ${feedItems.entityId}
    AND deleted_comment.deleted_at IS NOT NULL
)`;
