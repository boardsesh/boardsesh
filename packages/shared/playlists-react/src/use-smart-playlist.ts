import { useMemo } from 'react';
import { useInfiniteQuery, type InfiniteData, type QueryKey, type UseInfiniteQueryResult } from '@tanstack/react-query';
import {
  GET_SMART_PLAYLIST,
  type GetSmartPlaylistInput,
  type GetSmartPlaylistQueryResponse,
  type SmartPlaylistMeta,
  type SmartPlaylistResult,
  type SmartPlaylistType,
} from '@boardsesh/graphql/operations/playlists';
import type { Climb } from '@boardsesh/queue';
import { usePlaylistsAdapter, type ExecutePlaylistsGraphQL } from './adapter';
import { keepPreviousViewResults, type PlaylistClimbsView, type ViewQueryKeyLayout } from './use-playlist-climbs';

/** The active board a smart list's view reads (its active-board filters), as the request sends it. */
export type SmartPlaylistActiveBoardInput = Pick<
  GetSmartPlaylistInput,
  'activeBoardName' | 'activeAngle' | 'activeLayoutId' | 'activeSizeId' | 'activeSetIds'
>;

/** What a smart list's query key is built from. */
export type SmartPlaylistQueryKeyParts = {
  smartPlaylistType: SmartPlaylistType;
  userId: string;
  boardUuid?: string | null;
  /** The recommendation size and angle overrides. */
  sizeId?: number;
  angle?: number;
  /** The active board a view's request sends (`smartPlaylistGeometryKey`), or null when it sends none. */
  geometry?: string | null;
  view?: PlaylistClimbsView;
};

/** A smart list's key: the geometry after the board and the recommendation overrides, then the view. */
const SMART_PLAYLIST_KEY_LAYOUT: ViewQueryKeyLayout = { geometryIndex: 6, viewIndex: 7 };

/**
 * The React Query key one view of a smart list is cached under. Fixed length,
 * so the placeholder rule (`keepPreviousViewResults`) can find the geometry and
 * the view by position. The view is the object itself, which React Query hashes
 * with its keys sorted.
 */
export function smartPlaylistQueryKey({
  smartPlaylistType,
  userId,
  boardUuid,
  sizeId,
  angle,
  geometry,
  view,
}: SmartPlaylistQueryKeyParts) {
  return [
    'smartPlaylist',
    smartPlaylistType,
    userId,
    boardUuid ?? 'all',
    sizeId ?? null,
    angle ?? null,
    geometry ?? null,
    view ?? 'default',
  ] as const;
}

/**
 * The geometry segment: the active board, angle included (a view's progress and
 * rating filters read the ticks at it), or null without one. Only a request that
 * sends it carries it in its key.
 */
export function smartPlaylistGeometryKey(activeBoardInput: SmartPlaylistActiveBoardInput | undefined): string | null {
  if (!activeBoardInput?.activeBoardName) {
    return null;
  }
  const { activeBoardName, activeAngle, activeLayoutId, activeSizeId, activeSetIds } = activeBoardInput;
  return [activeBoardName, activeAngle ?? '', activeLayoutId ?? '', activeSizeId ?? '', activeSetIds ?? ''].join('|');
}

/** Which list, and which view of it, a smart list request reads. */
export type SmartPlaylistRequest = {
  smartPlaylistType: SmartPlaylistType;
  userId: string;
  /** Stable query-key segment identifying the selected board (or 'all'). */
  boardUuid?: string | null;
  /** Optional board name forwarded as the `boardName` query input. */
  boardName?: string;
  /** Optional board geometry forwarded to the existing smart-playlist input. */
  sizeId?: number;
  angle?: number;
  /** Page size per page. Defaults to 20. */
  pageSize?: number;
  /**
   * Sort and filters, on the logbook lists only (a recommendation rejects one).
   * Omit for the list's own order: the request then carries no view and no
   * active-board fields, exactly as before views.
   */
  view?: PlaylistClimbsView;
  /**
   * The active board the view's active-board filters read. Sent only with a view,
   * and always for Climb later: its rows are graded at the wall's angle.
   */
  activeBoardInput?: SmartPlaylistActiveBoardInput;
};

export type UseSmartPlaylistOptions = SmartPlaylistRequest & {
  /** True while the token is still resolving — disables the query until ready. */
  tokenLoading?: boolean;
  /** SSR-fetched first page so the hero + climbs paint without a spinner. */
  initialData?: SmartPlaylistResult | null;
  /** Whether the SSR payload still matches the live query key. Gates both
   *  `initialData` and `initialDataUpdatedAt` so they can never disagree. */
  initialDataApplicable?: boolean;
  /** Timestamp the SSR payload was fetched at, so react-query honours
   *  staleTime instead of refetching immediately (defaults to epoch). */
  initialDataUpdatedAt?: number;
  /** Override the adapter's `executeGraphQL` (used in tests). */
  executeGraphQL?: ExecutePlaylistsGraphQL;
};

export type UseSmartPlaylistResult = {
  query: UseInfiniteQueryResult<InfiniteData<SmartPlaylistResult>>;
  allClimbs: Climb[];
  meta?: SmartPlaylistMeta;
};

/**
 * The active board rides along only with a view (or on Climb later), so only
 * then is it in the key.
 */
const sendsActiveBoard = ({ view, smartPlaylistType }: Pick<SmartPlaylistRequest, 'view' | 'smartPlaylistType'>) =>
  !!view || smartPlaylistType === 'CLIMB_LATER';

/**
 * One smart list as React Query reads it: `useSmartPlaylist`'s own key, request
 * and paging. For a caller that fills the list's cache entry without mounting
 * the list, such as a shelf that wants only the first page.
 */
export function smartPlaylistPagesOptions(request: SmartPlaylistRequest, executeGraphQL: ExecutePlaylistsGraphQL) {
  const {
    smartPlaylistType,
    userId,
    boardUuid,
    boardName,
    sizeId,
    angle,
    pageSize = 20,
    view,
    activeBoardInput,
  } = request;
  const geometry = sendsActiveBoard(request) ? smartPlaylistGeometryKey(activeBoardInput) : null;
  return {
    queryKey: smartPlaylistQueryKey({ smartPlaylistType, userId, boardUuid, sizeId, angle, geometry, view }),
    queryFn: async ({ pageParam }: { pageParam: number }): Promise<SmartPlaylistResult> => {
      const input: GetSmartPlaylistInput = {
        type: smartPlaylistType,
        userId,
        page: pageParam,
        pageSize,
        ...(boardName !== undefined && { boardName }),
        ...(sizeId !== undefined && { sizeId }),
        ...(angle !== undefined && { angle }),
        // Recommendations resolve the target from this specific owned board;
        // logbook playlists ignore it.
        ...(boardUuid ? { boardUuid } : {}),
        // Nothing new without a view: the default request is the one sent
        // before views existed, which an older backend still answers.
        ...(sendsActiveBoard(request) ? activeBoardInput : {}),
        ...(view ? { view } : {}),
      };
      const response = await executeGraphQL<GetSmartPlaylistQueryResponse, { input: GetSmartPlaylistInput }>(
        GET_SMART_PLAYLIST,
        { input },
      );
      return response.smartPlaylist;
    },
    initialPageParam: 0,
    getNextPageParam: (lastPage: SmartPlaylistResult, allPages: SmartPlaylistResult[]) =>
      lastPage.hasMore ? allPages.length : undefined,
    staleTime: 5 * 60 * 1000,
  };
}

/**
 * Paginated smart-playlist climbs for a user. Flattens the infinite-query
 * pages into a single `allClimbs` list and surfaces the first page's `meta`.
 */
export function useSmartPlaylist({
  smartPlaylistType,
  userId,
  boardUuid,
  boardName,
  sizeId,
  angle,
  pageSize,
  view,
  activeBoardInput,
  tokenLoading = false,
  initialData,
  initialDataApplicable = false,
  initialDataUpdatedAt = 0,
  executeGraphQL: executeGraphQLOverride,
}: UseSmartPlaylistOptions): UseSmartPlaylistResult {
  const adapter = usePlaylistsAdapter();
  const executeGraphQL = executeGraphQLOverride ?? adapter.executeGraphQL;

  const geometryKey = sendsActiveBoard({ view, smartPlaylistType }) ? smartPlaylistGeometryKey(activeBoardInput) : null;
  // While a new view loads, the rows of the same list and board under the
  // previous view stay up (the playlist rule, at the smart key's positions). A
  // new function whenever anything but the view changes, so a showing
  // placeholder is never reused across lists or boards.
  const placeholderData = useMemo(() => {
    const keyAroundView: QueryKey = smartPlaylistQueryKey({
      smartPlaylistType,
      userId,
      boardUuid,
      sizeId,
      angle,
      geometry: geometryKey,
    });
    return (
      previousData: InfiniteData<SmartPlaylistResult, number> | undefined,
      previousQuery: { queryKey: QueryKey } | undefined,
    ) => keepPreviousViewResults(keyAroundView, previousData, previousQuery?.queryKey, SMART_PLAYLIST_KEY_LAYOUT);
  }, [smartPlaylistType, userId, boardUuid, sizeId, angle, geometryKey]);

  const query = useInfiniteQuery({
    ...smartPlaylistPagesOptions(
      { smartPlaylistType, userId, boardUuid, boardName, sizeId, angle, pageSize, view, activeBoardInput },
      executeGraphQL,
    ),
    enabled: !tokenLoading,
    placeholderData,
    // Only seed when the current query key still matches the tuple the SSR
    // payload was fetched for. Beyond the obvious first-render case this also
    // avoids re-applying stale SSR data if the user switches away from and
    // back to the default view much later.
    initialData:
      initialDataApplicable && initialData
        ? {
            pages: [initialData],
            pageParams: [0],
          }
        : undefined,
    initialDataUpdatedAt: initialDataApplicable ? initialDataUpdatedAt : 0,
  });

  const allClimbs: Climb[] = useMemo(
    () => query.data?.pages.flatMap((page) => page.climbs as Climb[]) ?? [],
    [query.data],
  );

  const meta: SmartPlaylistMeta | undefined = query.data?.pages[0]?.meta ?? initialData?.meta;

  return { query, allClimbs, meta };
}
