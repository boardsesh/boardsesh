import { and, asc, eq, inArray, isNotNull, ne, sql } from 'drizzle-orm';
import { QueryBuilder } from 'drizzle-orm/pg-core';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import * as dbSchema from '@boardsesh/db/schema';
import { db } from '../../../../db/client';
import { batchedLookup, type PendingLookups } from '../../../../services/batched-lookup';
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

/** `coverClimbs(limit:)` as the server runs it: 1 to 3, and the default for a null or missing limit. */
export function clampCoverClimbLimit(limit: number | null | undefined): number {
  if (limit == null || !Number.isFinite(limit)) return COVER_CLIMBS_DEFAULT_LIMIT;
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
 * further rather than leave the cover short.
 *
 * The walk orders by position alone, which the index provides. Breaking ties
 * there as `playlistClimbs` does (added-at, then id) puts a sort under the
 * LIMIT, and the sort reads a whole run of equal positions, plus the row after
 * it, before it returns one: a second probe per playlist at best, and every row
 * of a synced circuit that stores one position for all its climbs at worst. A
 * tie the LIMIT cuts through is settled in index order instead; the rows it
 * keeps come back in the list's own order.
 */
export function playlistCoverClimbsQuery(playlistIds: readonly bigint[], viewerId: string | null, limit: number) {
  const playlistRows = dbSchema.playlistClimbs;
  const climbs = dbSchema.boardClimbs;
  const firstDrawableClimbs = new QueryBuilder()
    .select({
      uuid: climbs.uuid,
      frames: climbs.frames,
      layoutId: climbs.layoutId,
      compatibleSizeIds: climbs.compatibleSizeIds,
      // The angle it was added at; a synced circuit stores none, so the setter's.
      angle: sql<number | null>`COALESCE(${playlistRows.angle}, ${climbs.angle})`.as('cover_angle'),
      position: playlistRows.position,
      addedAt: playlistRows.addedAt,
      rowId: sql<string>`${playlistRows.id}`.as('cover_row_id'),
    })
    .from(playlistRows)
    .innerJoin(climbs, eq(climbs.uuid, playlistRows.climbUuid))
    .where(
      and(
        // Correlated on the outer `playlists` row.
        eq(playlistRows.playlistId, dbSchema.playlists.id),
        // The cover draws on the playlist's board; adds enforce this, legacy rows may not.
        eq(climbs.boardType, dbSchema.playlists.boardType),
        isNotNull(climbs.frames),
        ne(climbs.frames, ''),
        ...playlistClimbVisibilityConditions(viewerId),
      ),
    )
    .orderBy(asc(playlistRows.position))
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
  if (playlistIds.length === 0) return new Map();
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
    if (existing) existing.push(cover);
    else covers.set(playlistId, [cover]);
  }
  return covers;
}

// Shared by every request resolving in the same pass, so the key carries what
// the answer depends on beyond the ids: who is reading (their own drafts and
// walls pass) and how many climbs they asked for. Two viewers never share a batch.
const pendingCoverClimbs: PendingLookups<ReadonlyMap<string, PlaylistCoverClimb[]>> = new Map();

/** `coverClimbs` for one playlist, batched with every sibling asking for the same viewer and limit. */
export async function loadPlaylistCoverClimbs(
  playlistId: string,
  viewerId: string | null,
  limit: number,
): Promise<PlaylistCoverClimb[]> {
  const covers = await batchedLookup(pendingCoverClimbs, JSON.stringify([viewerId, limit]), [playlistId], (ids) =>
    getPlaylistCoverClimbs(ids, viewerId, limit),
  );
  return covers.get(playlistId) ?? [];
}
