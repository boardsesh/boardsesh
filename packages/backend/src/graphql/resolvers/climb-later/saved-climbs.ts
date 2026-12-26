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

// Separate advisory-lock namespace ("FAVS").
const SAVED_CLIMBS_LOCK_NAMESPACE = 0x46415653;

/**
 * One writer at a time for a climber's list, until the transaction ends, across
 * every backend instance. A removal and a clear both delete a climb's rows at each
 * angle and under each duplicate, and would otherwise lock them in different orders
 * and wait for each other. It also keeps two saves of one climb apart where the
 * database has no unique (user_id, climb_uuid) index yet. A hash collision only
 * makes one climber wait for another.
 *
 * A statement of its own: what comes after it then sees what the last writer did.
 */
export async function lockSavedClimbs(database: Pick<SaveDb, 'execute'>, userId: string): Promise<void> {
  await database.execute(sql`SELECT pg_advisory_xact_lock(${SAVED_CLIMBS_LOCK_NAMESPACE}, hashtext(${userId}))`);
}

/** Matches a stored row of one climb: under its own uuid or any duplicate's. */
const standsForClimb = ({ boardType, climbUuid }: { boardType: SQL; climbUuid: SQL }, wantedUuid: string) =>
  sql`${canonicalClimbUuidSql(boardType, climbUuid)} = ${canonicalClimbUuidSql(boardType, sql`${wantedUuid}::text`)}`;

/**
 * Takes one climb off a climber's list: every angle it was hearted at and every
 * duplicate of it, each row leaving a tombstone for the phones that hold it.
 *
 * The climb's row in `user_climb_later`, the store before favourites, goes too.
 * Migration 0411 copies that table, and could be run again: a climb taken off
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
 * saved_at, stored_uuids, stored_ids)`, unordered: every climb they hearted and can
 * still read. A climb they sent stays on it.
 *
 * `climb_uuid` is the canonical climb. Favourites are stored under the uuid the
 * client sent, which can be a duplicate's, and one climb can have a row for each
 * angle it was hearted at before favourites became one per climb. All of them are
 * one entry: the newest row's time and angle. An angle of 0 is what a favourite
 * stores when nobody knew the angle, so it reads as none. `stored_uuids` and
 * `stored_ids` are the uuids and the ids of the rows behind the entry.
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
      saved.stored_uuids, saved.stored_ids
    FROM (
      SELECT DISTINCT ON (folded.board_type, folded.climb_uuid) folded.*,
        array_agg(folded.stored_uuid) OVER same_climb AS stored_uuids,
        array_agg(folded.id) OVER same_climb AS stored_ids
      FROM (
        SELECT ${userFavorites.id} AS id, ${userFavorites.boardName} AS board_type,
          COALESCE(${resolvedAliasUuid}, ${userFavorites.climbUuid}) AS climb_uuid,
          ${userFavorites.climbUuid} AS stored_uuid, ${userFavorites.angle} AS angle,
          ${userFavorites.createdAt} AS saved_at
        FROM ${userFavorites}
        LEFT JOIN board_climb_aliases
          ON board_climb_aliases.board_type = ${userFavorites.boardName}
          AND board_climb_aliases.alias_uuid = ${userFavorites.climbUuid}
        WHERE ${eq(userFavorites.userId, userId)} ${boardFilter}
      ) folded
      WINDOW same_climb AS (PARTITION BY folded.board_type, folded.climb_uuid)
      -- The phone folds its own rows in this order too, and knows no row id.
      ORDER BY folded.board_type, folded.climb_uuid,
        date_trunc('milliseconds', folded.saved_at) DESC, folded.stored_uuid COLLATE "C", folded.angle DESC
    ) saved
    -- Also drops a climb that no longer exists, on a spray wall or anywhere else.
    WHERE ${climbReferenceReadableCondition(saved, userId)}
      AND ${sprayReferenceVisibilityCondition(saved, userId)}`;
}

/**
 * The same list for the apps that call it LIKED_CLIMBS, up to 2.9.1. Its
 * `climb_uuid` is one the climber saved, not the canonical climb: those apps look a
 * row's heart up by exactly that uuid, some of them in their own database, so a
 * canonical climb hearted through a duplicate would show an empty heart, and the
 * first tap would add a second row.
 *
 * Still one row for each climb, because taking a heart off takes all of its rows.
 * A climb saved only under a duplicate that has no climb row of its own is left
 * out, as it always was there.
 */
export function likedClimbsListSql(userId: string, boardType?: string): SQL {
  const stored = { boardType: sql`entries.board_type`, climbUuid: sql`uuids.climb_uuid` };
  return sql`
    SELECT entries.board_type, stored.climb_uuid, entries.angle, entries.saved_at
    FROM (${climbLaterListSql(userId, boardType)}) entries
    CROSS JOIN LATERAL (
      SELECT uuids.climb_uuid FROM unnest(entries.stored_uuids) AS uuids(climb_uuid)
      WHERE ${climbReferenceReadableCondition(stored, userId)}
      ORDER BY uuids.climb_uuid = entries.climb_uuid DESC, uuids.climb_uuid COLLATE "C"
      LIMIT 1
    ) stored`;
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
 * every climb on the list saved at or before `savedBefore`, and answers with those
 * climbs. When they are more than `atMost` it deletes nothing, and still answers with
 * them, so the caller compares the two. The rows of a climb the list hides (somebody's private wall,
 * a climb that is gone) stay, since no confirm counted them. A climb whose newest
 * row is later than `savedBefore` stays whole.
 *
 * `savedBefore` is UTC and ends in Z, like the column, which holds no zone.
 */
export function clearSavedClimbsSql(
  userId: string,
  { savedBefore, onlySent, atMost }: { savedBefore: string; onlySent: boolean; atMost?: number | null },
): SQL {
  const isWithinCount = atMost == null ? sql`` : sql`AND (SELECT count(*) FROM going) <= ${atMost}`;
  const sentOnly = onlySent ? sql`AND ${isSentCondition('entries', userId)}` : sql``;
  const oldSave = oldSaveColumns;
  // The deletes name rows by id. Joining the favourites to `going` on the canonical
  // climb looked every duplicate up again for each pair of rows when the planner
  // expected only a few: 6 seconds for 2,600 climbs.
  return sql`
    WITH going AS MATERIALIZED (
      SELECT entries.board_type, entries.climb_uuid, entries.stored_uuids, entries.stored_ids
      FROM (${climbLaterListSql(userId)}) entries
      WHERE entries.saved_at <= ${savedBefore}::timestamp ${sentOnly}
    ),
    old_saves AS MATERIALIZED (
      SELECT ${userClimbLater.id} AS id, ${oldSave.boardType} AS board_type,
        ${canonicalClimbUuidSql(oldSave.boardType, oldSave.climbUuid)} AS climb_uuid
      FROM ${userClimbLater} WHERE ${eq(userClimbLater.userId, userId)}
    ),
    gone AS (
      DELETE FROM ${userFavorites} WHERE ${eq(userFavorites.userId, userId)}
        AND ${userFavorites.id} = ANY(ARRAY(SELECT unnest(stored_ids) FROM going))
        ${isWithinCount}
    ),
    gone_old_saves AS (
      DELETE FROM ${userClimbLater} WHERE ${eq(userClimbLater.userId, userId)}
        AND ${userClimbLater.id} = ANY(ARRAY(
          SELECT id FROM old_saves WHERE (board_type, climb_uuid) IN (SELECT board_type, climb_uuid FROM going)
        ))
        ${isWithinCount}
    )
    SELECT board_type, climb_uuid, stored_uuids FROM going`;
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

/** The same for `syncClimbLater`, which test builds from before the change pull. */
export const syncClimbLaterColumns = sql`board_type, climb_uuid, angle, is_mirror,
  ${savedAtIsoSql(sql`saved_at`)} AS saved_at, user_id, created_at, updated_at,
  NULLIF(${canonicalClimbUuidSql(oldSaveColumns.boardType, oldSaveColumns.climbUuid)}, climb_uuid) AS canonical_climb_uuid`;
