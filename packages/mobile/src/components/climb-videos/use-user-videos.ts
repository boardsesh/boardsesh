import { useCallback, useMemo } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { betaLinkIdentity } from '@boardsesh/shared-schema';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { isLinkHidden } from '../../lib/climb-videos/gone-videos';
import { mergeVideos, type VideoCardItem } from '../../lib/climb-videos/merge-videos';
import { useGoneVideos } from '../../lib/climb-videos/use-gone-videos';
import { userVideosKey, VIDEO_LIST_STALE_MS } from '../../lib/climb-videos/video-lists';
import { useUserBetaLinks, type RecentBetaVideo } from '../../lib/graphql/hooks';
import { userVideos } from '../../lib/video-post/climb-video-requests';
import { useAllVideoPosts } from '../../lib/video-post/use-video-posts';
import { useClimbVideoAccess } from '../video-post/use-climb-video-access';
import { NO_ROWS } from './use-hosted-on-climb';

const linkKey = ({ betaLink }: RecentBetaVideo) => betaLinkIdentity(betaLink.link);

/** Repeats go last: a video that was reported on one climb is still there for the other one it is on. */
function shownLinks(known: readonly RecentBetaVideo[], gone: ReadonlySet<string>): RecentBetaVideo[] {
  const seen = new Set<string>();
  return known.filter((video) => {
    const key = linkKey(video);
    if (seen.has(key) || isLinkHidden(gone, video.betaLink)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

export type UserVideoItem = VideoCardItem<RecentBetaVideo>;

/** A climber's videos for their profile and the See all grid: the ones posted here first, then the links. */
export function useUserVideos(userId: string | null | undefined, pageSize?: number) {
  const linked = useUserBetaLinks(userId, pageSize);
  const { canWatch, isAsking } = useClimbVideoAccess();
  const { userId: viewer } = useStoredUserId(true);
  const generation = useAuthGeneration();
  // As many as the links ask for when nobody says otherwise.
  const limit = pageSize ?? 20;
  const hosted = useInfiniteQuery({
    queryKey: userVideosKey(generation, userId, limit),
    queryFn: ({ pageParam }) => userVideos(userId ?? '', limit, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => (last.length < limit ? undefined : pages.length * limit),
    enabled: canWatch && Boolean(userId),
    staleTime: VIDEO_LIST_STALE_MS,
  });
  const posts = useAllVideoPosts(Boolean(userId) && viewer === userId);
  const gone = useGoneVideos();
  const { data, hasNextPage, isFetchingNextPage, fetchNextPage, refetch: refetchHosted } = hosted;
  const rows = useMemo(() => (canWatch ? data?.pages.flat() : undefined) ?? NO_ROWS, [canWatch, data]);
  const isWaitingForHosted = isAsking || (canWatch && hosted.isLoading && hosted.failureCount === 0);
  const hasMoreRows = canWatch && hasNextPage && !hosted.isError;
  const { videos: known, loadMore: loadMoreLinks, refetch: refetchLinks } = linked;
  const links = useMemo(() => shownLinks(known, gone), [known, gone]);
  const items = useMemo(
    () => mergeVideos({ posts, rows, gone, links, linkKey, hasMoreRows: hasMoreRows || isWaitingForHosted }),
    [posts, rows, gone, links, hasMoreRows, isWaitingForHosted],
  );

  // One page for each time the end comes in sight, and the links only after the last hosted one.
  const loadMore = useCallback(() => {
    if (!hasMoreRows) {
      loadMoreLinks();
    } else {
      void fetchNextPage({ cancelRefetch: false });
    }
  }, [hasMoreRows, fetchNextPage, loadMoreLinks]);
  const refetch = useCallback(() => {
    refetchLinks();
    if (canWatch) {
      void refetchHosted();
    }
  }, [refetchLinks, refetchHosted, canWatch]);
  return {
    items,
    canWatch,
    isLoading: linked.isLoading || isWaitingForHosted,
    isLoadingMore: linked.isLoadingMore || isFetchingNextPage,
    hasError: linked.hasError || (canWatch && hosted.isError),
    loadMore,
    refetch,
  };
}
