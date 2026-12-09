import { eq, and, or, isNull, inArray, notInArray, desc, sql, isNotNull, gte, lte, type SQL } from 'drizzle-orm';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../../../../db/client';
import * as dbSchema from '@boardsesh/db/schema';
import { validateInput } from '../../shared/helpers';
import { DiscoverPlaylistsInputSchema, GetPlaylistCreatorsInputSchema } from '../../../../validation/schemas';
import { formatPublicPlaylist, playlistVisibilityCondition } from '../helpers/enrichment';
import { escapeLikePattern } from '../../../../utils/like-pattern';
import { creatorDisplayNameSql, playlistSaveCountSql } from '../helpers/saves-and-creators';
import { findPlaylistCreators } from './playlist-creator-search';
import {
  contentVisibilityCondition,
  newBenchmarksPlaylistKey,
  playlistBoardScopeConditions,
  GENERATED_RECOMMENDATION_KIND_PART,
  NEW_BENCHMARKS_KIND,
  type GeneratedRecommendationKind,
} from '@boardsesh/db/queries';

/** A public co-owner cannot disclose another owner's restricted association. */
export const playlistCreatorVisibilityCondition = (viewerId: string | null | undefined) =>
  contentVisibilityCondition('playlist', dbSchema.playlists.uuid, dbSchema.playlistOwnership.userId, viewerId);

/** The kind part of a Boardsesh-made list's key; null on a climber's list. */
const generatedKindSql = sql`split_part(${dbSchema.playlists.generatedRecommendation}, ':', ${sql.raw(String(GENERATED_RECOMMENDATION_KIND_PART))})`;

/**
 * The Boardsesh-made lists that belong to one board setup: its cohort lists
 * (`board:layout:size:angle:kind`) and its new-benchmarks list, which is kept
 * for every size of the layout (`board:layout:0:angle:new-benchmarks`) and
 * trimmed to the size when opened.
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
 * Per `playlist_climbs` row, for a query that joins it: a row of a
 * new-benchmarks list counts only when its climb fits the board's size
 * (`playlistBoardScopeConditions`, the rule the list itself applies when
 * opened). Rows of every other playlist pass. So Discover's climb count and its
 * `minClimbs` / `maxClimbs` band read the trimmed list, and a new-benchmarks
 * list with no climb that fits the size drops out instead of opening empty: a
 * 12x12-only climb never counts for an 8x10 board. Hold sets are not in
 * Discover's input, so they still trim only on open.
 */
export function newBenchmarksClimbFitsBoardCondition(board: {
  boardType: string;
  layoutId: number;
  sizeId: number;
}): SQL {
  const { boardType, layoutId, sizeId } = board;
  return or(
    sql`${generatedKindSql} IS DISTINCT FROM ${NEW_BENCHMARKS_KIND}`,
    // A bare EXISTS fragment rather than db.select(): a WHERE helper should
    // compose SQL, not start a query on the client.
    sql`EXISTS (SELECT 1 FROM ${dbSchema.boardClimbs} WHERE ${and(
      eq(dbSchema.boardClimbs.uuid, dbSchema.playlistClimbs.climbUuid),
      eq(dbSchema.boardClimbs.boardType, boardType),
      ...playlistBoardScopeConditions({ boardName: boardType, layoutId, sizeId, setIds: [] }),
    )})`,
  )!;
}

/** The public playlist row both Discover and search return (before the grade band). */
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
  // The creator's public name, the same one their profile shows. Needs the
  // user_profiles LEFT JOIN below (one row per user, so it never multiplies).
  creatorName: creatorDisplayNameSql,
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
  dbSchema.userProfiles.displayName,
  dbSchema.playlists.generatedRecommendation,
] as const;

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
 * The grade band on a playlist card, LEFT JOINed on the summary's primary key
 * so it never multiplies rows: all null for a playlist with no graded climb.
 * Discover filters on it; Discover and search both return it.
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

/**
 * The layout most of a playlist's climbs are on, LEFT JOINed on the summary's
 * primary key so it never multiplies rows. Only read by
 * `playlistOnLayoutCondition`, for playlists with no `layout_id`.
 */
const PLAYLIST_LAYOUT_SUMMARY_JOIN = eq(dbSchema.playlistLayoutSummaries.playlistId, dbSchema.playlists.id);

/**
 * A public playlist belongs on a layout when it was made for that layout, or,
 * with no layout of its own (an Aurora or Kilter circuit sync writes none),
 * when more than half of its climbs are on it. A circuit with no climbs, or
 * split with no majority, is on no single layout; it still shows when the
 * caller leaves `layoutId` out. Needs the `PLAYLIST_LAYOUT_SUMMARY_JOIN` LEFT
 * JOIN. Issue #8387, docs/data/playlist-grade-summaries.md.
 *
 * Discovery surfaces only. The owner's own lists keep treating a null layout
 * as every layout: a circuit stays an add target on all of its owner's walls.
 */
export function playlistOnLayoutCondition(layoutId: number): SQL {
  return or(
    eq(dbSchema.playlists.layoutId, layoutId),
    and(isNull(dbSchema.playlists.layoutId), eq(dbSchema.playlistLayoutSummaries.layoutId, layoutId)),
  )!;
}

function discoverPlaylistBaseQuery() {
  return db
    .select(DISCOVER_PLAYLIST_SELECT)
    .from(dbSchema.playlists)
    .innerJoin(dbSchema.playlistOwnership, eq(dbSchema.playlistOwnership.playlistId, dbSchema.playlists.id))
    .innerJoin(dbSchema.playlistClimbs, eq(dbSchema.playlistClimbs.playlistId, dbSchema.playlists.id))
    .innerJoin(dbSchema.users, eq(dbSchema.users.id, dbSchema.playlistOwnership.userId))
    .leftJoin(dbSchema.userProfiles, eq(dbSchema.userProfiles.userId, dbSchema.users.id))
    .leftJoin(dbSchema.playlistGradeSummaries, PLAYLIST_GRADE_SUMMARY_JOIN)
    .leftJoin(dbSchema.playlistLayoutSummaries, PLAYLIST_LAYOUT_SUMMARY_JOIN);
}

function discoverPlaylistCountQuery() {
  return publicPlaylistCountQuery()
    .leftJoin(dbSchema.playlistGradeSummaries, PLAYLIST_GRADE_SUMMARY_JOIN)
    .leftJoin(dbSchema.playlistLayoutSummaries, PLAYLIST_LAYOUT_SUMMARY_JOIN);
}

// Re-export for search.ts to reuse: the same row, grade band and layout joins as Discover.
export { DISCOVER_PLAYLIST_GROUP_BY, discoverPlaylistBaseQuery, discoverPlaylistCountQuery };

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
      generatedKind?: GeneratedRecommendationKind | null;
      excludeGeneratedKinds?: GeneratedRecommendationKind[] | null;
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
    conditions.push(playlistOnLayoutCondition(input.layoutId));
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
  // One kind of mix, read from the stored key rather than the English name the
  // job gives it. A climber's list has no key, so split_part is null and drops it.
  if (input.generatedKind != null) {
    conditions.push(sql`${generatedKindSql} = ${input.generatedKind}`);
  }
  // Leave some kinds of mix out, e.g. the new-benchmarks lists from "More from
  // Boardsesh" when they have their own shelf. A climber's list has no kind and stays.
  if (input.excludeGeneratedKinds && input.excludeGeneratedKinds.length > 0) {
    conditions.push(
      or(
        isNull(dbSchema.playlists.generatedRecommendation),
        notInArray(generatedKindSql, input.excludeGeneratedKinds),
      )!,
    );
  }
  if (input.generatedRecommendation === true && input.boardType && input.layoutId != null && input.sizeId != null) {
    const board = { boardType: input.boardType, layoutId: input.layoutId, sizeId: input.sizeId };
    // With an angle, one board setup's lists; without one, every angle's.
    if (input.angle != null) {
      conditions.push(generatedPlaylistsForBoardCondition({ ...board, angle: input.angle }));
    }
    conditions.push(newBenchmarksClimbFitsBoardCondition(board));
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

  // How many climbers other than the owner saved it: the same number the card
  // shows as "Saved by N" (`saveCount`), so the order never disagrees with it.
  const engagement = playlistSaveCountSql(dbSchema.playlists, dbSchema.playlistOwnership.userId);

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
              .leftJoin(dbSchema.playlistLayoutSummaries, PLAYLIST_LAYOUT_SUMMARY_JOIN)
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
      boardType?: string | null;
      layoutId?: number | null;
      searchQuery?: string;
    };
  },
  _ctx: ConnectionContext,
): Promise<unknown[]> => {
  validateInput(GetPlaylistCreatorsInputSchema, input, 'input');
  // Without a layout, creators come from every layout of the board (or every board).
  if (!input.boardType || input.layoutId == null) {
    return findPlaylistCreators({
      viewerId: _ctx.isAuthenticated ? _ctx.userId : null,
      searchQuery: input.searchQuery,
      boardType: input.boardType,
      limit: 20,
    });
  }

  const conditions = [
    playlistVisibilityCondition(_ctx.isAuthenticated ? _ctx.userId : null),
    eq(dbSchema.playlists.isPublic, true),
    eq(dbSchema.playlists.boardType, input.boardType),
    playlistOnLayoutCondition(input.layoutId),
    eq(dbSchema.playlistOwnership.role, 'owner'),
    playlistCreatorVisibilityCondition(_ctx.isAuthenticated ? _ctx.userId : null),
  ];

  if (input.searchQuery) {
    // Either name finds them, the way people search does (`searchUsers`); the
    // row always shows the public one.
    const pattern = '%' + escapeLikePattern(input.searchQuery) + '%';
    conditions.push(
      or(
        sql`LOWER(${dbSchema.userProfiles.displayName}) LIKE LOWER(${pattern})`,
        sql`LOWER(${dbSchema.users.name}) LIKE LOWER(${pattern})`,
      )!,
    );
  }

  const results = await db
    .select({
      userId: dbSchema.playlistOwnership.userId,
      displayName: creatorDisplayNameSql,
      playlistCount: sql<number>`count(DISTINCT ${dbSchema.playlists.id})::int`,
    })
    .from(dbSchema.playlists)
    .innerJoin(dbSchema.playlistOwnership, eq(dbSchema.playlistOwnership.playlistId, dbSchema.playlists.id))
    .innerJoin(dbSchema.playlistClimbs, eq(dbSchema.playlistClimbs.playlistId, dbSchema.playlists.id))
    .innerJoin(dbSchema.users, eq(dbSchema.users.id, dbSchema.playlistOwnership.userId))
    .leftJoin(dbSchema.userProfiles, eq(dbSchema.userProfiles.userId, dbSchema.users.id))
    .leftJoin(dbSchema.playlistLayoutSummaries, PLAYLIST_LAYOUT_SUMMARY_JOIN)
    .where(and(...conditions))
    .groupBy(dbSchema.playlistOwnership.userId, dbSchema.users.name, dbSchema.userProfiles.displayName)
    .orderBy(desc(sql`count(DISTINCT ${dbSchema.playlists.id})`))
    .limit(20);

  return results;
};
