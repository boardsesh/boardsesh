import { and, asc, desc, eq, sql, type SQL } from 'drizzle-orm';
import { db } from '../../../../db/client';
import * as dbSchema from '@boardsesh/db/schema';
import { escapeLikePattern } from '../../../../utils/like-pattern';
import { creatorDisplayNameSql } from '../helpers/saves-and-creators';
import { playlistCreatorVisibilityCondition } from './discover';

export type PlaylistCreatorRow = {
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  playlistCount: number;
};

/**
 * Climbers who made public playlists, matched on the name their profile shows
 * (display name, else account name) and counted over the public playlists with
 * at least one climb the viewer may see. Used by search's Climbers section and
 * by `playlistCreators` when it is called without a board.
 *
 * `boardType` narrows the count to one board; `preferBoardType` keeps every
 * board but ranks climbers with playlists there first.
 */
export async function findPlaylistCreators({
  viewerId,
  searchQuery,
  boardType,
  preferBoardType,
  limit,
}: {
  viewerId: string | null | undefined;
  searchQuery?: string | null;
  boardType?: string | null;
  preferBoardType?: string | null;
  limit: number;
}): Promise<PlaylistCreatorRow[]> {
  // The same name rule as `creator` and `creatorName` (`creatorDisplayNameSql`).
  const displayName = creatorDisplayNameSql;
  const conditions: SQL[] = [
    eq(dbSchema.playlists.isPublic, true),
    eq(dbSchema.playlistOwnership.role, 'owner'),
    sql`EXISTS (SELECT 1 FROM ${dbSchema.playlistClimbs} creator_climb WHERE creator_climb.playlist_id = ${dbSchema.playlists.id})`,
    // Implies `playlistVisibilityCondition`: a public playlist whose owner the
    // viewer may see is visible. Repeating it tripled the buffers read.
    playlistCreatorVisibilityCondition(viewerId ?? null),
  ];
  if (boardType) {
    conditions.push(eq(dbSchema.playlists.boardType, boardType));
  }
  if (searchQuery) {
    const pattern = '%' + escapeLikePattern(searchQuery) + '%';
    conditions.push(
      sql`(LOWER(${dbSchema.userProfiles.displayName}) LIKE LOWER(${pattern}) OR LOWER(${dbSchema.users.name}) LIKE LOWER(${pattern}))`,
    );
  }

  const playlistCount = sql<number>`count(DISTINCT ${dbSchema.playlists.id})::int`;
  const rows = await db
    .select({
      userId: dbSchema.playlistOwnership.userId,
      displayName,
      avatarUrl: sql<
        string | null
      >`COALESCE(NULLIF(${dbSchema.userProfiles.avatarUrl}, ''), NULLIF(${dbSchema.users.image}, ''))`,
      playlistCount,
    })
    .from(dbSchema.playlists)
    .innerJoin(dbSchema.playlistOwnership, eq(dbSchema.playlistOwnership.playlistId, dbSchema.playlists.id))
    .innerJoin(dbSchema.users, eq(dbSchema.users.id, dbSchema.playlistOwnership.userId))
    .leftJoin(dbSchema.userProfiles, eq(dbSchema.userProfiles.userId, dbSchema.users.id))
    .where(and(...conditions))
    .groupBy(
      dbSchema.playlistOwnership.userId,
      dbSchema.users.name,
      dbSchema.users.image,
      dbSchema.userProfiles.displayName,
      dbSchema.userProfiles.avatarUrl,
    )
    .orderBy(
      ...(preferBoardType
        ? [
            desc(
              sql`count(DISTINCT ${dbSchema.playlists.id}) FILTER (WHERE ${dbSchema.playlists.boardType} = ${preferBoardType})`,
            ),
          ]
        : []),
      desc(playlistCount),
      asc(displayName),
      asc(dbSchema.playlistOwnership.userId),
    )
    .limit(limit);

  return rows;
}
