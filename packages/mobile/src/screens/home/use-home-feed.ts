import type { CrewFeedItem } from '@boardsesh/shared-schema';
import { useCallback, useMemo, useRef } from 'react';
import { useEndReachedWhileFocused } from '../../hooks/use-end-reached-while-focused';
import { useOfflineQueryState } from '../../hooks/use-offline-query-state';
import { dedupeSessionsById } from '../../lib/feed-time-buckets';
import { createFeedPageGate, requiresCrewPageTap } from '../../lib/feed/crew-page-state';
import type { FeedMode } from '../../lib/feed/feed-scope';
import { useSessionGroupedFeed } from '../../lib/graphql/hooks';
import { useCrewFeed } from '../../lib/graphql/hooks/use-crew-feed';

// Hoisted so a feed with nothing to show keeps one identity across renders.
const NO_FEED_ITEMS: CrewFeedItem[] = [];
const NO_SESSION_ID_PAGES: readonly (readonly string[])[] = [];

type HomeFeedOptions = {
  mode: FeedMode;
  feedInput: Parameters<typeof useSessionGroupedFeed>[0];
  selectedBoardUuid: string | null;
  feedVisible: boolean;
  isAuthenticated: boolean;
  scopeReady: boolean;
};

/** The feed under Home's sections: the crew's activity, or one board's or everyone's sessions. */
export function useHomeFeed({
  mode,
  feedInput,
  selectedBoardUuid,
  feedVisible,
  isAuthenticated,
  scopeReady,
}: HomeFeedOptions) {
  const feedEnabled = isAuthenticated && scopeReady && feedVisible;
  const sessionFeed = useSessionGroupedFeed(feedInput, feedEnabled && mode === 'gym');
  const crewFeed = useCrewFeed(feedEnabled && mode === 'crew');
  const feed = mode === 'crew' ? crewFeed : sessionFeed;
  // A visibility recheck can remove every candidate from one page. Advancing
  // that cursor needs an explicit tap, not an automatic drain of sparse pages.
  const lastCrewPage = crewFeed.data?.pages.at(-1)?.crewFeed;
  const requiresManualPage = feedVisible && mode === 'crew' && requiresCrewPageTap(lastCrewPage);
  const pageGateRef = useRef(createFeedPageGate());
  const pageSource = mode === 'crew' ? 'crew' : `gym:${selectedBoardUuid ?? 'everyone'}`;
  // The feed is network-only and `networkMode: 'offlineFirst'` pauses an offline
  // fetch instead of failing it, so neither `isLoading` nor `isError` ever
  // resolves — the skeleton list would sit there for good.
  const feedOffline = useOfflineQueryState(feed);

  const feedItems = useMemo<CrewFeedItem[]>(() => {
    // A hidden feed shows nothing, even with pages still cached from before.
    if (!feedVisible) {
      return NO_FEED_ITEMS;
    }
    if (mode === 'crew') {
      const items = crewFeed.data?.pages.flatMap((page) => page.crewFeed.items) ?? [];
      return [...new Map(items.map((item) => [item.id, item])).values()];
    }
    return dedupeSessionsById(sessionFeed.data?.pages.flatMap((page) => page.sessionGroupedFeed.sessions) ?? []).map(
      (session) => ({
        __typename: 'CrewSessionItem',
        id: `session:${session.sessionId}`,
        occurredAt: session.lastTickAt,
        session,
      }),
    );
  }, [feedVisible, mode, crewFeed.data, sessionFeed.data]);

  // The loaded session ids, a list per page: what the session cards' workout lines are asked for.
  const sessionIdPages = useMemo(() => {
    if (!feedVisible) {
      return NO_SESSION_ID_PAGES;
    }
    if (mode === 'crew') {
      return (
        crewFeed.data?.pages.map((page) =>
          page.crewFeed.items.flatMap((item) =>
            item.__typename === 'CrewSessionItem' ? [item.session.sessionId] : [],
          ),
        ) ?? NO_SESSION_ID_PAGES
      );
    }
    return (
      sessionFeed.data?.pages.map((page) => page.sessionGroupedFeed.sessions.map((session) => session.sessionId)) ??
      NO_SESSION_ID_PAGES
    );
  }, [feedVisible, mode, crewFeed.data, sessionFeed.data]);

  const loadNextPage = useCallback(() => {
    // A disabled query still pages on request, so a hidden feed must not ask.
    if (!feedVisible || !feed.hasNextPage || feed.isFetchingNextPage || !pageGateRef.current.claim(pageSource)) {
      return;
    }
    // Promise cleanup still runs after unmount. A remount owns a fresh ref, so
    // this completion can only release the old instance's gate.
    void feed.fetchNextPage().finally(() => {
      pageGateRef.current.release(pageSource);
    });
  }, [feedVisible, feed.hasNextPage, feed.isFetchingNextPage, feed.fetchNextPage, pageSource]);
  const handleEndReached = useEndReachedWhileFocused(() => (requiresManualPage ? undefined : loadNextPage()));

  return { feed, feedItems, sessionIdPages, feedOffline, requiresManualPage, loadNextPage, handleEndReached };
}
