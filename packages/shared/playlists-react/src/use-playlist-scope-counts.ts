import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import {
  GET_PLAYLIST_SCOPE_COUNTS,
  type GetPlaylistScopeCountsQueryResponse,
  type GetPlaylistScopeCountsQueryVariables,
  type PlaylistScopeCounts,
} from '@boardsesh/graphql/operations/playlists';
import { usePlaylistsAdapter, type ExecutePlaylistsGraphQL } from './adapter';

export type UsePlaylistScopeCountsOptions = {
  /** The active board type. No board, no counts: the query stays off. */
  boardType?: string;
  /** The active layout. Omitted, `layoutCount` is 0 and every layout is in `otherLayouts`. */
  layoutId?: number;
  /** Whether the query may run. Discover only asks when a shelf runs short. */
  enabled?: boolean;
  /** Override the adapter's `executeGraphQL` (used in tests). */
  executeGraphQL?: ExecutePlaylistsGraphQL;
};

/** The first part of the counts' query key. */
export const PLAYLIST_SCOPE_COUNTS_QUERY_KEY = 'playlistScopeCounts';

/**
 * How many community playlists there are on this layout, this board type and
 * every board: what Discover offers when the climber's own board has few
 * ("Other MoonBoard sets · 3", "All boards · 2,140"). Public, so no token.
 * Cached for five minutes: the numbers move slowly.
 */
export function usePlaylistScopeCounts({
  boardType,
  layoutId,
  enabled = true,
  executeGraphQL: executeGraphQLOverride,
}: UsePlaylistScopeCountsOptions): UseQueryResult<PlaylistScopeCounts> {
  const adapter = usePlaylistsAdapter();
  const executeGraphQL = executeGraphQLOverride ?? adapter.executeGraphQL;
  return useQuery({
    queryKey: [PLAYLIST_SCOPE_COUNTS_QUERY_KEY, boardType ?? null, layoutId ?? null],
    queryFn: async () => {
      const response = await executeGraphQL<GetPlaylistScopeCountsQueryResponse, GetPlaylistScopeCountsQueryVariables>(
        GET_PLAYLIST_SCOPE_COUNTS,
        { input: { boardType: boardType ?? '', ...(layoutId !== undefined && { layoutId }) } },
      );
      return response.playlistScopeCounts;
    },
    enabled: enabled && !!boardType,
    staleTime: 5 * 60 * 1000,
  });
}
