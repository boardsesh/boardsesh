import { and, eq, sql, type SQL } from 'drizzle-orm';
import { boardClimbAliases, userClimbLater } from '@boardsesh/db/schema';
import {
  climbReferenceReadableCondition,
  resolvedAliasUuid,
  sprayReferenceVisibilityCondition,
} from '@boardsesh/db/queries';

/**
 * How far before a save a send can sit and still count, for the MoonBoard case
 * below. The tick scan starts this long before the oldest save.
 */
const NOON_IMPORT_WINDOW = sql`interval '24 hours'`;

/**
 * THE SEND RULE. True when a flash or send takes a saved climb off the list.
 *
 * The phone runs the same rule over its own copy of the ticks. Change both, and
 * docs/product/climb-later.md, together.
 *
 *  1. The climber climbed it after saving it: `climbed_at > saved_at`.
 *  2. Or it is a MoonBoard send imported after the save. A MoonBoard import knows
 *     the day and not the hour, and stores 12:00:00 UTC for all of them, so a
 *     climb saved at three and sent at five reads as sent before it was saved.
 *     A send at exactly noon, written after the save and no more than 24 hours
 *     before it, counts. `created_at` keeps out one that was imported already
 *     when the climber saved the climb: they saved it knowing they had sent it.
 *
 * Only (1) covers a send logged by hand for "yesterday", which keeps today's time
 * of day: it takes the climb off only when that lands after the save.
 */
function sendTakesClimbOff(columns: { boardType: SQL; climbedAt: SQL; createdAt: SQL; savedAt: SQL }): SQL {
  const { boardType, climbedAt, createdAt, savedAt } = columns;
  return sql`(
    ${climbedAt} > ${savedAt}
    OR (
      ${boardType} = 'moonboard'
      AND ${climbedAt}::time = TIME '12:00:00'
      AND ${createdAt} > ${savedAt}
      AND ${climbedAt} > ${savedAt} - ${NOON_IMPORT_WINDOW}
    )
  )`;
}

/**
 * The climb the list shows for a row of `user_climb_later`, for a query over that
 * table: the canonical climb of a duplicate, else the row's own uuid. A MoonBoard
 * chain is followed to its end, and one that never ends has no canonical climb.
 * The same answer as the join in `openClimbLaterSql`.
 */
export const savedCanonicalClimbUuid = sql`COALESCE((
  SELECT ${resolvedAliasUuid} FROM ${boardClimbAliases}
  WHERE ${and(
    eq(boardClimbAliases.boardType, userClimbLater.boardType),
    eq(boardClimbAliases.aliasUuid, userClimbLater.climbUuid),
  )}
), ${userClimbLater.climbUuid})`;

/**
 * A climber's open Climb later list as a SELECT of `(board_type, climb_uuid,
 * angle, is_mirror, saved_at)`, unordered: what they saved, minus what they have
 * sent since, minus what they can no longer read. The one place that says which
 * climbs are on the list; the entries, the smart list and its setters all read it.
 *
 * `climb_uuid` is the canonical climb. Saves and ticks are stored under the uuid
 * the client sent, which can be a duplicate's, so both are folded here: two
 * duplicates saved give one entry, the newest save's, and a send logged on either
 * takes it off.
 *
 * Always read for the climber themselves. The list is private, and every caller
 * checks that before it gets here, so `userId` is also the viewer of the draft
 * and spray-wall rules.
 */
export function openClimbLaterSql(userId: string, boardType?: string): SQL {
  const boardFilter = boardType ? sql`AND ${eq(userClimbLater.boardType, boardType)}` : sql``;
  const tickBoardFilter = boardType ? sql`AND ticks.board_type = ${boardType}` : sql``;
  const saved = { boardType: sql`saved.board_type`, climbUuid: sql`saved.climb_uuid` };

  return sql`
    WITH saved AS (
      SELECT DISTINCT ON (folded.board_type, folded.climb_uuid) folded.*
      FROM (
        SELECT ${userClimbLater.id} AS id, ${userClimbLater.boardType} AS board_type,
          COALESCE(${resolvedAliasUuid}, ${userClimbLater.climbUuid}) AS climb_uuid,
          ${userClimbLater.angle} AS angle, ${userClimbLater.isMirror} AS is_mirror,
          ${userClimbLater.savedAt} AS saved_at
        FROM ${userClimbLater}
        LEFT JOIN board_climb_aliases
          ON board_climb_aliases.board_type = ${userClimbLater.boardType}
          AND board_climb_aliases.alias_uuid = ${userClimbLater.climbUuid}
        WHERE ${eq(userClimbLater.userId, userId)} ${boardFilter}
      ) folded
      ORDER BY folded.board_type, folded.climb_uuid, folded.saved_at DESC, folded.id DESC
    ),
    sends AS MATERIALIZED (
      SELECT ticks.board_type, COALESCE(${resolvedAliasUuid}, ticks.climb_uuid) AS climb_uuid,
        ticks.climbed_at, ticks.created_at
      FROM boardsesh_ticks ticks
      LEFT JOIN board_climb_aliases
        ON board_climb_aliases.board_type = ticks.board_type
        AND board_climb_aliases.alias_uuid = ticks.climb_uuid
      WHERE ticks.user_id = ${userId} ${tickBoardFilter}
        AND ticks.status IN ('flash', 'send')
        AND ticks.climbed_at > (SELECT min(saved.saved_at) - ${NOON_IMPORT_WINDOW} FROM saved)
    )
    SELECT saved.board_type, saved.climb_uuid, saved.angle, saved.is_mirror, saved.saved_at
    FROM saved
    WHERE NOT EXISTS (
        SELECT 1 FROM sends
        WHERE sends.board_type = saved.board_type
          AND sends.climb_uuid = saved.climb_uuid
          AND ${sendTakesClimbOff({
            boardType: sql`sends.board_type`,
            climbedAt: sql`sends.climbed_at`,
            createdAt: sql`sends.created_at`,
            savedAt: sql`saved.saved_at`,
          })}
      )
      -- Also drops a climb that no longer exists, on a spray wall or anywhere else.
      AND ${climbReferenceReadableCondition(saved, userId)}
      AND ${sprayReferenceVisibilityCondition(saved, userId)}`;
}

/** Newest save first. The row key breaks a tie, so OFFSET paging neither repeats nor skips a climb. */
export function climbLaterOrder(rowsAlias: string): SQL {
  const rows = sql.identifier(rowsAlias);
  return sql`${rows}.saved_at DESC, ${rows}.board_type, ${rows}.climb_uuid`;
}

/**
 * `saved_at` as clients read it, the form of JavaScript's `toISOString`. Postgres
 * drops trailing zeros from its own text ('12:00:00.12'), and a phone compares
 * these as strings.
 */
export function savedAtIsoSql(savedAt: SQL): SQL {
  return sql`to_char(${savedAt}, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
}

/**
 * What `syncClimbLater` sends for a row of `user_climb_later`. `climb_uuid` is the
 * uuid that was saved, which its tombstone names. `canonical_climb_uuid` is the
 * climb the list shows for it, when that is another one, and null otherwise.
 *
 * It is worked out when the row is pulled. A duplicate linked or moved later does
 * not send the row again: see "Duplicates of a climb" in docs/product/climb-later.md.
 */
export const syncClimbLaterColumns = sql`board_type, climb_uuid, angle, is_mirror,
  ${savedAtIsoSql(sql`saved_at`)} AS saved_at, user_id, created_at, updated_at,
  NULLIF(${savedCanonicalClimbUuid}, climb_uuid) AS canonical_climb_uuid`;
