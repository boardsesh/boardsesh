import { eq, and, desc, sql, type SQL } from 'drizzle-orm';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import * as dbSchema from '@boardsesh/db/schema';
import { validateInput } from '../../shared/helpers';
import { SearchPlaylistsInputSchema } from '../../../../validation/schemas';
import { formatPublicPlaylist, playlistVisibilityCondition } from '../helpers/enrichment';
import {
  PUBLIC_PLAYLIST_GROUP_BY,
  publicPlaylistBaseQuery,
  publicPlaylistCountQuery,
  playlistCreatorVisibilityCondition,
  playlistOnLayoutCondition,
} from './discover';
import { escapeLikePattern } from '../../../../utils/like-pattern';
import { findPlaylistCreators, type PlaylistCreatorRow } from './playlist-creator-search';

/** How many climbers the Climbers section shows. */
const SEARCH_CREATOR_LIMIT = 10;

/** Primary-key join `playlistOnLayoutCondition` reads, as Discover joins it. Never multiplies a playlist. */
const LAYOUT_SUMMARY_JOIN = eq(dbSchema.playlistLayoutSummaries.playlistId, dbSchema.playlists.id);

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

  const whereClause = and(
    ...conditions,
    eq(dbSchema.playlistOwnership.role, 'owner'),
    playlistCreatorVisibilityCondition(viewerId),
  );

  const countResult = await publicPlaylistCountQuery()
    .leftJoin(dbSchema.playlistLayoutSummaries, LAYOUT_SUMMARY_JOIN)
    .where(whereClause);
  const totalCount = countResult[0]?.count || 0;

  const results = await publicPlaylistBaseQuery()
    .leftJoin(dbSchema.playlistLayoutSummaries, LAYOUT_SUMMARY_JOIN)
    .where(whereClause)
    .groupBy(...PUBLIC_PLAYLIST_GROUP_BY)
    .orderBy(
      ...preferenceOrder(validatedInput.preferBoardType, validatedInput.preferLayoutId),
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

/**
 * 2 on the preferred layout, 1 elsewhere on the preferred board type, 0 on any
 * other board. The summary's layout is read through max() because the query is
 * grouped by playlist and the summary has one row per playlist.
 */
function preferenceOrder(preferBoardType?: string | null, preferLayoutId?: number | null): SQL[] {
  if (!preferBoardType) return [];
  const onBoardType = sql`${dbSchema.playlists.boardType} = ${preferBoardType}`;
  if (preferLayoutId == null) return [desc(sql`CASE WHEN ${onBoardType} THEN 1 ELSE 0 END`)];
  const effectiveLayoutId = sql`COALESCE(${dbSchema.playlists.layoutId}, max(${dbSchema.playlistLayoutSummaries.layoutId}))`;
  return [
    desc(sql`CASE WHEN ${onBoardType} AND ${effectiveLayoutId} = ${preferLayoutId} THEN 2
      WHEN ${onBoardType} THEN 1 ELSE 0 END`),
  ];
}
