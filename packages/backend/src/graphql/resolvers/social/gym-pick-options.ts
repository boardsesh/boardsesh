import { and, desc, eq, gte, ilike, lt, sql } from 'drizzle-orm';
import { playlistVisibilityCondition } from '@boardsesh/db/queries';
import * as dbSchema from '@boardsesh/db/schema';
import { escapeLikePattern } from '../../../utils/like-pattern';
import { GYM_INVENTORY_MAX_REFS } from './gym-inventory';
import { pickableOnBoardSql, playlistColumns, viewerPlaylistJoins, type PickBoard } from './gym-picks-read';
import type { GymReportingTransaction } from './gym-reporting';

export const GYM_PICK_OPTIONS_PAGE = 20;
/** Lists one options request reads at most. */
export const GYM_PICK_OPTIONS_SCAN = 100;
/**
 * List rows one options request may probe for a climb that lights, the same
 * bound one save's fit check has. A list that misses the board is probed to its
 * last climb, so this, not the list count, is what a page costs.
 */
export const GYM_PICK_OPTIONS_SCAN_REFS = GYM_INVENTORY_MAX_REFS;

type ScannedList = { id: bigint; refs: number };

/**
 * The oldest list this request may probe, or null when it may read to the end:
 * lists newest first while their climbs fit GYM_PICK_OPTIONS_SCAN_REFS. The
 * newest always counts, so every page moves the cursor. A list over the save's
 * cap costs no climb probe (its size check refuses it first), only two index
 * reads of GYM_INVENTORY_MAX_REFS + 1 entries: the count here and the size check.
 */
export function scanFloor(scanned: ScannedList[]): bigint | null {
  let refs = 0;
  for (const [index, list] of scanned.entries()) {
    refs += list.refs > GYM_INVENTORY_MAX_REFS ? 0 : list.refs;
    if (index > 0 && refs > GYM_PICK_OPTIONS_SCAN_REFS) {
      return scanned[index - 1].id;
    }
  }
  return scanned.length === GYM_PICK_OPTIONS_SCAN ? scanned[scanned.length - 1].id : null;
}

/**
 * One page of lists staff can pick for a board: public, the board's type and
 * layout, newest first, and only those a save would take (`pickableOnBoardSql`).
 * Most lists miss most boards, and a search that matches no list that fits
 * would otherwise probe every list of the board type, so each request reads a
 * bounded slice (`scanFloor`). A page can come back short, even empty, with a
 * cursor: the client keeps reading.
 */
export async function readOptionsPage(
  tx: GymReportingTransaction,
  board: PickBoard,
  viewerId: string,
  request: { cursor?: string | null; search?: string | null },
) {
  const { playlists } = dbSchema;
  // Spelled out: drizzle drops the table name from a column inside a single-table select list.
  const playlistId = sql`${playlists}.${sql.identifier(playlists.id.name)}`;
  const listed = and(
    eq(playlists.boardType, board.boardType),
    sql`(${playlists.layoutId} = ${board.layoutId} OR ${playlists.layoutId} IS NULL)`,
    playlistVisibilityCondition(null),
    playlistVisibilityCondition(viewerId),
    request.cursor ? lt(playlists.id, BigInt(request.cursor)) : undefined,
    request.search ? ilike(playlists.name, `%${escapeLikePattern(request.search)}%`) : undefined,
  );
  // Cheap first: the next lists and their sizes, read from the index alone, without the climb probe.
  const scanned: ScannedList[] = await tx
    .select({
      id: playlists.id,
      refs: sql<number>`(SELECT count(*)::int FROM (SELECT 1 FROM playlist_climbs scan_ref
        WHERE scan_ref.playlist_id = ${playlistId} LIMIT ${GYM_INVENTORY_MAX_REFS + 1}) counted)`,
    })
    .from(playlists)
    .where(listed)
    .orderBy(desc(playlists.id))
    .limit(GYM_PICK_OPTIONS_SCAN);
  if (scanned.length === 0) {
    return { choices: [], nextCursor: null };
  }
  const floor = scanFloor(scanned);
  const joins = viewerPlaylistJoins(viewerId);
  const page = await tx
    .select(playlistColumns())
    .from(playlists)
    .leftJoin(dbSchema.playlistOwnership, joins.ownership)
    .leftJoin(dbSchema.userPlaylistPins, joins.pin)
    .where(
      and(listed, gte(playlists.id, floor ?? scanned[scanned.length - 1].id), pickableOnBoardSql(board, playlistId)),
    )
    .orderBy(desc(playlists.id))
    .limit(GYM_PICK_OPTIONS_PAGE + 1);
  const choices = page.slice(0, GYM_PICK_OPTIONS_PAGE);
  const nextCursor = page.length > GYM_PICK_OPTIONS_PAGE ? choices[choices.length - 1].id : floor;
  return { choices, nextCursor: nextCursor === null ? null : nextCursor.toString() };
}
