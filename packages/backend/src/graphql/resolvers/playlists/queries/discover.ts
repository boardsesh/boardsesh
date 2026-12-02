import { eq, and, or, ne, isNull, inArray, notInArray, desc, sql, isNotNull, gte, lte, type SQL } from 'drizzle-orm';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../../../../db/client';
import * as dbSchema from '@boardsesh/db/schema';
import { validateInput } from '../../shared/helpers';
import { DiscoverPlaylistsInputSchema, GetPlaylistCreatorsInputSchema } from '../../../../validation/schemas';
import { formatPublicPlaylist, playlistVisibilityCondition } from '../helpers/enrichment';
import { escapeLikePattern } from '../../../../utils/like-pattern';
import {
  contentVisibilityCondition,
  newBenchmarksPlaylistKey,
  playlistBoardScopeConditions,
} from '@boardsesh/db/queries';

/** A public co-owner cannot disclose another owner's restricted association. */
export const playlistCreatorVisibilityCondition = (viewerId: string | null | undefined) =>
  contentVisibilityCondition('playlist', dbSchema.playlists.uuid, dbSchema.playlistOwnership.userId, viewerId);

/**
 * The generated playlists that belong to one board configuration: its cohort
 * playlists (`{board}:{layout}:{size}:{angle}:{variant}`) and its
 * new-benchmarks playlist (`new-benchmarks:{board}:{layout}:{angle}`), which is
 * stored for the whole layout and trimmed to the size when opened.
 */
export function generatedPlaylistsForBoardCondition(board: {
  boardType: string;
  layoutId: number;
  sizeId: number;
  angle: number;
}): SQL {
  const { boardType, layoutId, sizeId, angle } = board;
  return or(
    sql`${dbSchema.playlists.generatedRecommendation} LIKE ${`${boardType}:${layoutId}:${sizeId}:${angle}:%`}`,
    eq(dbSchema.playlists.generatedRecommendation, newBenchmarksPlaylistKey(boardType, layoutId, angle)),
  )!;
}

/**
 * Per `playlist_climbs` row, for a query that joins it: a row of the board's
 * new-benchmarks playlist counts only when its climb fits the board's size
 * (`playlistBoardScopeConditions`, the rule the playlist itself applies when
 * opened). Rows of every other playlist pass. So Discover's climb count and its
 * `minClimbs` / `maxClimbs` band read the trimmed list, and a new-benchmarks
 * playlist with no climb that fits the size drops out instead of opening empty.
 * Hold sets are not in Discover's input, so they still trim only on open.
 */
export function newBenchmarksClimbFitsBoardCondition(board: {
  boardType: string;
  layoutId: number;
  sizeId: number;
  angle: number;
}): SQL {
  const { boardType, layoutId, sizeId, angle } = board;
  return or(
    ne(dbSchema.playlists.generatedRecommendation, newBenchmarksPlaylistKey(boardType, layoutId, angle)),
    // A bare EXISTS fragment rather than db.select(): a WHERE helper should
    // compose SQL, not start a query on the client.
    sql`EXISTS (SELECT 1 FROM ${dbSchema.boardClimbs} WHERE ${and(
      eq(dbSchema.boardClimbs.uuid, dbSchema.playlistClimbs.climbUuid),
      eq(dbSchema.boardClimbs.boardType, boardType),
      ...playlistBoardScopeConditions({ boardName: boardType, layoutId, sizeId, setIds: [] }),
    )})`,
  )!;
}

/** Shared select fields for public playlist queries (discover + search). */
const PUBLIC_PLAYLIST_SELECT = {
  id: dbSchema.playlists.id,
  uuid: dbSchema.playlists.uuid,
  boardType: dbSchema.playlists.boardType,
  layoutId: dbSchema.playlists.layoutId,
  name: dbSchema.playlists.name,
  description: dbSchema.playlists.description,
  color: dbSchema.playlists.color,
  icon: dbSchema.playlists.icon,
  createdAt: dbSchema.playlists.createdAt,
  updatedAt: dbSchema.playlists.updatedAt,
  creatorId: dbSchema.playlistOwnership.userId,
  creatorName: sql<string>`COALESCE(${dbSchema.users.name}, 'Anonymous')`,
  climbCount: sql<number>`count(DISTINCT ${dbSchema.playlistClimbs.id})::int`,
  generatedRecommendation: dbSchema.playlists.generatedRecommendation,
} as const;

/** Shared GROUP BY columns for public playlist queries. */
const PUBLIC_PLAYLIST_GROUP_BY = [
  dbSchema.playlists.id,
  dbSchema.playlists.uuid,
  dbSchema.playlists.boardType,
  dbSchema.playlists.layoutId,
  dbSchema.playlists.name,
  dbSchema.playlists.description,
  dbSchema.playlists.color,
  dbSchema.playlists.icon,
  dbSchema.playlists.createdAt,
  dbSchema.playlists.updatedAt,
  dbSchema.playlistOwnership.userId,
  dbSchema.users.name,
  dbSchema.playlists.generatedRecommendation,
] as const;

/** Build the base query for public playlists with owner join + climb join. */
function publicPlaylistBaseQuery() {
  return db
    .select(PUBLIC_PLAYLIST_SELECT)
    .from(dbSchema.playlists)
    .innerJoin(dbSchema.playlistOwnership, eq(dbSchema.playlistOwnership.playlistId, dbSchema.playlists.id))
    .innerJoin(dbSchema.playlistClimbs, eq(dbSchema.playlistClimbs.playlistId, dbSchema.playlists.id))
    .innerJoin(dbSchema.users, eq(dbSchema.users.id, dbSchema.playlistOwnership.userId));
}

/** Build the count query for public playlists. */
function publicPlaylistCountQuery() {
  return db
    .select({ count: sql<number>`count(DISTINCT ${dbSchema.playlists.id})::int` })
    .from(dbSchema.playlists)
    .innerJoin(dbSchema.playlistOwnership, eq(dbSchema.playlistOwnership.playlistId, dbSchema.playlists.id))
    .innerJoin(dbSchema.playlistClimbs, eq(dbSchema.playlistClimbs.playlistId, dbSchema.playlists.id))
    .innerJoin(dbSchema.users, eq(dbSchema.users.id, dbSchema.playlistOwnership.userId));
}

/**
 * Discover's grade band, LEFT JOINed on the summary's primary key so it never
 * multiplies rows: all null for a playlist with no graded climb. Discover-only;
 * search neither returns nor filters on it, so it doesn't pay for the join.
 */
const PLAYLIST_GRADE_SUMMARY_JOIN = eq(dbSchema.playlistGradeSummaries.playlistId, dbSchema.playlists.id);

const DISCOVER_PLAYLIST_SELECT = {
  ...PUBLIC_PLAYLIST_SELECT,
  gradedClimbCount: dbSchema.playlistGradeSummaries.gradedClimbCount,
  gradeMin: dbSchema.playlistGradeSummaries.minDifficulty,
  gradeP10: dbSchema.playlistGradeSummaries.p10Difficulty,
  gradeMedian: dbSchema.playlistGradeSummaries.medianDifficulty,
  gradeP90: dbSchema.playlistGradeSummaries.p90Difficulty,
  gradeMax: dbSchema.playlistGradeSummaries.maxDifficulty,
} as const;

const DISCOVER_PLAYLIST_GROUP_BY = [
  ...PUBLIC_PLAYLIST_GROUP_BY,
  dbSchema.playlistGradeSummaries.gradedClimbCount,
  dbSchema.playlistGradeSummaries.minDifficulty,
  dbSchema.playlistGradeSummaries.p10Difficulty,
  dbSchema.playlistGradeSummaries.medianDifficulty,
  dbSchema.playlistGradeSummaries.p90Difficulty,
  dbSchema.playlistGradeSummaries.maxDifficulty,
] as const;

function discoverPlaylistBaseQuery() {
  return db
    .select(DISCOVER_PLAYLIST_SELECT)
    .from(dbSchema.playlists)
    .innerJoin(dbSchema.playlistOwnership, eq(dbSchema.playlistOwnership.playlistId, dbSchema.playlists.id))
    .innerJoin(dbSchema.playlistClimbs, eq(dbSchema.playlistClimbs.playlistId, dbSchema.playlists.id))
    .innerJoin(dbSchema.users, eq(dbSchema.users.id, dbSchema.playlistOwnership.userId))
    .leftJoin(dbSchema.playlistGradeSummaries, PLAYLIST_GRADE_SUMMARY_JOIN);
}

function discoverPlaylistCountQuery() {
  return publicPlaylistCountQuery().leftJoin(dbSchema.playlistGradeSummaries, PLAYLIST_GRADE_SUMMARY_JOIN);
}

// Re-export for search.ts to reuse
export { PUBLIC_PLAYLIST_SELECT, PUBLIC_PLAYLIST_GROUP_BY, publicPlaylistBaseQuery, publicPlaylistCountQuery };

/**
 * Discover public playlists with at least 1 climb.
 * No authentication required.
 */
export const discoverPlaylists = async (
  _: unknown,
  {
    input,
  }: {
    input: {
      boardType?: string;
      layoutId?: number;
      sizeId?: number | null;
      angle?: number | null;
      name?: string;
      creatorIds?: string[];
      excludeCreatorIds?: string[];
      minClimbs?: number;
      maxClimbs?: number;
      minGrade?: number | null;
      maxGrade?: number | null;
      followedOnly?: boolean | null;
      sortBy?: 'recent' | 'popular';
      generatedRecommendation?: boolean | null;
      page?: number;
      pageSize?: number;
    };
  },
  _ctx: ConnectionContext,
): Promise<{ playlists: unknown[]; totalCount: number; hasMore: boolean }> => {
  validateInput(DiscoverPlaylistsInputSchema, input, 'input');

  const page = input.page ?? 0;
  const pageSize = input.pageSize ?? 20;
  const viewerId = _ctx.isAuthenticated ? _ctx.userId : null;

  // "Following" is the viewer's own follows. Signed out there are none, so the
  // honest answer is an empty page, not an error the Discover screen would
  // have to tell apart from a failed load.
  if (input.followedOnly && !viewerId) {
    return { playlists: [], totalCount: 0, hasMore: false };
  }

  const conditions = [eq(dbSchema.playlists.isPublic, true), playlistVisibilityCondition(viewerId)];

  if (input.boardType) {
    conditions.push(eq(dbSchema.playlists.boardType, input.boardType));
  }
  if (input.layoutId != null) {
    conditions.push(or(eq(dbSchema.playlists.layoutId, input.layoutId), isNull(dbSchema.playlists.layoutId))!);
  }
  if (input.name) {
    conditions.push(sql`LOWER(${dbSchema.playlists.name}) LIKE LOWER(${'%' + escapeLikePattern(input.name) + '%'})`);
  }
  if (input.creatorIds && input.creatorIds.length > 0) {
    conditions.push(inArray(dbSchema.playlistOwnership.userId, input.creatorIds));
  }
  // The viewer's own playlists on a discovery surface. This used to be filtered
  // CLIENT-side, which meant an owner's playlists still occupied server page
  // slots and silently shrank the grid they were removed from.
  if (input.excludeCreatorIds && input.excludeCreatorIds.length > 0) {
    conditions.push(notInArray(dbSchema.playlistOwnership.userId, input.excludeCreatorIds));
  }
  if (input.followedOnly && viewerId) {
    // Resolved here from user_follows, never a list the client sends.
    conditions.push(
      inArray(
        dbSchema.playlistOwnership.userId,
        db
          .select({ followingId: dbSchema.userFollows.followingId })
          .from(dbSchema.userFollows)
          .where(eq(dbSchema.userFollows.followerId, viewerId)),
      ),
    );
  }
  // The grade band is the playlist's 10th..90th percentile, so one outlier at
  // either end does not move a list in or out. A playlist with no graded climb
  // has no summary row; the LEFT JOIN leaves these columns null and the
  // comparison drops it.
  if (input.minGrade != null) {
    conditions.push(gte(dbSchema.playlistGradeSummaries.p10Difficulty, input.minGrade));
  }
  if (input.maxGrade != null) {
    conditions.push(lte(dbSchema.playlistGradeSummaries.p90Difficulty, input.maxGrade));
  }
  if (input.generatedRecommendation != null) {
    conditions.push(
      input.generatedRecommendation
        ? isNotNull(dbSchema.playlists.generatedRecommendation)
        : isNull(dbSchema.playlists.generatedRecommendation),
    );
  }
  if (
    input.generatedRecommendation === true &&
    input.boardType &&
    input.layoutId != null &&
    input.sizeId != null &&
    input.angle != null
  ) {
    const board = { boardType: input.boardType, layoutId: input.layoutId, sizeId: input.sizeId, angle: input.angle };
    conditions.push(generatedPlaylistsForBoardCondition(board), newBenchmarksClimbFitsBoardCondition(board));
  }

  const whereClause = and(
    ...conditions,
    eq(dbSchema.playlistOwnership.role, 'owner'),
    playlistCreatorVisibilityCondition(viewerId),
  );

  // A size band, not just a floor. The floor drops one-climb scratch lists; the
  // ceiling drops the 600-climb "favorites" dumps that are a data export with a
  // playlist's name on it, and which a climb-count sort put at the very top.
  const havingParts = [];
  if (input.minClimbs != null) {
    havingParts.push(sql`count(DISTINCT ${dbSchema.playlistClimbs.id}) >= ${input.minClimbs}`);
  }
  if (input.maxClimbs != null) {
    havingParts.push(sql`count(DISTINCT ${dbSchema.playlistClimbs.id}) <= ${input.maxClimbs}`);
  }
  const havingClause = havingParts.length > 0 ? and(...havingParts) : undefined;

  // How many DISTINCT climbers kept this playlist. Both tables carry a unique
  // (user, playlist) constraint, so a plain count IS a distinct-user count, and
  // both are indexed on the playlist column.
  const engagement = sql`(
    (SELECT count(*) FROM ${dbSchema.userPlaylistPins} WHERE ${dbSchema.userPlaylistPins.playlistId} = ${dbSchema.playlists.id})
    + (SELECT count(*) FROM ${dbSchema.playlistFollows} WHERE ${dbSchema.playlistFollows.playlistUuid} = ${dbSchema.playlists.uuid})
  )`;

  // The count has to see the HAVING too, or the page reports a total it will
  // never show. `count(DISTINCT id)` cannot carry a HAVING on its own — it has no
  // GROUP BY — so when a size band is in play the rows are grouped first and the
  // groups counted.
  const totalCount = havingClause
    ? ((
        await db
          .select({ count: sql<number>`count(*)::int` })
          .from(
            db
              .select({ id: dbSchema.playlists.id })
              .from(dbSchema.playlists)
              .innerJoin(dbSchema.playlistOwnership, eq(dbSchema.playlistOwnership.playlistId, dbSchema.playlists.id))
              .innerJoin(dbSchema.playlistClimbs, eq(dbSchema.playlistClimbs.playlistId, dbSchema.playlists.id))
              .innerJoin(dbSchema.users, eq(dbSchema.users.id, dbSchema.playlistOwnership.userId))
              .leftJoin(dbSchema.playlistGradeSummaries, PLAYLIST_GRADE_SUMMARY_JOIN)
              .where(whereClause)
              .groupBy(dbSchema.playlists.id)
              .having(havingClause)
              .as('banded'),
          )
      )[0]?.count ?? 0)
    : ((await discoverPlaylistCountQuery().where(whereClause))[0]?.count ?? 0);

  const results = await discoverPlaylistBaseQuery()
    .where(whereClause)
    .groupBy(...DISCOVER_PLAYLIST_GROUP_BY)
    .having(havingClause)
    .orderBy(
      // 'popular' used to mean count(climbs) DESC — biggest, not popular. It is
      // now what climbers actually kept, with size as the tiebreak. That tiebreak
      // is load-bearing while pins are scarce: at 106 pins across 829 public
      // playlists most rows tie at zero engagement, and this degrades to exactly
      // the old ordering rather than going arbitrary.
      ...(input.sortBy === 'popular'
        ? [desc(engagement), desc(sql`count(DISTINCT ${dbSchema.playlistClimbs.id})`)]
        : [desc(dbSchema.playlists.createdAt)]),
      desc(dbSchema.playlists.updatedAt),
      desc(dbSchema.playlists.id),
    )
    .limit(pageSize + 1)
    .offset(page * pageSize);

  const hasMore = results.length > pageSize;
  const trimmed = hasMore ? results.slice(0, pageSize) : results;

  return {
    playlists: trimmed.map(formatPublicPlaylist),
    totalCount,
    hasMore,
  };
};

/**
 * Get playlist creators for autocomplete.
 * Returns users who have created public playlists with at least 1 climb.
 */
export const playlistCreators = async (
  _: unknown,
  {
    input,
  }: {
    input: {
      boardType: string;
      layoutId: number;
      searchQuery?: string;
    };
  },
  _ctx: ConnectionContext,
): Promise<unknown[]> => {
  validateInput(GetPlaylistCreatorsInputSchema, input, 'input');

  const conditions = [
    playlistVisibilityCondition(_ctx.isAuthenticated ? _ctx.userId : null),
    eq(dbSchema.playlists.isPublic, true),
    eq(dbSchema.playlists.boardType, input.boardType),
    or(eq(dbSchema.playlists.layoutId, input.layoutId), isNull(dbSchema.playlists.layoutId)),
    eq(dbSchema.playlistOwnership.role, 'owner'),
    playlistCreatorVisibilityCondition(_ctx.isAuthenticated ? _ctx.userId : null),
  ];

  if (input.searchQuery) {
    conditions.push(sql`LOWER(${dbSchema.users.name}) LIKE LOWER(${'%' + escapeLikePattern(input.searchQuery) + '%'})`);
  }

  const results = await db
    .select({
      userId: dbSchema.playlistOwnership.userId,
      displayName: sql<string>`COALESCE(${dbSchema.users.name}, 'Anonymous')`,
      playlistCount: sql<number>`count(DISTINCT ${dbSchema.playlists.id})::int`,
    })
    .from(dbSchema.playlists)
    .innerJoin(dbSchema.playlistOwnership, eq(dbSchema.playlistOwnership.playlistId, dbSchema.playlists.id))
    .innerJoin(dbSchema.playlistClimbs, eq(dbSchema.playlistClimbs.playlistId, dbSchema.playlists.id))
    .innerJoin(dbSchema.users, eq(dbSchema.users.id, dbSchema.playlistOwnership.userId))
    .where(and(...conditions))
    .groupBy(dbSchema.playlistOwnership.userId, dbSchema.users.name)
    .orderBy(desc(sql`count(DISTINCT ${dbSchema.playlists.id})`))
    .limit(20);

  return results;
};
