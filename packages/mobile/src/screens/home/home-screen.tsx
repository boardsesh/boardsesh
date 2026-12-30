import type { CrewFeedItem } from '@boardsesh/shared-schema';
import { type FlashListRef } from '@shopify/flash-list';
import { useRef } from 'react';
import { HomeCustomizeSheet } from '../../components/home/HomeCustomizeSheet';
import { HomeView } from '../../components/home/HomeView';
import { useBottomChromeMetrics } from '../../hooks/use-bottom-chrome-metrics';
import { useHideOnScroll } from '../../hooks/use-hide-on-scroll';
import { useNativeRootHeader } from '../../hooks/use-native-root-header';
import { useScrollEdgeBackdrop } from '../../hooks/use-scroll-edge-backdrop';
import { HomeStartupCommit } from '../../lib/profiling/HomeStartupCommit';
import { homeEmptyStartupOutcome } from '../../lib/profiling/startup-collector';
import { STARTUP_PROFILING_ENABLED } from '../../lib/profiling/startup-profile';
import { useScopedRouter as useRouter } from '../../lib/routing/scoped-navigation';
import { useAuth } from '../../providers/auth-provider';
import { useHomeFeed } from './use-home-feed';
import { useHomeFeedCards } from './use-home-feed-cards';
import { useHomeFeedScope } from './use-home-feed-scope';
import { useHomeHeader } from './use-home-header';
import { useHomeInvite } from './use-home-invite';
import { useHomeLayout } from './use-home-layout';
import { useHomeRefresh } from './use-home-refresh';

export function HomeScreen() {
  const nativeRootHeader = useNativeRootHeader();
  const router = useRouter();
  const { isAuthenticated } = useAuth();
  const bottomChrome = useBottomChromeMetrics();
  const listRef = useRef<FlashListRef<CrewFeedItem>>(null);
  // Tells the Material app bar when the feed has scrolled under it. `list` stays
  // undefined, and the feed listener-free, until a bar attaches.
  const scrollEdge = useScrollEdgeBackdrop();
  // The Android nav bar hides as the feed scrolls down (`useHideOnScroll`).
  const handleScroll = useHideOnScroll(scrollEdge.list?.listProps.onScroll);

  const layout = useHomeLayout();
  const { sectionLayout, feedVisible, climbingNowVisible, homeEmpty } = layout;
  const scope = useHomeFeedScope();
  const { mode, selectedBoard, scopeReady } = scope;
  const { feed, feedItems, sessionIdPages, feedOffline, requiresManualPage, loadNextPage, handleEndReached } =
    useHomeFeed({
      mode,
      feedInput: scope.feedInput,
      selectedBoardUuid: selectedBoard?.uuid ?? null,
      feedVisible,
      isAuthenticated,
      scopeReady,
    });
  const { renderItem, listExtraData, threadSheet, sessionVoteSummaries, tickVoteSummaries } = useHomeFeedCards({
    feedItems,
    sessionIdPages,
    isAuthenticated,
  });
  const { handleRefresh, sectionsRefreshing } = useHomeRefresh({
    sectionLayout,
    climbingNowVisible,
    feedVisible,
    isAuthenticated,
    feed,
    sessionVoteSummaries,
    tickVoteSummaries,
  });
  const { handleOpenInvite, inviteSheet } = useHomeInvite();
  const { header, chrome, chromeHeight } = useHomeHeader({
    nativeRootHeader,
    layout,
    scope,
    onInvite: handleOpenInvite,
    scrollEdgeBackdrop: scrollEdge.backdrop,
  });

  const resolveOutcome = () => {
    if (!feedVisible) {
      if (homeEmpty) {
        return 'empty' as const;
      }
      return 'content' as const;
    }
    return homeEmptyStartupOutcome({
      authenticated: isAuthenticated,
      blockedReason: feedOffline.isBlocked ? feedOffline.reason : null,
      loading: feed.isLoading,
      scopeReady,
      error: feed.isError,
    });
  };
  return (
    <HomeView
      isAuthenticated={isAuthenticated}
      feedItems={feedItems}
      renderItem={renderItem}
      listRef={listRef}
      listExtraData={listExtraData}
      nativeRootHeader={nativeRootHeader}
      chromeHeight={chromeHeight}
      bottomInset={bottomChrome.scrollBottomPadding}
      scrollEdge={scrollEdge.list}
      handleScroll={handleScroll}
      handleEndReached={handleEndReached}
      handleRefresh={handleRefresh}
      handleOpenCustomize={layout.handleOpenCustomize}
      handleBrowseEveryone={scope.handleBrowseEveryone}
      loadNextPage={loadNextPage}
      onSignIn={() => router.push('/auth/login')}
      header={header}
      chrome={chrome}
      overlays={
        <>
          {threadSheet}
          {inviteSheet}
          {layout.mountCustomizeSheet ? (
            <HomeCustomizeSheet visible={layout.customizeOpen} onClose={layout.handleCloseCustomize} />
          ) : null}
        </>
      }
      feedVisible={feedVisible}
      homeEmpty={homeEmpty}
      sectionsRefreshing={sectionsRefreshing}
      scopeReady={scopeReady}
      requiresManualPage={requiresManualPage}
      mode={mode}
      selectedBoard={selectedBoard}
      feedOffline={feedOffline}
      feed={feed}
      emptyMarker={STARTUP_PROFILING_ENABLED ? <HomeStartupCommit outcome={resolveOutcome()} /> : undefined}
    />
  );
}
