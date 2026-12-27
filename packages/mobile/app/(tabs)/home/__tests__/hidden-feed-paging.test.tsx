// @vitest-environment jsdom
import { createElement } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Android keeps Home mounted behind the other tabs, where its feed reports the
// end after every page (#8886). The real focus hook runs here; the list is a recorder.
const tab = vi.hoisted(() => ({ focused: true, focusEffect: undefined as (() => void) | undefined }));
const list = vi.hoisted(() => ({ reachEnd: () => {}, tapLoadMore: () => {} }));
const crewFeed = vi.hoisted(() => ({
  fetchNextPage: vi.fn(() => Promise.resolve()),
  lastPageItems: [{ id: 'climb' }],
}));

vi.mock('expo-router', () => {
  const navigation = { isFocused: () => tab.focused };
  return {
    useNavigation: () => navigation,
    useFocusEffect: (effect: () => void) => {
      tab.focusEffect = effect;
    },
  };
});
vi.mock('../../../../src/components/home/HomeView', () => ({
  HomeView: (props: { handleEndReached: () => void; loadNextPage: () => void }) => {
    list.reachEnd = props.handleEndReached;
    list.tapLoadMore = props.loadNextPage;
    return null;
  },
}));
vi.mock('../../../../src/lib/graphql/hooks/use-crew-feed', () => ({
  useCrewFeed: () => ({
    data: { pages: [{ crewFeed: { items: crewFeed.lastPageItems, hasMore: true } }] },
    hasNextPage: true,
    isFetchingNextPage: false,
    fetchNextPage: crewFeed.fetchNextPage,
  }),
}));
vi.mock('../../../../src/lib/graphql/hooks', () => ({
  useSessionGroupedFeed: () => ({ data: undefined, hasNextPage: false }),
  useBulkVoteSummaries: () => ({ data: undefined }),
}));
vi.mock('../../../../src/lib/graphql/query-keys', () => ({
  FOLLOWED_LIVE_SESSIONS_QUERY_KEY: ['followed'],
  SESSION_SUMMARY_QUERY_KEY: 'sessionSummary',
  RECENT_BETA_LINKS_QUERY_KEY: 'recentBetaLinks',
  NEW_BENCHMARKS_FOR_ME_QUERY_KEY: 'newBenchmarksForMe',
}));
vi.mock('../../../../src/lib/graphql/hooks/use-home-board', () => ({
  useHomeBoard: () => ({ board: null, isResolving: false, boards: [] }),
}));
vi.mock('../../../../src/lib/home-sections', () => ({
  useHomeSectionLayout: () => ({ visible: { feed: true } }),
  visibleTopHomeSections: () => [],
}));
vi.mock('../../../../src/providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock('@boardsesh/playlists-react', () => ({ SMART_PLAYLIST_COUNTS_QUERY_KEY: 'counts' }));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('react-native', () => ({ View: () => null }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock('../../../../src/components/session/workout/use-session-workout-view', () => ({
  useSessionWorkoutHeadlines: () => new Map(),
}));
vi.mock('../../../../src/hooks/use-board-visibility', () => ({ useIsBoardConfigVisible: () => () => true }));
vi.mock('../../../../src/hooks/use-bottom-chrome-metrics', () => ({
  useBottomChromeMetrics: () => ({ scrollBottomPadding: 0 }),
}));
vi.mock('../../../../src/hooks/use-has-been-focused', () => ({ useHasBeenFocused: () => true }));
vi.mock('../../../../src/hooks/use-hide-on-scroll', () => ({ useHideOnScroll: () => undefined }));
vi.mock('../../../../src/hooks/use-native-root-header', () => ({ useNativeRootHeader: () => false }));
vi.mock('../../../../src/hooks/use-offline-query-state', () => ({
  useOfflineQueryState: () => ({ isBlocked: false, reason: null }),
}));
vi.mock('../../../../src/hooks/use-scroll-edge-backdrop', () => ({ useScrollEdgeBackdrop: () => ({}) }));
vi.mock('../../../../src/lib/gym-map/use-full-screen-gym-map', () => ({
  useFullScreenGymMap: () => false,
  useOpenGymFinder: () => vi.fn(),
}));
vi.mock('../../../../src/lib/haptics', () => ({ hapticLight: vi.fn() }));
vi.mock('../../../../src/lib/playlists/use-tick-list-activation', () => ({ useTickListActivation: () => vi.fn() }));
vi.mock('../../../../src/lib/routing/scoped-navigation', () => ({ useScopedRouter: () => ({ push: vi.fn() }) }));
vi.mock('../../../../src/lib/session-feed-navigation', () => ({ navigateToSessionFeedItem: vi.fn() }));
vi.mock('../../../../src/components/feed/HomeTopChrome', () => ({ TOP_ISLAND_BAND: 56, HomeTopChrome: () => null }));
vi.mock('../../../../src/components/feed/NewClimbFeedCard', () => ({ NewClimbFeedCard: () => null }));
vi.mock('../../../../src/components/home/HomeCustomizeSheet', () => ({ HomeCustomizeSheet: () => null }));
vi.mock('../../../../src/components/home/HomeHeaderView', () => ({ HomeHeaderView: () => null }));
vi.mock('../../../../src/components/home/HomeSections', () => ({ HomeSections: () => null }));
vi.mock('../../../../src/components/home/HomeNotices', () => ({ HomeNotices: () => null }));
vi.mock('../../../../src/components/home/home-scope-menu', () => ({
  buildHomeScopeMenu: () => ({ title: '', actions: [], onSelectIndex: () => {} }),
}));
vi.mock('../../../../src/components/session-screen/InviteSheet', () => ({ InviteSheet: () => null }));
vi.mock('../../../../src/components/you/use-feed-thread', () => ({
  useFeedThread: () => ({ openThread: vi.fn(), threadSheet: null }),
}));
vi.mock('../../../../src/components/you/SessionFeedCard', () => ({ SessionFeedCard: () => null }));
vi.mock('../../../../src/lib/profiling/HomeStartupCommit', () => ({ HomeStartupCommit: () => null }));
vi.mock('../../../../src/lib/profiling/startup-profile', () => ({ STARTUP_PROFILING_ENABLED: false }));
vi.mock('../../../../src/lib/profiling/startup-collector', () => ({ homeEmptyStartupOutcome: () => null }));

import HomeTab from '../index';

const reachEnd = () => act(async () => list.reachEnd());

describe('Home feed paging', () => {
  beforeEach(() => {
    tab.focused = true;
    crewFeed.lastPageItems = [{ id: 'climb' }];
    crewFeed.fetchNextPage.mockClear();
  });
  afterEach(cleanup);

  it('loads the next page when a climber reaches the end', async () => {
    render(createElement(HomeTab));
    await reachEnd();
    expect(crewFeed.fetchNextPage).toHaveBeenCalledOnce();
  });

  it('loads nothing behind another tab, then one page on return', async () => {
    render(createElement(HomeTab));
    tab.focused = false;
    await reachEnd();
    await reachEnd();
    expect(crewFeed.fetchNextPage).not.toHaveBeenCalled();
    tab.focused = true;
    await act(async () => tab.focusEffect?.());
    expect(crewFeed.fetchNextPage).toHaveBeenCalledOnce();
  });

  it('still waits for a tap after an empty page', async () => {
    crewFeed.lastPageItems = [];
    render(createElement(HomeTab));
    await reachEnd();
    expect(crewFeed.fetchNextPage).not.toHaveBeenCalled();
    await act(async () => list.tapLoadMore());
    expect(crewFeed.fetchNextPage).toHaveBeenCalledOnce();
  });
});
