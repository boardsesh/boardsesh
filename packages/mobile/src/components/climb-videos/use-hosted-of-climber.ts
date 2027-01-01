import { useCallback, useMemo } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { useGoneVideos } from '../../lib/climb-videos/use-gone-videos';
import { userVideosKey, VIDEO_LIST_STALE_MS } from '../../lib/climb-videos/video-lists';
import { userVideos } from '../../lib/video-post/climb-video-requests';
import { useAllVideoPosts } from '../../lib/video-post/use-video-posts';
import { useClimbVideoAccess } from '../video-post/use-climb-video-access';
import { NO_ROWS } from './use-hosted-on-climb';

/** As many as the links ask for when nobody says otherwise. */
const PAGE_SIZE = 20;

/**
 * The videos a climber posted here, a page at a time. Asks nothing for whoever can't watch them. Two that ask
 * for the same page size share one list, so the player goes on where the shelf or the grid stopped.
 */
export function useHostedOfClimber(userId: string | null | undefined, limit = PAGE_SIZE, restrictedProfile = false) {
  const { canWatch, isAsking } = useClimbVideoAccess();
  const { userId: viewer } = useStoredUserId(true);
  const generation = useAuthGeneration();
  const key = userVideosKey(generation, userId, limit);
  const query = useInfiniteQuery({
    // An in-flight follower request must never answer a restricted shelf.
    queryKey: restrictedProfile ? [...key, 'restricted'] : key,
    queryFn: ({ pageParam }) => userVideos(userId ?? '', limit, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => (last.length < limit ? undefined : pages.length * limit),
    enabled: canWatch && Boolean(userId),
    staleTime: restrictedProfile ? 0 : VIDEO_LIST_STALE_MS,
  });
  const { data, isLoading, isError, isRefetching, failureCount, hasNextPage, fetchNextPage, refetch } = query;
  const posts = useAllVideoPosts(Boolean(userId) && viewer === userId);
  const gone = useGoneVideos();
  const fresh = !restrictedProfile || (query.isFetchedAfterMount && query.isSuccess);
  const showRows = canWatch && fresh;
  const rows = useMemo(() => (showRows ? data?.pages.flat() : undefined) ?? NO_ROWS, [showRows, data]);
  const loadMore = useCallback(() => void fetchNextPage({ cancelRefetch: false }), [fetchNextPage]);
  return {
    posts,
    rows,
    gone,
    canWatch,
    /** The first failure is enough to go on without them: the retries can take a while. */
    isWaiting: isAsking || (canWatch && (isLoading || (!fresh && query.isFetching)) && failureCount === 0),
    /** The first page is in, or there is none to come. */
    isKnown: !isAsking && (!canWatch || (fresh && data !== undefined)),
    hasMore: showRows && hasNextPage && !isError,
    isLoadingMore: query.isFetchingNextPage,
    isError: canWatch && isError,
    isRefetching: canWatch && isRefetching,
    loadMore,
    refetch,
  };
}
