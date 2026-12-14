import { formatGradeSummary, playlistVisibilityCondition } from '../helpers/enrichment';
import { eq, and, or, isNull, inArray, sql } from 'drizzle-orm';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../../../../db/client';
import * as dbSchema from '@boardsesh/db/schema';
import { requireAuthenticated, validateInput } from '../../shared/helpers';
import { GetPlaylistsForClimbInputSchema, GetPlaylistsForClimbsInputSchema } from '../../../../validation/schemas';
import { getPlaylistFollowStats } from '../helpers/follow-stats';
import { loadPlaylistPrimaryLayoutId, playlistLayoutName } from '../helpers/layout-name';
import {
  clampCoverClimbLimit,
  coverClimbsViewerId,
  loadPlaylistCoverClimbs,
  type PlaylistCoverClimb,
} from '../helpers/cover-climbs';
import {
  loadCreatorSummary,
  loadPlaylistOwnerSummary,
  loadPlaylistSaveCount,
  type PlaylistCreatorSummary,
} from '../helpers/saves-and-creators';

/**
 * Get a specific playlist by ID.
 * Public playlists are viewable by anyone; private playlists require ownership.
 */
export const playlist = async (
  _: unknown,
  { playlistId }: { playlistId: string },
  ctx: ConnectionContext,
): Promise<unknown> => {
  const userId = ctx.isAuthenticated ? ctx.userId : null;

  // LEFT JOIN userPlaylistPins scoped to the current user so isPinnedByMe
  // rides on the same query — saves a round-trip vs. a separate lookup.
  // Unauthenticated viewers always get isPinnedByMe = false (the join
  // matches nothing because userId is null).
  const playlistResult = await db
    .select({
      id: dbSchema.playlists.id,
      uuid: dbSchema.playlists.uuid,
      boardType: dbSchema.playlists.boardType,
      layoutId: dbSchema.playlists.layoutId,
      name: dbSchema.playlists.name,
      description: dbSchema.playlists.description,
      isPublic: dbSchema.playlists.isPublic,
      color: dbSchema.playlists.color,
      icon: dbSchema.playlists.icon,
      createdAt: dbSchema.playlists.createdAt,
      updatedAt: dbSchema.playlists.updatedAt,
      lastAccessedAt: dbSchema.playlists.lastAccessedAt,
      isPinnedByMe: sql<boolean>`${dbSchema.userPlaylistPins.id} IS NOT NULL`,
    })
    .from(dbSchema.playlists)
    .leftJoin(
      dbSchema.userPlaylistPins,
      and(
        eq(dbSchema.userPlaylistPins.playlistId, dbSchema.playlists.id),
        userId
          ? eq(dbSchema.userPlaylistPins.userId, userId)
          : // Force the LEFT JOIN to never match for unauthenticated viewers.
            sql`false`,
      ),
    )
    .where(and(eq(dbSchema.playlists.uuid, playlistId), playlistVisibilityCondition(userId)))
    .limit(1);

  if (playlistResult.length === 0) {
    return null;
  }

  const p = playlistResult[0];

  // Check user's role if authenticated
  let userRole: string | null = null;
  if (userId) {
    const ownershipResult = await db
      .select({ role: dbSchema.playlistOwnership.role })
      .from(dbSchema.playlistOwnership)
      .where(and(eq(dbSchema.playlistOwnership.playlistId, p.id), eq(dbSchema.playlistOwnership.userId, userId)))
      .limit(1);

    if (ownershipResult.length > 0) {
      userRole = ownershipResult[0].role;
    }
  }

  // Get climb count
  const climbCount = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(dbSchema.playlistClimbs)
    .where(eq(dbSchema.playlistClimbs.playlistId, p.id))
    .limit(1);

  // Follow stats are still a separate batched lookup (followerCount needs
  // an aggregate). isPinnedByMe is already on the row from the LEFT JOIN.
  const followStats = await getPlaylistFollowStats([p.uuid], userId ?? null);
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
    climbCount: climbCount[0]?.count || 0,
    userRole,
    followerCount: stats.followerCount,
    isFollowedByMe: stats.isFollowedByMe,
    isPinnedByMe: p.isPinnedByMe,
  };
};

/**
 * Get all playlist UUIDs that contain a specific climb for the authenticated user.
 */
export const playlistsForClimb = async (
  _: unknown,
  { input }: { input: { boardType: string; layoutId: number; climbUuid: string } },
  ctx: ConnectionContext,
): Promise<string[]> => {
  requireAuthenticated(ctx);
  validateInput(GetPlaylistsForClimbInputSchema, input, 'input');

  const userId = ctx.userId!;

  const results = await db
    .select({ playlistUuid: dbSchema.playlists.uuid })
    .from(dbSchema.playlistClimbs)
    .innerJoin(dbSchema.playlists, eq(dbSchema.playlists.id, dbSchema.playlistClimbs.playlistId))
    .innerJoin(dbSchema.playlistOwnership, eq(dbSchema.playlistOwnership.playlistId, dbSchema.playlists.id))
    .where(
      and(
        eq(dbSchema.playlistClimbs.climbUuid, input.climbUuid),
        eq(dbSchema.playlists.boardType, input.boardType),
        or(eq(dbSchema.playlists.layoutId, input.layoutId), isNull(dbSchema.playlists.layoutId)),
        eq(dbSchema.playlistOwnership.userId, userId),
        eq(dbSchema.playlistOwnership.role, 'owner'),
      ),
    );

  return results.map((r) => r.playlistUuid);
};

/**
 * Get playlist memberships for multiple climbs in a single query.
 * Returns a list of { climbUuid, playlistUuids } for each climb that has memberships.
 */
export const playlistsForClimbs = async (
  _: unknown,
  { input }: { input: { boardType: string; layoutId: number; climbUuids: string[] } },
  ctx: ConnectionContext,
): Promise<Array<{ climbUuid: string; playlistUuids: string[] }>> => {
  requireAuthenticated(ctx);
  validateInput(GetPlaylistsForClimbsInputSchema, input, 'input');

  const userId = ctx.userId!;

  const results = await db
    .select({
      climbUuid: dbSchema.playlistClimbs.climbUuid,
      playlistUuid: dbSchema.playlists.uuid,
    })
    .from(dbSchema.playlistClimbs)
    .innerJoin(dbSchema.playlists, eq(dbSchema.playlists.id, dbSchema.playlistClimbs.playlistId))
    .innerJoin(dbSchema.playlistOwnership, eq(dbSchema.playlistOwnership.playlistId, dbSchema.playlists.id))
    .where(
      and(
        inArray(dbSchema.playlistClimbs.climbUuid, input.climbUuids),
        eq(dbSchema.playlists.boardType, input.boardType),
        or(eq(dbSchema.playlists.layoutId, input.layoutId), isNull(dbSchema.playlists.layoutId)),
        eq(dbSchema.playlistOwnership.userId, userId),
        eq(dbSchema.playlistOwnership.role, 'owner'),
      ),
    );

  // Group results by climbUuid
  const grouped = new Map<string, string[]>();
  for (const row of results) {
    const existing = grouped.get(row.climbUuid);
    if (existing) {
      existing.push(row.playlistUuid);
    } else {
      grouped.set(row.climbUuid, [row.playlistUuid]);
    }
  }

  return Array.from(grouped.entries()).map(([climbUuid, playlistUuids]) => ({
    climbUuid,
    playlistUuids,
  }));
};

/**
 * The first climbs in the author's order that the viewer may see, for the
 * cover art. Same field on both playlist types; one query per page for each
 * viewer and limit (`loadPlaylistCoverClimbs`).
 */
function coverClimbs(
  parent: { id: string },
  args: { limit?: number | null },
  ctx: ConnectionContext,
): Promise<PlaylistCoverClimb[]> {
  return loadPlaylistCoverClimbs(parent.id, coverClimbsViewerId(ctx), clampCoverClimbLimit(args.limit));
}

/**
 * `Playlist.gradeSummary`: a primary-key read of `playlist_grade_summaries`,
 * the same table and shape Discover's band uses. A field resolver rather than
 * a join in `playlist`, so the app's playlist reads keep their query plan and
 * only a selection that names this field pays for it. Nothing lists it today
 * except the backend's own share card, which reads one playlist at a time.
 */
export const playlistFieldResolvers = {
  gradeSummary: async (parent: { id: string }) => {
    const [summary] = await db
      .select({
        gradedClimbCount: dbSchema.playlistGradeSummaries.gradedClimbCount,
        gradeMin: dbSchema.playlistGradeSummaries.minDifficulty,
        gradeP10: dbSchema.playlistGradeSummaries.p10Difficulty,
        gradeMedian: dbSchema.playlistGradeSummaries.medianDifficulty,
        gradeP90: dbSchema.playlistGradeSummaries.p90Difficulty,
        gradeMax: dbSchema.playlistGradeSummaries.maxDifficulty,
      })
      .from(dbSchema.playlistGradeSummaries)
      .where(eq(dbSchema.playlistGradeSummaries.playlistId, BigInt(parent.id)))
      .limit(1);
    return summary ? formatGradeSummary(summary) : null;
  },
  /** Who made it. Batched across the list; the parent's query already let the viewer read it. */
  creator: (parent: { id: string }): Promise<PlaylistCreatorSummary | null> => loadPlaylistOwnerSummary(parent.id),
  /** Climbers other than the owner who saved it (pin or legacy follow). Batched across the list. */
  saveCount: (parent: { id: string }): Promise<number> => loadPlaylistSaveCount(parent.id),
  /** Save is a pin; an older app's follow counts as saved too, so Unsave can undo either. */
  isSavedByMe: (parent: { isPinnedByMe?: boolean | null; isFollowedByMe?: boolean | null }): boolean =>
    Boolean(parent.isPinnedByMe || parent.isFollowedByMe),
  primaryLayoutId: (parent: { id: string; layoutId: number | null }): Promise<number | null> =>
    loadPlaylistPrimaryLayoutId(parent),
  layoutName: async (parent: { id: string; boardType: string; layoutId: number | null }): Promise<string | null> =>
    playlistLayoutName(parent.boardType, await loadPlaylistPrimaryLayoutId(parent)),
  coverClimbs,
};

/**
 * `DiscoverablePlaylist` fields that are not on the discover/search row: read
 * only when a selection names them, one batched query per field for the whole
 * page. Every producer already filtered to playlists and creators the viewer may
 * see (`playlistCreatorVisibilityCondition`).
 */
export const discoverablePlaylistFieldResolvers = {
  creator: async (parent: { creatorId: string; creatorName: string }): Promise<PlaylistCreatorSummary> =>
    (await loadCreatorSummary(parent.creatorId)) ?? {
      userId: parent.creatorId,
      displayName: parent.creatorName,
      avatarUrl: null,
    },
  saveCount: (parent: { id: string }): Promise<number> => loadPlaylistSaveCount(parent.id),
  primaryLayoutId: (parent: { id: string; layoutId: number | null }): Promise<number | null> =>
    loadPlaylistPrimaryLayoutId(parent),
  layoutName: async (parent: { id: string; boardType: string; layoutId: number | null }): Promise<string | null> =>
    playlistLayoutName(parent.boardType, await loadPlaylistPrimaryLayoutId(parent)),
  coverClimbs,
};
