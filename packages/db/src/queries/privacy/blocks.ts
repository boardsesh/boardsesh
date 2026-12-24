import { sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import type { ViewerId } from './viewer';

/**
 * Neither the viewer nor the climber in `userIdColumn` blocks the other
 * (docs/product/blocking.md). One `user_blocks` row hides both from each other,
 * so this reads the table from both ends.
 *
 * The array names no outer column, so PostgreSQL builds it once per statement
 * (two index probes) and compares each row with it: for the viewer who blocks
 * nobody, that is one comparison with an empty array. Written as an `EXISTS` on
 * each row instead, a feed would pay two probes per row. A signed-out reader
 * blocks nobody and is blocked by nobody, so they never touch the table.
 *
 * Never NULL: a row with no user (an imported beta link) is not blocked.
 */
export function notBlockedCondition(userIdColumn: SQLWrapper, viewerId: ViewerId): SQL<boolean> {
  if (!viewerId) {
    return sql<boolean>`true`;
  }
  return sql<boolean>`((${userIdColumn} <> ALL (${blockedUserIdsArray(viewerId)})) IS NOT FALSE)`;
}

/**
 * The other side of `notBlockedCondition`: rows of the climbers it hides. For
 * looking such rows up, since `<> ALL` cannot use an index and `= ANY` can.
 */
export function blockedWithViewerCondition(userIdColumn: SQLWrapper, viewerId: string): SQL<boolean> {
  return sql<boolean>`(${userIdColumn} = ANY (${blockedUserIdsArray(viewerId)}))`;
}

/** Everyone the viewer blocks and everyone who blocks the viewer, as a text array. */
function blockedUserIdsArray(viewerId: string): SQL {
  return sql`ARRAY(
    SELECT viewer_blocks.blocked_id FROM user_blocks viewer_blocks WHERE viewer_blocks.blocker_id = ${viewerId}
    UNION ALL
    SELECT blocks_viewer.blocker_id FROM user_blocks blocks_viewer WHERE blocks_viewer.blocked_id = ${viewerId})`;
}

/** Whether either of two climbers blocks the other: one pair, not a page of rows. */
export function blockedPairCondition(firstUserId: SQLWrapper, secondUserId: SQLWrapper): SQL<boolean> {
  return sql<boolean>`(EXISTS (SELECT 1 FROM user_blocks pair_block
      WHERE pair_block.blocker_id = ${firstUserId} AND pair_block.blocked_id = ${secondUserId})
    OR EXISTS (SELECT 1 FROM user_blocks pair_blocked_by
      WHERE pair_blocked_by.blocker_id = ${secondUserId} AND pair_blocked_by.blocked_id = ${firstUserId}))`;
}
