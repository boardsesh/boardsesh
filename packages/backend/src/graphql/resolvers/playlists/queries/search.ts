import { eq, and, asc, desc, isNotNull, isNull, sql, type SQL } from 'drizzle-orm';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import * as dbSchema from '@boardsesh/db/schema';
import { validateInput } from '../../shared/helpers';
import { SearchPlaylistsInputSchema } from '../../../../validation/schemas';
import { formatPublicPlaylist, playlistVisibilityCondition } from '../helpers/enrichment';
import {
  DISCOVER_PLAYLIST_GROUP_BY,
  discoverPlaylistBaseQuery,
  discoverPlaylistCountQuery,
  playlistCreatorVisibilityCondition,
  playlistOnLayoutCondition,
} from './discover';
import { escapeLikePattern } from '../../../../utils/like-pattern';
import { playlistSaveCountSql } from '../helpers/saves-and-creators';
import { findPlaylistCreators, type PlaylistCreatorRow } from './playlist-creator-search';

/** How many climbers the Climbers section shows. */
const SEARCH_CREATOR_LIMIT = 10;

type SearchPlaylistsPage = {
  playlists: unknown[];
  totalCount: number;
  hasMore: boolean;
  /** graphql-js calls a function-valued property for its field, so creators are only searched when selected. */
  creators: () => Promise<PlaylistCreatorRow[]>;
};

/**
 * Search public playlists globally by name.
 * No authentication required.
 *
 * `boardType` / `layoutId` filter. `preferBoardType` / `preferLayoutId` rank
 * instead: the climber's own layout first, then the rest of their board type,
 * then every other board, so a search never hides a good list on another wall.
 * The layout rule is Discover's (`playlistOnLayoutCondition`).
 *
 * Order, first key first: how well the name matches (`nameMatchRank`), lists a
 * climber made before Boardsesh mixes, the board preference above, how many
 * climbers saved it, then size, age and id so pages never shuffle.
 * `generatedRecommendation` filters to one kind (true: only mixes) and the
 * total counts the same rows; omitted keeps both, as before.
 */
export const searchPlaylists = async (
  _: unknown,
  { input }: { input: unknown },
  _ctx: ConnectionContext,
): Promise<SearchPlaylistsPage> => {
  const validatedInput = validateInput(SearchPlaylistsInputSchema, input, 'input');
  const viewerId = _ctx.isAuthenticated ? _ctx.userId : null;

  const limit = validatedInput.limit ?? 20;
  const offset = validatedInput.offset ?? 0;

  const conditions: SQL[] = [eq(dbSchema.playlists.isPublic, true), playlistVisibilityCondition(viewerId)];

  // Name filter (required, ILIKE partial match)
  const escapedQuery = escapeLikePattern(validatedInput.query);
  conditions.push(sql`LOWER(${dbSchema.playlists.name}) LIKE LOWER(${'%' + escapedQuery + '%'})`);

  if (validatedInput.boardType) {
    conditions.push(eq(dbSchema.playlists.boardType, validatedInput.boardType));
  }
  if (validatedInput.layoutId != null) {
    conditions.push(playlistOnLayoutCondition(validatedInput.layoutId));
  }
  if (validatedInput.generatedRecommendation != null) {
    conditions.push(
      validatedInput.generatedRecommendation
        ? isNotNull(dbSchema.playlists.generatedRecommendation)
        : isNull(dbSchema.playlists.generatedRecommendation),
    );
  }

  const whereClause = and(
    ...conditions,
    eq(dbSchema.playlistOwnership.role, 'owner'),
    playlistCreatorVisibilityCondition(viewerId),
  );

  // Discover's own row: the grade band (`gradeSummary`) and the layout summary
  // `playlistOnLayoutCondition` reads, both primary-key LEFT JOINs that never
  // multiply a playlist.
  const countResult = await discoverPlaylistCountQuery().where(whereClause);
  const totalCount = countResult[0]?.count || 0;

  const results = await discoverPlaylistBaseQuery()
    .where(whereClause)
    .groupBy(...DISCOVER_PLAYLIST_GROUP_BY)
    .orderBy(
      desc(nameMatchRank(validatedInput.query)),
      // false sorts first: a climber's list (no key) before a Boardsesh mix.
      asc(isNotNull(dbSchema.playlists.generatedRecommendation)),
      ...preferenceOrder(validatedInput.preferBoardType, validatedInput.preferLayoutId),
      // "Saved by N" on the row, the same number the popular Discover sort uses.
      // Correlated: it runs once per matching playlist, after the name filter.
      desc(playlistSaveCountSql(dbSchema.playlists, dbSchema.playlistOwnership.userId)),
      desc(sql`count(DISTINCT ${dbSchema.playlistClimbs.id})`),
      desc(dbSchema.playlists.createdAt),
      desc(dbSchema.playlists.id),
    )
    .limit(limit + 1)
    .offset(offset);

  const hasMore = results.length > limit;
  const trimmed = hasMore ? results.slice(0, limit) : results;

  return {
    playlists: trimmed.map(formatPublicPlaylist),
    totalCount,
    hasMore,
    creators: () =>
      // The Climbers section belongs to the first page; a later page of playlists repeats nothing.
      offset > 0
        ? Promise.resolve([])
        : findPlaylistCreators({
            viewerId,
            searchQuery: validatedInput.query,
            boardType: validatedInput.boardType,
            preferBoardType: validatedInput.preferBoardType,
            limit: SEARCH_CREATOR_LIMIT,
          }),
  };
};

/** ASCII punctuation, each escaped with a backslash so a Postgres regex reads it literally. */
const REGEX_PUNCTUATION = /[!-/:-@[-`{-~]/g;

/**
 * How well a playlist's name matches the query, case-insensitively: 3 the whole
 * name, 2 its start, 1 the start of a later word ("Morning crimps" for "crimp"),
 * 0 anywhere else. A word starts after any character that is not a letter or
 * digit, so "TB2/Crimps" and "(crimps)" count. Every row already matched the
 * `%query%` filter, so this only orders the matches; it reads no index.
 */
function nameMatchRank(query: string): SQL<number> {
  const name = sql`lower(${dbSchema.playlists.name})`;
  const prefixPattern = escapeLikePattern(query) + '%';
  const wordStartPattern = '(^|[^[:alnum:]])' + query.replace(REGEX_PUNCTUATION, '\\$&');
  return sql<number>`CASE
    WHEN ${name} = lower(${query}) THEN 3
    WHEN ${name} LIKE lower(${prefixPattern}) THEN 2
    WHEN ${name} ~ lower(${wordStartPattern}) THEN 1
    ELSE 0 END`;
}

/**
 * 2 on the preferred layout, 1 elsewhere on the preferred board type, 0 on any
 * other board. The summary's layout is read through max() because the query is
 * grouped by playlist and the summary has one row per playlist.
 */
function preferenceOrder(preferBoardType?: string | null, preferLayoutId?: number | null): SQL[] {
  if (!preferBoardType) {
    return [];
  }
  const onBoardType = sql`${dbSchema.playlists.boardType} = ${preferBoardType}`;
  if (preferLayoutId == null) {
    return [desc(sql`CASE WHEN ${onBoardType} THEN 1 ELSE 0 END`)];
  }
  const effectiveLayoutId = sql`COALESCE(${dbSchema.playlists.layoutId}, max(${dbSchema.playlistLayoutSummaries.layoutId}))`;
  return [
    desc(sql`CASE WHEN ${onBoardType} AND ${effectiveLayoutId} = ${preferLayoutId} THEN 2
      WHEN ${onBoardType} THEN 1 ELSE 0 END`),
  ];
}
