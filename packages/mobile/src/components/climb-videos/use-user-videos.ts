import { useCallback, useMemo } from 'react';
import { betaLinkIdentity } from '@boardsesh/shared-schema';
import { isLinkHidden } from '../../lib/climb-videos/gone-videos';
import { mergeVideos, type VideoCardItem } from '../../lib/climb-videos/merge-videos';
import { useUserBetaLinks, type RecentBetaVideo } from '../../lib/graphql/hooks';
import { useHostedOfClimber } from './use-hosted-of-climber';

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
  const hosted = useHostedOfClimber(userId, pageSize);
  const { posts, rows, gone, canWatch, isWaiting, hasMore } = hosted;
  const { videos: known, loadMore: loadMoreLinks, refetch: refetchLinks } = linked;
  const links = useMemo(() => shownLinks(known, gone), [known, gone]);
  const items = useMemo(
    () => mergeVideos({ posts, rows, gone, links, linkKey, hasMoreRows: hasMore || isWaiting }),
    [posts, rows, gone, links, hasMore, isWaiting],
  );

  // One page for each time the end comes in sight, and the links only after the last hosted one.
  const loadMore = hasMore ? hosted.loadMore : loadMoreLinks;
  const { refetch: refetchHosted } = hosted;
  const refetch = useCallback(() => {
    refetchLinks();
    if (canWatch) {
      void refetchHosted();
    }
  }, [refetchLinks, refetchHosted, canWatch]);
  return {
    items,
    canWatch,
    isLoading: linked.isLoading || isWaiting,
    isLoadingMore: linked.isLoadingMore || hosted.isLoadingMore,
    hasError: linked.hasError || hosted.isError,
    loadMore,
    refetch,
  };
}
