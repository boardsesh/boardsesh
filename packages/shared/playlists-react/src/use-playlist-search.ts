import { useCallback, useMemo, useRef } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import {
  SEARCH_PLAYLISTS,
  type DiscoverablePlaylist,
  type PlaylistCreator,
  type SearchPlaylistsInput,
  type SearchPlaylistsQueryResponse,
  type SearchPlaylistsQueryVariables,
  type SearchPlaylistsResult,
} from '@boardsesh/graphql/operations/playlists';
import { usePlaylistsAdapter, type ExecutePlaylistsGraphQL } from './adapter';

/** The search input without its page cursor. */
export type PlaylistSearchInput = Omit<SearchPlaylistsInput, 'limit' | 'offset'>;

export type UsePlaylistSearchOptions = {
  /** What to search, already debounced and trimmed. Compared by content. */
  input: PlaylistSearchInput;
  /** Rows per page. Defaults to 20. */
  pageSize?: number;
  /** Whether the search may run. It also stays off while `input.query` is blank. */
  enabled?: boolean;
  /** Override the adapter's `executeGraphQL` (used in tests). */
  executeGraphQL?: ExecutePlaylistsGraphQL;
};

export type UsePlaylistSearchResult = {
  /** Every loaded page, de-duplicated by uuid, in the server's order. */
  playlists: DiscoverablePlaylist[];
  /** The Climbers section, from the first page. */
  creators: PlaylistCreator[];
  /** Server total for the input. 0 until the first page lands. */
  totalCount: number;
  /** The first page has landed for this input. */
  isSettled: boolean;
  isLoading: boolean;
  isLoadingMore: boolean;
  hasMore: boolean;
  /** The first page failed and nothing is on screen. */
  hasError: boolean;
  /** A later page failed; the loaded rows stay. */
  hasLoadMoreError: boolean;
  /** Fetches the next page. One page per call, never a drain. */
  loadMore: () => void;
  /** Tries the failed page again. */
  retryLoadMore: () => void;
  refetch: () => void;
  /** The raw query, for the offline placard's status checks. */
  query: {
    status: 'pending' | 'error' | 'success';
    fetchStatus: 'fetching' | 'paused' | 'idle';
    data?: unknown;
    error?: unknown;
  };
};

/** The first part of the search's query key. */
export const PLAYLIST_SEARCH_QUERY_KEY = 'playlistSearch';

const EMPTY_PLAYLISTS: DiscoverablePlaylist[] = [];
const EMPTY_CREATORS: PlaylistCreator[] = [];

/** Every page's playlists in order, keeping the first copy of a uuid a shifted offset page repeats. */
export function flattenSearchPages(pages: readonly SearchPlaylistsResult[]): DiscoverablePlaylist[] {
  if (pages.length === 0) {
    return EMPTY_PLAYLISTS;
  }
  const seen = new Set<string>();
  const rows: DiscoverablePlaylist[] = [];
  for (const page of pages) {
    for (const playlist of page.playlists) {
      if (seen.has(playlist.uuid)) {
        continue;
      }
      seen.add(playlist.uuid);
      rows.push(playlist);
    }
  }
  return rows;
}

/**
 * Public playlist search across every board (#8387): playlists whose name
 * matches, ranked by the server (the preferred layout first, then the rest of
 * the preferred board type, then every other board), plus the climbers whose
 * name matches. Public, so no token. Pages are offset pages of `pageSize`.
 */
export function usePlaylistSearch({
  input,
  pageSize = 20,
  enabled = true,
  executeGraphQL: executeGraphQLOverride,
}: UsePlaylistSearchOptions): UsePlaylistSearchResult {
  const adapter = usePlaylistsAdapter();
  const executeGraphQL = executeGraphQLOverride ?? adapter.executeGraphQL;
  // Content key, so a fresh object with the same fields keeps its cache entry.
  const inputKey = JSON.stringify(input);
  const stableInput = useMemo(() => JSON.parse(inputKey) as PlaylistSearchInput, [inputKey]);
  const canSearch = enabled && stableInput.query.trim().length > 0;

  const search = useInfiniteQuery({
    queryKey: [PLAYLIST_SEARCH_QUERY_KEY, inputKey, pageSize],
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const response = await executeGraphQL<SearchPlaylistsQueryResponse, SearchPlaylistsQueryVariables>(
        SEARCH_PLAYLISTS,
        { input: { ...stableInput, limit: pageSize, offset: pageParam } },
      );
      return response.searchPlaylists;
    },
    // The next offset is how many rows the server has sent, not how many survived de-duplication.
    getNextPageParam: (lastPage, allPages) =>
      lastPage.hasMore ? allPages.reduce((sum, page) => sum + page.playlists.length, 0) : undefined,
    enabled: canSearch,
    staleTime: 60 * 1000,
  });

  const pages = search.data?.pages;
  const playlists = useMemo(() => (pages ? flattenSearchPages(pages) : EMPTY_PLAYLISTS), [pages]);
  const creators = pages?.[0]?.creators ?? EMPTY_CREATORS;
  const totalCount = pages?.[0]?.totalCount ?? 0;

  const { hasNextPage, isFetchingNextPage, fetchNextPage, isFetchNextPageError, refetch: refetchQuery } = search;
  // A list can report its end twice before the next render, and a second
  // `fetchNextPage` would cancel the first and ask again. One page at a time.
  const pageInFlightRef = useRef(false);
  const fetchOnePage = useCallback(() => {
    if (pageInFlightRef.current) {
      return;
    }
    pageInFlightRef.current = true;
    void fetchNextPage().finally(() => {
      pageInFlightRef.current = false;
    });
  }, [fetchNextPage]);
  const loadMore = useCallback(() => {
    if (!canSearch || !hasNextPage || isFetchingNextPage || isFetchNextPageError) {
      return;
    }
    fetchOnePage();
  }, [canSearch, hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchOnePage]);
  const retryLoadMore = useCallback(() => {
    if (canSearch && hasNextPage && !isFetchingNextPage) {
      fetchOnePage();
    }
  }, [canSearch, hasNextPage, isFetchingNextPage, fetchOnePage]);
  const refetch = useCallback(() => {
    void refetchQuery();
  }, [refetchQuery]);

  return {
    playlists,
    creators,
    totalCount,
    isSettled: canSearch && search.isSuccess,
    isLoading: canSearch && search.isPending,
    isLoadingMore: isFetchingNextPage,
    hasMore: !!hasNextPage && !isFetchNextPageError,
    hasError: canSearch && search.isError && !pages,
    hasLoadMoreError: isFetchNextPageError,
    loadMore,
    retryLoadMore,
    refetch,
    query: { status: search.status, fetchStatus: search.fetchStatus, data: search.data, error: search.error },
  };
}
