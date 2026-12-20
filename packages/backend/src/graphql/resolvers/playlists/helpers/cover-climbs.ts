import { and, asc, eq, inArray, isNotNull, ne, sql } from 'drizzle-orm';
import { QueryBuilder } from 'drizzle-orm/pg-core';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import * as dbSchema from '@boardsesh/db/schema';
import { hiddenClimbCondition, publicClimbCondition } from '@boardsesh/db/queries';
import { db } from '../../../../db/client';
import { batchedLookup, type PendingLookups } from '../../../../services/batched-lookup';
import { logger } from '../../../../utils/logger';
import { playlistClimbVisibilityConditions } from './playlist-climb-visibility';

/** One climb a playlist's cover draws: enough to render it on the playlist's board, nothing more. */
export type PlaylistCoverClimb = {
  uuid: string;
  frames: string;
  layoutId: number;
  compatibleSizeIds: number[] | null;
  angle: number | null;
};

export const COVER_CLIMBS_DEFAULT_LIMIT = 1;
export const COVER_CLIMBS_MAX_LIMIT = 3;
/**
 * The most rows of one playlist a cover walk reads. A list whose first 12
 * climbs are all skipped (drafts, unlisted, hidden, another board, no holds)
 * shows its colour instead of a cover, rather than costing a `board_climbs`
 * read for every climb it holds.
 */
export const COVER_CLIMBS_WALK_CAP = 12;

/** `coverClimbs(limit:)` as the server runs it: 1 to 3, and the default for a null or missing limit. */
export function clampCoverClimbLimit(limit: number | null | undefined): number {
  if (limit == null || !Number.isFinite(limit)) {
    return COVER_CLIMBS_DEFAULT_LIMIT;
  }
  return Math.min(COVER_CLIMBS_MAX_LIMIT, Math.max(1, Math.trunc(limit)));
}

/** The reader the draft and spray rules judge: nobody unless the request is signed in. */
export function coverClimbsViewerId(ctx: ConnectionContext): string | null {
  return ctx.isAuthenticated ? (ctx.userId ?? null) : null;
}

/**
 * The first `limit` climbs of each playlist by position that the viewer may
 * read and that can be drawn: on the playlist's own board type, with frames.
 * One statement for the whole page: a LATERAL per playlist that walks
 * `playlist_climbs_position_idx` and stops at `limit` rows, one `board_climbs`
 * primary-key probe per row walked. The filters sit inside the LATERAL, before
 * its LIMIT, so a hidden draft at position 0 makes the walk read one row
 * further rather than leave the cover short. The walk reads at most
 * {@link COVER_CLIMBS_WALK_CAP} rows: on the replica, a synced circuit led by
 * 52 drafts read all 52 before it gave up.
 *
 * A cover is narrower than `playlistClimbs`, which still lists every climb the
 * viewer may read. It is art anyone scrolling past sees, so it draws only what
 * a browse surface shows: published and listed (`publicClimbCondition`; a
 * draft is stored unlisted, so the owner's own drafts are skipped too) and not
 * hidden by moderation (`hiddenClimbCondition`). The next climb takes the place
 * of one skipped.
 *
 * Ties: the walk orders by position alone, which the index provides. Breaking
 * ties there as `playlistClimbs` does (added-at, then id) puts a sort under the
 * LIMIT, and the sort reads a whole run of equal positions, plus the row after
 * it, before it returns one: twice the `board_climbs` probes at limit 1, and
 * every row of a synced circuit that stores one position for all its climbs at
 * worst. So a tie the LIMIT cuts through is settled in index order, which is
 * the order of the rows' heap positions: the same on every load while those
 * rows are untouched, but not the added-at order `playlistClimbs` shows, and
 * the one climb of a limit-1 cover need not be the first of a limit-3 cover
 * when they tie. The rows a walk keeps come back in the list's own order. A
 * `(playlist_id, position, id)` index would make the tiebreak free; it was
 * weighed and declined.
 */
export function playlistCoverClimbsQuery(playlistIds: readonly bigint[], viewerId: string | null, limit: number) {
  const playlistRows = dbSchema.playlistClimbs;
  const climbs = dbSchema.boardClimbs;
  // The capped walk: the list's first rows by position, before any filter.
  // Correlated on the outer `playlists` row.
  const walkedRows = new QueryBuilder()
    .select({
      climbUuid: playlistRows.climbUuid,
      addedAngle: sql<number | null>`${playlistRows.angle}`.as('walked_angle'),
      position: playlistRows.position,
      addedAt: playlistRows.addedAt,
      rowId: sql<string>`${playlistRows.id}`.as('walked_row_id'),
    })
    .from(playlistRows)
    .where(eq(playlistRows.playlistId, dbSchema.playlists.id))
    .orderBy(asc(playlistRows.position))
    .limit(COVER_CLIMBS_WALK_CAP)
    .as('walked_rows');
  const firstDrawableClimbs = new QueryBuilder()
    .select({
      uuid: climbs.uuid,
      frames: climbs.frames,
      layoutId: climbs.layoutId,
      compatibleSizeIds: climbs.compatibleSizeIds,
      // The angle it was added at; a synced circuit stores none, so the setter's.
      angle: sql<number | null>`COALESCE(${walkedRows.addedAngle}, ${climbs.angle})`.as('cover_angle'),
      position: walkedRows.position,
      addedAt: walkedRows.addedAt,
      rowId: walkedRows.rowId,
    })
    .from(walkedRows)
    .innerJoin(climbs, eq(climbs.uuid, walkedRows.climbUuid))
    .where(
      and(
        // The cover draws on the playlist's board; adds enforce this, legacy rows may not.
        eq(climbs.boardType, dbSchema.playlists.boardType),
        isNotNull(climbs.frames),
        ne(climbs.frames, ''),
        ...playlistClimbVisibilityConditions(viewerId),
        // Narrower than `playlistClimbs`: what any browse surface shows (see above).
        publicClimbCondition(climbs),
        ...hiddenClimbCondition({}),
      ),
    )
    .orderBy(asc(walkedRows.position))
    .limit(limit)
    .as('cover_climbs');

  return db
    .select({
      playlistId: dbSchema.playlists.id,
      uuid: firstDrawableClimbs.uuid,
      frames: firstDrawableClimbs.frames,
      layoutId: firstDrawableClimbs.layoutId,
      compatibleSizeIds: firstDrawableClimbs.compatibleSizeIds,
      angle: firstDrawableClimbs.angle,
    })
    .from(dbSchema.playlists)
    .crossJoinLateral(firstDrawableClimbs)
    .where(inArray(dbSchema.playlists.id, [...playlistIds]))
    .orderBy(
      asc(dbSchema.playlists.id),
      asc(firstDrawableClimbs.position),
      asc(firstDrawableClimbs.addedAt),
      asc(firstDrawableClimbs.rowId),
    );
}

/**
 * `playlistCoverClimbsQuery` for a page, keyed by the playlist's numeric id as
 * a string. A playlist with nothing to draw is absent.
 */
export async function getPlaylistCoverClimbs(
  playlistIds: string[],
  viewerId: string | null,
  limit: number,
): Promise<ReadonlyMap<string, PlaylistCoverClimb[]>> {
  if (playlistIds.length === 0) {
    return new Map();
  }
  const rows = await playlistCoverClimbsQuery(playlistIds.map(BigInt), viewerId, limit);
  const covers = new Map<string, PlaylistCoverClimb[]>();
  for (const row of rows) {
    const playlistId = row.playlistId.toString();
    const cover: PlaylistCoverClimb = {
      uuid: row.uuid,
      frames: row.frames ?? '',
      layoutId: row.layoutId,
      compatibleSizeIds: row.compatibleSizeIds ?? null,
      angle: row.angle ?? null,
    };
    const existing = covers.get(playlistId);
    if (existing) {
      existing.push(cover);
    } else {
      covers.set(playlistId, [cover]);
    }
  }
  return covers;
}

/**
 * `getPlaylistCoverClimbs`, but a failure costs the page its covers, not the
 * page: the field is art, and it is non-null on a list a whole Discover shelf
 * hangs off. Logged once per batch, not once per playlist, with the error so it
 * reaches Sentry.
 */
export async function getPlaylistCoverClimbsOrNone(
  playlistIds: string[],
  viewerId: string | null,
  limit: number,
): Promise<ReadonlyMap<string, PlaylistCoverClimb[]>> {
  try {
    return await getPlaylistCoverClimbs(playlistIds, viewerId, limit);
  } catch (error) {
    logger.error(`[coverClimbs] Cover lookup failed for ${playlistIds.length} playlist(s); drawing none`, error);
    return new Map();
  }
}

// Shared by every request resolving in the same pass, so the key carries what
// the answer depends on beyond the ids: who is reading (their own walls pass)
// and how many climbs they asked for. Two viewers never share a batch.
const pendingCoverClimbs: PendingLookups<ReadonlyMap<string, PlaylistCoverClimb[]>> = new Map();

/** `coverClimbs` for one playlist, batched with every sibling asking for the same viewer and limit. */
export async function loadPlaylistCoverClimbs(
  playlistId: string,
  viewerId: string | null,
  limit: number,
): Promise<PlaylistCoverClimb[]> {
  const covers = await batchedLookup(pendingCoverClimbs, JSON.stringify([viewerId, limit]), [playlistId], (ids) =>
    getPlaylistCoverClimbsOrNone(ids, viewerId, limit),
  );
  return covers.get(playlistId) ?? [];
}
