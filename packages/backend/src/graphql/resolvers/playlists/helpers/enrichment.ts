import {
  parseGeneratedRecommendationKey,
  playlistVisibilityCondition,
  unavailableQuantumClimbCondition,
} from '@boardsesh/db/queries';
import { eq, and, inArray, not, sql } from 'drizzle-orm';
import { db } from '../../../../db/client';
import * as dbSchema from '@boardsesh/db/schema';

/** Raw playlist row shape from owned-playlist queries (userPlaylists, allUserPlaylists).
 *  isPinnedByMe is computed inline via a LEFT JOIN on userPlaylistPins so the
 *  flag is available on the row without a second round-trip. */
export type OwnedPlaylistRow = {
  id: bigint;
  uuid: string;
  boardType: string;
  layoutId: number | null;
  name: string;
  description: string | null;
  isPublic: boolean;
  color: string | null;
  icon: string | null;
  createdAt: Date;
  updatedAt: Date;
  lastAccessedAt: Date | null;
  role: string;
  isPinnedByMe: boolean;
};

/** Fetch climb counts for a list of playlist numeric IDs. Returns Map<stringId, count>. */
export async function getClimbCounts(playlistIds: bigint[]): Promise<Map<string, number>> {
  if (playlistIds.length === 0) {
    return new Map();
  }

  const climbCounts = await db
    .select({
      playlistId: dbSchema.playlistClimbs.playlistId,
      count: sql<number>`count(*)::int`,
    })
    .from(dbSchema.playlistClimbs)
    .leftJoin(dbSchema.boardClimbs, eq(dbSchema.boardClimbs.uuid, dbSchema.playlistClimbs.climbUuid))
    .where(and(inArray(dbSchema.playlistClimbs.playlistId, playlistIds), not(unavailableQuantumClimbCondition())))
    .groupBy(dbSchema.playlistClimbs.playlistId);

  return new Map(climbCounts.map((c) => [c.playlistId.toString(), c.count]));
}

/** Transform an owned playlist DB row into the GraphQL response shape.
 *  isPinnedByMe rides on the row from the LEFT JOIN — no separate lookup. */
export function formatOwnedPlaylist(
  p: OwnedPlaylistRow,
  climbCountMap: Map<string, number>,
  followStats: Map<string, { followerCount: number; isFollowedByMe: boolean }>,
) {
  const stats = followStats.get(p.uuid) ?? { followerCount: 0, isFollowedByMe: false };
  return {
    id: p.id.toString(),
    uuid: p.uuid,
    boardType: p.boardType,
    layoutId: p.layoutId,
    name: p.name,
    description: p.description,
    isPublic: p.isPublic,
    color: p.color,
    icon: p.icon,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
    lastAccessedAt: p.lastAccessedAt?.toISOString() ?? null,
    climbCount: climbCountMap.get(p.id.toString()) || 0,
    userRole: p.role,
    followerCount: stats.followerCount,
    isFollowedByMe: stats.isFollowedByMe,
    isPinnedByMe: p.isPinnedByMe,
  };
}

/** Raw row shape from discover / search playlist queries. */
export type PublicPlaylistRow = {
  id: bigint;
  uuid: string;
  boardType: string;
  layoutId: number | null;
  name: string;
  description: string | null;
  color: string | null;
  icon: string | null;
  createdAt: Date;
  updatedAt: Date;
  creatorId: string;
  creatorName: string;
  climbCount: number;
  generatedRecommendation: string | null;
  /** From the LEFT JOIN on `playlist_grade_summaries`: all null when the playlist has no summary. */
  gradedClimbCount?: number | null;
  gradeMin?: number | null;
  gradeP10?: number | null;
  gradeMedian?: number | null;
  gradeP90?: number | null;
  gradeMax?: number | null;
};

/** The `PlaylistGradeSummary` of a public playlist row, or null when it has none. */
export function formatGradeSummary(
  p: Pick<PublicPlaylistRow, 'gradedClimbCount' | 'gradeMin' | 'gradeP10' | 'gradeMedian' | 'gradeP90' | 'gradeMax'>,
) {
  if (
    p.gradedClimbCount == null ||
    p.gradeMin == null ||
    p.gradeP10 == null ||
    p.gradeMedian == null ||
    p.gradeP90 == null ||
    p.gradeMax == null
  ) {
    return null;
  }
  return {
    gradedClimbCount: p.gradedClimbCount,
    minDifficulty: p.gradeMin,
    p10Difficulty: p.gradeP10,
    medianDifficulty: p.gradeMedian,
    p90Difficulty: p.gradeP90,
    maxDifficulty: p.gradeMax,
  };
}

/** Transform a public playlist DB row into the GraphQL response shape. */
export function formatPublicPlaylist(p: PublicPlaylistRow) {
  // Read from the key already on the row: no query. Null for a climber's list.
  const generatedKey = parseGeneratedRecommendationKey(p.generatedRecommendation);
  return {
    id: p.id.toString(),
    uuid: p.uuid,
    boardType: p.boardType,
    layoutId: p.layoutId,
    name: p.name,
    description: p.description,
    color: p.color,
    icon: p.icon,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
    climbCount: p.climbCount,
    creatorId: p.creatorId,
    creatorName: p.creatorName,
    isGeneratedRecommendation: p.generatedRecommendation !== null,
    generatedKind: generatedKey?.kind ?? null,
    generatedAngle: generatedKey?.angle ?? null,
    gradeSummary: formatGradeSummary(p),
  };
}

/**
 * The caller may not read this playlist. Same message as the plain error it
 * replaces, so clients see no change; the type lets the share card answer a 404
 * without treating every other failure as one.
 */
export class PlaylistAccessDeniedError extends Error {
  constructor() {
    super('Playlist not found or access denied');
    this.name = 'PlaylistAccessDeniedError';
  }
}

/**
 * Check if a user has access to a playlist. Returns the numeric playlist ID.
 * Throws if playlist not found or user lacks access to a private playlist.
 */
export { playlistVisibilityCondition, playlistPrivacyCondition } from '@boardsesh/db/queries';
export async function verifyPlaylistAccess(playlistUuid: string, userId: string | null): Promise<bigint> {
  const [playlist] = await db
    .select({ id: dbSchema.playlists.id })
    .from(dbSchema.playlists)
    .where(and(eq(dbSchema.playlists.uuid, playlistUuid), playlistVisibilityCondition(userId)))
    .limit(1);
  if (!playlist) {
    throw new PlaylistAccessDeniedError();
  }
  return playlist.id;
}
