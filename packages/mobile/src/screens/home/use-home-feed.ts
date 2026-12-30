import type { CrewFeedItem } from '@boardsesh/shared-schema';
import { useCallback, useMemo, useRef } from 'react';
import { useEndReachedWhileFocused } from '../../hooks/use-end-reached-while-focused';
import { useOfflineQueryState } from '../../hooks/use-offline-query-state';
import { createFeedPageGate, requiresCrewPageTap } from '../../lib/feed/crew-page-state';
import { useCrewFeed } from '../../lib/graphql/hooks/use-crew-feed';

// Hoisted so a feed with nothing to show keeps one identity across renders.
const NO_FEED_ITEMS: CrewFeedItem[] = [];
const NO_SESSION_ID_PAGES: readonly (readonly string[])[] = [];
const PAGE_SOURCE = 'crew';

type HomeFeedOptions = {
  feedVisible: boolean;
  isAuthenticated: boolean;
  /** False until Home is first focused. */
  hasBeenFocused: boolean;
};

/** The feed under Home's sections: the crew's activity. */
export function useHomeFeed({ feedVisible, isAuthenticated, hasBeenFocused }: HomeFeedOptions) {
  const feed = useCrewFeed(isAuthenticated && hasBeenFocused && feedVisible);
  // A visibility recheck can remove every candidate from one page. Advancing
  // that cursor needs an explicit tap, not an automatic drain of sparse pages.
  const requiresManualPage = feedVisible && requiresCrewPageTap(feed.data?.pages.at(-1)?.crewFeed);
  const pageGateRef = useRef(createFeedPageGate());
  // The feed is network-only and `networkMode: 'offlineFirst'` pauses an offline
  // fetch instead of failing it, so neither `isLoading` nor `isError` ever
  // resolves — the skeleton list would sit there for good.
  const feedOffline = useOfflineQueryState(feed);

  const feedItems = useMemo<CrewFeedItem[]>(() => {
    // A hidden feed shows nothing, even with pages still cached from before.
    if (!feedVisible) {
      return NO_FEED_ITEMS;
    }
    const items = feed.data?.pages.flatMap((page) => page.crewFeed.items) ?? [];
    return [...new Map(items.map((item) => [item.id, item])).values()];
  }, [feedVisible, feed.data]);

  // The loaded session ids, a list per page: what the session cards' workout lines are asked for.
  const sessionIdPages = useMemo(() => {
    if (!feedVisible) {
      return NO_SESSION_ID_PAGES;
    }
    return (
      feed.data?.pages.map((page) =>
        page.crewFeed.items.flatMap((item) => (item.__typename === 'CrewSessionItem' ? [item.session.sessionId] : [])),
      ) ?? NO_SESSION_ID_PAGES
    );
  }, [feedVisible, feed.data]);

  const loadNextPage = useCallback(() => {
    // A disabled query still pages on request, so a hidden feed must not ask.
    if (!feedVisible || !feed.hasNextPage || feed.isFetchingNextPage || !pageGateRef.current.claim(PAGE_SOURCE)) {
      return;
    }
    // Promise cleanup still runs after unmount. A remount owns a fresh ref, so
    // this completion can only release the old instance's gate.
    void feed.fetchNextPage().finally(() => {
      pageGateRef.current.release(PAGE_SOURCE);
    });
  }, [feedVisible, feed.hasNextPage, feed.isFetchingNextPage, feed.fetchNextPage]);
  const handleEndReached = useEndReachedWhileFocused(() => (requiresManualPage ? undefined : loadNextPage()));

  return { feed, feedItems, sessionIdPages, feedOffline, requiresManualPage, loadNextPage, handleEndReached };
}
