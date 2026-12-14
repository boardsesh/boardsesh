import { eq, and, or, isNull, desc, inArray, sql, type SQL } from 'drizzle-orm';
import { union } from 'drizzle-orm/pg-core';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../../../../db/client';
import * as dbSchema from '@boardsesh/db/schema';
import { requireAuthenticated, validateInput } from '../../shared/helpers';
import { GetUserPlaylistsInputSchema, GetAllUserPlaylistsInputSchema } from '../../../../validation/schemas';
import { getPlaylistFollowStats } from '../helpers/follow-stats';
import {
  getClimbCounts,
  formatOwnedPlaylist,
  playlistVisibilityCondition,
  type OwnedPlaylistRow,
} from '../helpers/enrichment';

type PlaylistLibrarySource = 'OWNED' | 'SAVED' | 'ALL';

type AllUserPlaylistsInput = {
  source?: PlaylistLibrarySource | null;
  boardType?: string;
  layoutId?: number;
  page?: number;
  pageSize?: number;
};

type AllUserPlaylistsPage = {
  playlists: unknown[];
  totalCount: number;
  hasMore: boolean;
  /**
   * graphql-js calls a function-valued property for its field, so the extra
   * count only runs when a selection names `otherBoardsCount`.
   */
  otherBoardsCount: (() => Promise<number>) | null;
};

/**
 * Build the select shape for owned-playlist queries. isPinnedByMe is computed
 * by the caller's user-scoped LEFT JOIN against userPlaylistPins — same query,
 * no extra round-trip.
 */
function ownedPlaylistSelect() {
  return {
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
    role: dbSchema.playlistOwnership.role,
    isPinnedByMe: sql<boolean>`${dbSchema.userPlaylistPins.id} IS NOT NULL`,
  } as const;
}

const PLAYLIST_ORDER = desc(sql`COALESCE(${dbSchema.playlists.lastAccessedAt}, ${dbSchema.playlists.updatedAt})`);

/**
 * Enrich owned playlist rows with climb counts and follow stats.
 * isPinnedByMe is already on the row from the LEFT JOIN.
 */
async function enrichOwnedPlaylists(playlists: OwnedPlaylistRow[], userId: string) {
  const [countMap, followStats] = await Promise.all([
    getClimbCounts(playlists.map((p) => p.id)),
    getPlaylistFollowStats(
      playlists.map((p) => p.uuid),
      userId,
    ),
  ]);
  return playlists.map((p) => formatOwnedPlaylist(p, countMap, followStats));
}

/**
 * Get all playlists owned by the authenticated user for a specific board and layout
 */
export const userPlaylists = async (
  _: unknown,
  { input }: { input: { boardType: string; layoutId: number } },
  ctx: ConnectionContext,
): Promise<unknown[]> => {
  requireAuthenticated(ctx);
  validateInput(GetUserPlaylistsInputSchema, input, 'input');

  const userId = ctx.userId!;

  const userPlaylists = await db
    .select(ownedPlaylistSelect())
    .from(dbSchema.playlists)
    .innerJoin(dbSchema.playlistOwnership, eq(dbSchema.playlistOwnership.playlistId, dbSchema.playlists.id))
    .leftJoin(
      dbSchema.userPlaylistPins,
      and(
        eq(dbSchema.userPlaylistPins.playlistId, dbSchema.playlists.id),
        eq(dbSchema.userPlaylistPins.userId, userId),
      ),
    )
    .where(
      and(
        eq(dbSchema.playlistOwnership.userId, userId),
        eq(dbSchema.playlistOwnership.role, 'owner'),
        eq(dbSchema.playlists.boardType, input.boardType),
        or(eq(dbSchema.playlists.layoutId, input.layoutId), isNull(dbSchema.playlists.layoutId)),
      ),
    )
    .orderBy(PLAYLIST_ORDER, desc(dbSchema.playlists.id));

  return enrichOwnedPlaylists(userPlaylists, userId);
};

/** The optional board filter of `allUserPlaylists`, as conditions on `playlists`. */
function boardFilterConditions(input: AllUserPlaylistsInput): SQL[] {
  const conditions: SQL[] = [];
  if (input.boardType) {
    conditions.push(eq(dbSchema.playlists.boardType, input.boardType));
  }
  if (input.layoutId != null) {
    const layoutCondition = or(eq(dbSchema.playlists.layoutId, input.layoutId), isNull(dbSchema.playlists.layoutId));
    if (layoutCondition) {
      conditions.push(layoutCondition);
    }
  }
  return conditions;
}

/**
 * Get the authenticated user's library across boards, optionally filtered by
 * board type and layout, paginated with offset-based pagination. Mirrors
 * discoverPlaylists' shape. `source` picks owned (the default, and all this
 * query returned before Save), saved, or both.
 */
export const allUserPlaylists = async (
  _: unknown,
  { input }: { input: AllUserPlaylistsInput },
  ctx: ConnectionContext,
): Promise<AllUserPlaylistsPage> => {
  requireAuthenticated(ctx);
  validateInput(GetAllUserPlaylistsInputSchema, input, 'input');

  const userId = ctx.userId!;
  const source = input.source ?? 'OWNED';
  if (source !== 'OWNED') {
    return savedLibraryPage(userId, source, input);
  }

  const page = input.page ?? 0;
  const pageSize = input.pageSize ?? 20;

  const ownedConditions = [eq(dbSchema.playlistOwnership.userId, userId), eq(dbSchema.playlistOwnership.role, 'owner')];
  const boardConditions = boardFilterConditions(input);
  const whereClause = and(...ownedConditions, ...boardConditions);

  const countOwned = async (where: SQL | undefined) =>
    (
      await db
        .select({ count: sql<number>`count(*)::int` })
        .from(dbSchema.playlists)
        .innerJoin(dbSchema.playlistOwnership, eq(dbSchema.playlistOwnership.playlistId, dbSchema.playlists.id))
        .where(where)
    )[0]?.count ?? 0;

  const totalCount = await countOwned(whereClause);

  const rows = await db
    .select(ownedPlaylistSelect())
    .from(dbSchema.playlists)
    .innerJoin(dbSchema.playlistOwnership, eq(dbSchema.playlistOwnership.playlistId, dbSchema.playlists.id))
    .leftJoin(
      dbSchema.userPlaylistPins,
      and(
        eq(dbSchema.userPlaylistPins.playlistId, dbSchema.playlists.id),
        eq(dbSchema.userPlaylistPins.userId, userId),
      ),
    )
    .where(whereClause)
    .orderBy(PLAYLIST_ORDER, desc(dbSchema.playlists.id))
    .limit(pageSize + 1)
    .offset(page * pageSize);

  const hasMore = rows.length > pageSize;
  const trimmed = hasMore ? rows.slice(0, pageSize) : rows;

  return {
    playlists: await enrichOwnedPlaylists(trimmed, userId),
    totalCount,
    hasMore,
    otherBoardsCount:
      boardConditions.length > 0 ? async () => (await countOwned(and(...ownedConditions))) - totalCount : null,
  };
};

/**
 * The SAVED and ALL lists. Saved means pinned (what Save writes) or followed
 * (what older apps wrote): no follow was migrated into a pin, so the two are
 * read together here. ALL adds the playlists the climber owns.
 *
 * Driven off the climber's own pin, follow and ownership rows (each indexed on
 * the user), never a scan of every playlist. A saved playlist only shows while
 * the climber may still read it, so one made private by its owner drops out.
 */
async function savedLibraryPage(
  userId: string,
  source: Exclude<PlaylistLibrarySource, 'OWNED'>,
  input: AllUserPlaylistsInput,
): Promise<AllUserPlaylistsPage> {
  const page = input.page ?? 0;
  const pageSize = input.pageSize ?? 20;

  const pinnedIds = db
    .select({ playlistId: dbSchema.userPlaylistPins.playlistId })
    .from(dbSchema.userPlaylistPins)
    .where(eq(dbSchema.userPlaylistPins.userId, userId));
  const followedIds = db
    .select({ playlistId: dbSchema.playlists.id })
    .from(dbSchema.playlistFollows)
    .innerJoin(dbSchema.playlists, eq(dbSchema.playlists.uuid, dbSchema.playlistFollows.playlistUuid))
    .where(eq(dbSchema.playlistFollows.followerId, userId));
  const ownedIds = db
    .select({ playlistId: dbSchema.playlistOwnership.playlistId })
    .from(dbSchema.playlistOwnership)
    .where(and(eq(dbSchema.playlistOwnership.userId, userId), eq(dbSchema.playlistOwnership.role, 'owner')));
  const libraryIds = source === 'SAVED' ? union(pinnedIds, followedIds) : union(pinnedIds, followedIds, ownedIds);

  const libraryConditions = [inArray(dbSchema.playlists.id, libraryIds), playlistVisibilityCondition(userId)];
  const boardConditions = boardFilterConditions(input);
  const whereClause = and(...libraryConditions, ...boardConditions);

  const countLibrary = async (where: SQL | undefined) =>
    (
      await db
        .select({ count: sql<number>`count(*)::int` })
        .from(dbSchema.playlists)
        .where(where)
    )[0]?.count ?? 0;

  const totalCount = await countLibrary(whereClause);

  // The viewer's own rows on each playlist. Every table is unique per (user,
  // playlist), so these LEFT JOINs never multiply a playlist.
  const savedAt = sql<Date | null>`GREATEST(${dbSchema.userPlaylistPins.createdAt}, ${dbSchema.playlistFollows.createdAt})`;
  const ownedActivity = sql`CASE WHEN ${dbSchema.playlistOwnership.role} = 'owner'
    THEN COALESCE(${dbSchema.playlists.lastAccessedAt}, ${dbSchema.playlists.updatedAt}) END`;
  // Most recently saved first; in ALL an owned playlist sits by its last use,
  // or by its save when it was saved since. GREATEST skips the NULL side.
  const libraryOrder = source === 'SAVED' ? savedAt : sql`GREATEST(${savedAt}, ${ownedActivity})`;

  const rows = await db
    .select({
      ...ownedPlaylistSelect(),
      role: sql<string>`COALESCE(${dbSchema.playlistOwnership.role}, 'viewer')`,
    })
    .from(dbSchema.playlists)
    .leftJoin(
      dbSchema.playlistOwnership,
      and(
        eq(dbSchema.playlistOwnership.playlistId, dbSchema.playlists.id),
        eq(dbSchema.playlistOwnership.userId, userId),
      ),
    )
    .leftJoin(
      dbSchema.userPlaylistPins,
      and(
        eq(dbSchema.userPlaylistPins.playlistId, dbSchema.playlists.id),
        eq(dbSchema.userPlaylistPins.userId, userId),
      ),
    )
    .leftJoin(
      dbSchema.playlistFollows,
      and(
        eq(dbSchema.playlistFollows.playlistUuid, dbSchema.playlists.uuid),
        eq(dbSchema.playlistFollows.followerId, userId),
      ),
    )
    .where(whereClause)
    .orderBy(desc(libraryOrder), desc(dbSchema.playlists.id))
    .limit(pageSize + 1)
    .offset(page * pageSize);

  const hasMore = rows.length > pageSize;
  const trimmed = hasMore ? rows.slice(0, pageSize) : rows;

  return {
    playlists: await enrichOwnedPlaylists(trimmed, userId),
    totalCount,
    hasMore,
    otherBoardsCount:
      boardConditions.length > 0 ? async () => (await countLibrary(and(...libraryConditions))) - totalCount : null,
  };
}
