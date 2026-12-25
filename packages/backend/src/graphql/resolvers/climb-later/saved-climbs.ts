import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { boardClimbAliases, userClimbLater, userFavorites } from '@boardsesh/db/schema';
import {
  climbReferenceReadableCondition,
  resolvedAliasUuid,
  sprayReferenceVisibilityCondition,
} from '@boardsesh/db/queries';

// Climb later is the climber's favourites (docs/product/climb-later.md). This is
// the one place that says which climbs are on the list, which of them are sent,
// and which stored rows stand for one climb.

/** The pool or an open transaction. */
type SaveDb = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

/**
 * The canonical climb of `climbUuid` on `boardType`, or `climbUuid` itself. A
 * MoonBoard chain is followed to its end, and one that never ends has no
 * canonical climb. The same answer as the join in `climbLaterListSql`.
 */
const canonicalClimbUuidSql = (boardType: SQL, climbUuid: SQL) => sql`COALESCE((
  SELECT ${resolvedAliasUuid} FROM ${boardClimbAliases}
  WHERE ${boardClimbAliases.boardType} = ${boardType} AND ${boardClimbAliases.aliasUuid} = ${climbUuid}
), ${climbUuid})`;

const favoriteColumns = { boardType: sql`${userFavorites.boardName}`, climbUuid: sql`${userFavorites.climbUuid}` };
const oldSaveColumns = { boardType: sql`${userClimbLater.boardType}`, climbUuid: sql`${userClimbLater.climbUuid}` };

/** Matches a stored row of one climb: under its own uuid or any duplicate's. */
const standsForClimb = ({ boardType, climbUuid }: { boardType: SQL; climbUuid: SQL }, wantedUuid: string) =>
  sql`${canonicalClimbUuidSql(boardType, climbUuid)} = ${canonicalClimbUuidSql(boardType, sql`${wantedUuid}::text`)}`;

/**
 * Takes one climb off a climber's list: every angle it was hearted at and every
 * duplicate of it, each row leaving a tombstone for the phones that hold it.
 *
 * The climb's row in `user_climb_later`, the store before favourites, goes too.
 * Migration 0410 copies that table, and could be run again: a climb taken off
 * must not come back from there.
 */
export async function deleteSavedClimb(database: SaveDb, userId: string, climbUuid: string): Promise<void> {
  await database
    .delete(userFavorites)
    .where(and(eq(userFavorites.userId, userId), standsForClimb(favoriteColumns, climbUuid)));
  await database
    .delete(userClimbLater)
    .where(and(eq(userClimbLater.userId, userId), standsForClimb(oldSaveColumns, climbUuid)));
}

/**
 * A climber's Climb later list as a SELECT of `(board_type, climb_uuid, angle,
 * saved_at, stored_uuids)`, unordered: every climb they hearted and can still read. A climb
 * they sent stays on it.
 *
 * `climb_uuid` is the canonical climb. Favourites are stored under the uuid the
 * client sent, which can be a duplicate's, and one climb can have a row for each
 * angle it was hearted at before favourites became one per climb. All of them are
 * one entry: the newest row's time and angle. An angle of 0 is what a favourite
 * stores when nobody knew the angle, so it reads as none. `stored_uuids` are the
 * uuids behind the entry, one for each row.
 *
 * Always read for the climber themselves. The list is private, and every caller
 * checks that before it gets here, so `userId` is also the viewer of the draft
 * and spray-wall rules.
 */
export function climbLaterListSql(userId: string, boardType?: string): SQL {
  const boardFilter = boardType ? sql`AND ${eq(userFavorites.boardName, boardType)}` : sql``;
  const saved = { boardType: sql`saved.board_type`, climbUuid: sql`saved.climb_uuid` };

  return sql`
    SELECT saved.board_type, saved.climb_uuid, NULLIF(saved.angle, 0) AS angle, saved.saved_at,
      saved.stored_uuids
    FROM (
      SELECT DISTINCT ON (folded.board_type, folded.climb_uuid) folded.*,
        array_agg(folded.stored_uuid) OVER (PARTITION BY folded.board_type, folded.climb_uuid) AS stored_uuids
      FROM (
        SELECT ${userFavorites.boardName} AS board_type,
          COALESCE(${resolvedAliasUuid}, ${userFavorites.climbUuid}) AS climb_uuid,
          ${userFavorites.climbUuid} AS stored_uuid, ${userFavorites.angle} AS angle,
          ${userFavorites.createdAt} AS saved_at
        FROM ${userFavorites}
        LEFT JOIN board_climb_aliases
          ON board_climb_aliases.board_type = ${userFavorites.boardName}
          AND board_climb_aliases.alias_uuid = ${userFavorites.climbUuid}
        WHERE ${eq(userFavorites.userId, userId)} ${boardFilter}
      ) folded
      -- The phone folds its own rows in this order too, and knows no row id.
      ORDER BY folded.board_type, folded.climb_uuid,
        date_trunc('milliseconds', folded.saved_at) DESC, folded.stored_uuid COLLATE "C", folded.angle DESC
    ) saved
    -- Also drops a climb that no longer exists, on a spray wall or anywhere else.
    WHERE ${climbReferenceReadableCondition(saved, userId)}
      AND ${sprayReferenceVisibilityCondition(saved, userId)}`;
}

/**
 * THE SENT RULE, as a condition on a row of `climbLaterListSql`: the climber has a
 * flash or send of the climb in their logbook, at any angle, at any time, under
 * any duplicate's uuid. When they saved the climb plays no part.
 *
 * The phone runs the same rule over its own ticks. Change both, and
 * docs/product/climb-later.md, together.
 */
export function isSentCondition(rowsAlias: string, userId: string): SQL {
  const rows = sql.identifier(rowsAlias);
  return sql`(${rows}.board_type, ${rows}.climb_uuid) IN (
    SELECT ticks.board_type, COALESCE(${resolvedAliasUuid}, ticks.climb_uuid)
    FROM boardsesh_ticks ticks
    LEFT JOIN board_climb_aliases
      ON board_climb_aliases.board_type = ticks.board_type
      AND board_climb_aliases.alias_uuid = ticks.climb_uuid
    WHERE ticks.user_id = ${userId} AND ticks.status IN ('flash', 'send')
  )`;
}

/**
 * Clears the list, or only its sent climbs: one statement that deletes the rows of
 * every climb on the list saved at or before `savedBefore`, and answers with the
 * climbs it took off. The rows of a climb the list hides (somebody's private wall,
 * a climb that is gone) stay, since no confirm counted them. A climb whose newest
 * row is later than `savedBefore` stays whole.
 *
 * `savedBefore` is UTC and ends in Z, like the column, which holds no zone.
 */
export function clearSavedClimbsSql(
  userId: string,
  { savedBefore, onlySent }: { savedBefore: string; onlySent: boolean },
): SQL {
  const sentOnly = onlySent ? sql`AND ${isSentCondition('entries', userId)}` : sql``;
  const { boardType, climbUuid } = favoriteColumns;
  return sql`
    WITH going AS MATERIALIZED (
      SELECT entries.board_type, entries.climb_uuid
      FROM (${climbLaterListSql(userId)}) entries
      WHERE entries.saved_at <= ${savedBefore}::timestamp ${sentOnly}
    ),
    gone AS (
      DELETE FROM ${userFavorites} WHERE ${eq(userFavorites.userId, userId)}
        AND (${boardType}, ${canonicalClimbUuidSql(boardType, climbUuid)}) IN (SELECT * FROM going)
    ),
    gone_old_saves AS (
      DELETE FROM ${userClimbLater} WHERE ${eq(userClimbLater.userId, userId)}
        AND (${oldSaveColumns.boardType}, ${canonicalClimbUuidSql(oldSaveColumns.boardType, oldSaveColumns.climbUuid)})
          IN (SELECT * FROM going)
    )
    SELECT board_type, climb_uuid FROM going`;
}

/**
 * Newest first, to the millisecond a client reads. The row key breaks a tie, so
 * OFFSET paging neither repeats nor skips a climb: a MoonBoard import writes
 * hundreds of favourites at once. "C" is the order SQLite sorts the same tie in.
 */
export function climbLaterOrder(rowsAlias: string): SQL {
  const rows = sql.identifier(rowsAlias);
  return sql`date_trunc('milliseconds', ${rows}.saved_at) DESC, ${rows}.board_type, ${rows}.climb_uuid COLLATE "C"`;
}

/**
 * A save time as clients read it, the form of JavaScript's `toISOString`. Postgres
 * drops trailing zeros from its own text ('12:00:00.12'), and a phone compares
 * these as strings.
 */
export function savedAtIsoSql(savedAt: SQL): SQL {
  return sql`to_char(${savedAt}, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
}

/**
 * What `syncFavorites` sends for a row, with the climb the list shows for it when
 * that is another one: a phone cannot work out a duplicate by itself. It is worked
 * out when the row is pulled. A duplicate linked or moved later does not send the
 * row again: see "Duplicates of a climb" in docs/product/climb-later.md.
 */
export const syncFavoriteColumns = sql`board_name, climb_uuid, angle, user_id, created_at, updated_at,
  NULLIF(${canonicalClimbUuidSql(favoriteColumns.boardType, favoriteColumns.climbUuid)}, climb_uuid) AS canonical_climb_uuid`;

/** The same for `syncClimbLater`, which only test builds from before the change pull. */
export const syncClimbLaterColumns = sql`board_type, climb_uuid, angle, is_mirror,
  ${savedAtIsoSql(sql`saved_at`)} AS saved_at, user_id, created_at, updated_at,
  NULLIF(${canonicalClimbUuidSql(oldSaveColumns.boardType, oldSaveColumns.climbUuid)}, climb_uuid) AS canonical_climb_uuid`;
