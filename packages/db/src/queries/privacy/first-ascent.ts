import { Column, eq, getTableName, is, or, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { approvedFollowerCondition, contentVisibilityCondition } from './account';
import type { ViewerId } from './viewer';

type FirstAscentStats = {
  boardType: SQLWrapper;
  climbUuid: SQLWrapper;
  angle: SQLWrapper;
  /** The stored `fa_username`, or `fa_at`: what a manufacturer-authored climb shows. */
  stored: SQLWrapper;
};

/**
 * One half of the first-ascent projection. The name and the date are twin
 * correlated subqueries with the same WHERE, ORDER BY and LIMIT, so both come
 * from the same tick, the earliest send eligible for this viewer.
 */
function privateSafeFirstAscentField(
  stats: FirstAscentStats,
  viewerId: ViewerId,
  field: 'name' | 'at',
): SQL<string | null> {
  // Drizzle strips Column table qualifiers inside a single-table SELECT list.
  // These columns are correlated into nested queries, so keep their scope.
  const qualify = (column: SQLWrapper): SQLWrapper =>
    is(column, Column) ? sql`${sql.identifier(getTableName(column.table))}.${sql.identifier(column.name)}` : column;
  const correlated = {
    boardType: qualify(stats.boardType),
    climbUuid: qualify(stats.climbUuid),
    angle: qualify(stats.angle),
    stored: qualify(stats.stored),
  };
  // Credit is visible across the catalogue. Outside the author's own
  // audience it requires a note by a public account on that exact send.
  const author = sql`privacy_fa_tick.user_id`;
  const tickVisible = contentVisibilityCondition('tick', sql`privacy_fa_tick.uuid`, author, viewerId);
  const discoverable = or(
    viewerId ? eq(author, viewerId) : undefined,
    approvedFollowerCondition(author, viewerId),
    sql`(privacy_fa_profile.is_private IS NOT TRUE AND privacy_fa_tick.comment ~ '\\S')`,
  );
  const picked =
    field === 'name'
      ? sql`COALESCE(privacy_fa_profile.display_name, privacy_fa_user.name)`
      : sql`privacy_fa_tick.climbed_at`;
  // Never expose the stored Boardsesh FA: it can outlive a deleted tick,
  // account restriction or profile rename while asynchronous recomputation runs,
  // and the stored date is the earliest send of ANY visibility, so pairing it
  // with a fallback name would date a send the viewer cannot see.
  // `is_boardsesh_authored` is kept for this test alone: account deletion
  // stamps it before the author reference is cleared, so a climb whose author
  // left still has its credit recomputed from ticks instead of trusting a
  // stored name that may be the deleted account's.
  return sql<string | null>`CASE WHEN EXISTS (
    SELECT 1 FROM board_climbs privacy_fa_owned WHERE privacy_fa_owned.board_type = ${correlated.boardType}
      AND privacy_fa_owned.uuid = ${correlated.climbUuid}
      AND (privacy_fa_owned.user_id IS NOT NULL OR privacy_fa_owned.is_boardsesh_authored)
  ) THEN (
    SELECT ${picked}
    FROM boardsesh_ticks privacy_fa_tick
    JOIN users privacy_fa_user ON privacy_fa_user.id = privacy_fa_tick.user_id
    LEFT JOIN user_profiles privacy_fa_profile ON privacy_fa_profile.user_id = privacy_fa_tick.user_id
    WHERE privacy_fa_tick.board_type = ${correlated.boardType} AND privacy_fa_tick.climb_uuid = ${correlated.climbUuid}
      AND privacy_fa_tick.angle = ${correlated.angle} AND privacy_fa_tick.status IN ('flash', 'send')
      AND privacy_fa_tick.kilter_detached_at IS NULL
      AND ${tickVisible} AND ${discoverable}
    ORDER BY privacy_fa_tick.climbed_at ASC, privacy_fa_tick.id ASC LIMIT 1
  ) ELSE ${correlated.stored} END`;
}

/**
 * First-ascent names are a tick projection, not a climb rule: public numeric
 * aggregates keep private ticks, but a send is only credited by name to a
 * viewer who may read and discover that tick. A hidden first send passes
 * the credit to the next eligible one. Pair it with {@link privateSafeFirstAscentAt},
 * never with the stored `fa_at`.
 */
export function privateSafeFirstAscentName(
  stats: { boardType: SQLWrapper; climbUuid: SQLWrapper; angle: SQLWrapper; username: SQLWrapper },
  viewerId: ViewerId,
): SQL<string | null> {
  return privateSafeFirstAscentField({ ...stats, stored: stats.username }, viewerId, 'name');
}

/**
 * The date of the send {@link privateSafeFirstAscentName} credits: the same
 * picked tick, so the name and the date always describe one send. A
 * manufacturer-authored climb keeps its stored `fa_at`, like its stored name.
 */
export function privateSafeFirstAscentAt(
  stats: { boardType: SQLWrapper; climbUuid: SQLWrapper; angle: SQLWrapper; at: SQLWrapper },
  viewerId: ViewerId,
): SQL<string | null> {
  return privateSafeFirstAscentField({ ...stats, stored: stats.at }, viewerId, 'at');
}
