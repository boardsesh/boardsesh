import { useCallback, useEffect, useMemo, useRef } from 'react';
import { betaLinkIdentity } from '@boardsesh/shared-schema';
import { isLinkHidden } from '../../lib/climb-videos/gone-videos';
import { mergeVideos, type VideoCardItem } from '../../lib/climb-videos/merge-videos';
import { useUserBetaLinks, type RecentBetaVideo } from '../../lib/graphql/hooks';
import { useHostedOfClimber } from './use-hosted-of-climber';

const linkKey = ({ betaLink }: RecentBetaVideo) => betaLinkIdentity(betaLink.link);
const linkOf = ({ betaLink }: RecentBetaVideo) => betaLink;

export type UserVideoItem = VideoCardItem<RecentBetaVideo>;

/** A climber's videos for their profile and the See all grid: the ones posted here first, then the links. */
export function useUserVideos(userId: string | null | undefined, pageSize?: number, restrictedProfile = false) {
  const linked = useUserBetaLinks(userId, pageSize);
  const hosted = useHostedOfClimber(userId, pageSize, restrictedProfile);
  const { posts, rows, gone, canWatch, isWaiting, hasMore } = hosted;
  const { videos: known, loadMore: loadMoreLinks, refetch: refetchLinks } = linked;
  const links = useMemo(() => known.filter(({ betaLink }) => !isLinkHidden(gone, betaLink)), [known, gone]);
  const items = useMemo(
    () => mergeVideos({ posts, rows, gone, links, linkKey, linkOf, hasMoreRows: hasMore || isWaiting }),
    [posts, rows, gone, links, hasMore, isWaiting],
  );

  // One page for each time the end comes in sight, and the links only after the last hosted one.
  const loadNext = hasMore ? hosted.loadMore : loadMoreLinks;
  const isLoadingMore = linked.isLoadingMore || hosted.isLoadingMore;
  const shownBefore = useRef<number | null>(null);
  const loadMore = useCallback(() => {
    shownBefore.current = items.length;
    loadNext();
  }, [items.length, loadNext]);
  // A list that got no longer doesn't say again that its end is in sight, so a page of links that all fold
  // into videos would be the last. One more page then, and only one for each time the end was reached.
  useEffect(() => {
    if (isLoadingMore || shownBefore.current === null) {
      return;
    }
    const before = shownBefore.current;
    shownBefore.current = null;
    if (items.length === before) {
      loadNext();
    }
    // Only when a page has come in: what else changes the list says nothing about that page.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoadingMore]);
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
    isLoadingMore,
    hasError: linked.hasError || hosted.isError,
    loadMore,
    refetch,
  };
}
