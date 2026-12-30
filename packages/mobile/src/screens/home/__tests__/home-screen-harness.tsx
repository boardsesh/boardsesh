// Shared setup for the Home screen suites: every mock, what they record, and the reset between tests.
// Import it before the screen.
import { createElement, type ReactNode } from 'react';
import { cleanup, screen } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';
import type { SettingsChange } from '../../../settings/hooks';

// Home's sections, mounted by the real layout: a card that never mounts never ran its hooks or asked for anything.
const recorded = vi.hoisted(() => ({
  crewFeedEnabled: [] as boolean[],
  sessionFeedEnabled: [] as boolean[],
  gateProps: [] as unknown[],
  betaProps: [] as Array<{ boardType: string | null; layoutId: number | null; enabled: boolean }>,
  newBenchmarksProps: [] as Array<{ boardUuid: string | null; enabled: boolean }>,
  chrome: [] as Array<{ showScopeMenu: boolean; scopeTitle: string; scopeActions: unknown[] }>,
  customizeSheet: [] as boolean[],
  selectScopeIndex: null as ((index: number) => void) | null,
  crewFeedItems: [] as Array<{ id: string; __typename: 'CrewClimbItem' }>,
  renderTarget: 'Cell' as 'Cell' | 'Measurement',
}));
const navigation = vi.hoisted(() => ({ push: vi.fn() }));
const focus = vi.hoisted(() => ({ hasBeenFocused: true }));
const account = vi.hoisted(() => ({ isAuthenticated: true }));
const homeBoardState = vi.hoisted(() => ({
  board: null as object | null,
  isResolving: false,
  boards: [] as unknown[],
}));
const refresh = vi.hoisted(() => ({
  onRefresh: null as (() => void) | null,
  refreshing: false,
  invalidateQueries: vi.fn((_filters: unknown): Promise<void> => Promise.resolve()),
  refetchFeed: vi.fn((): Promise<void> => Promise.resolve()),
  isFeedRefetching: false,
  isOnline: true,
}));
const settings = vi.hoisted(() => ({
  listeners: new Set<(change: SettingsChange) => void>(),
  values: new Map<string, unknown>(),
}));

vi.mock('../../../hooks/use-end-reached-while-focused');
// The workout data (#6903) has its own suites; these sessions carry no workout.
vi.mock('../../../components/session/workout/use-session-workout-view', () => ({
  useSessionWorkoutView: () => undefined,
  useSessionWorkoutHeadlines: () => new Map(),
}));
vi.mock('../../../settings/hooks', () => ({
  subscribeSettings: (listener: (change: SettingsChange) => void) => {
    settings.listeners.add(listener);
    return () => settings.listeners.delete(listener);
  },
  getSetting: (key: string) => settings.values.get(key) ?? null,
  setSetting: (key: string, value: unknown) => {
    settings.values.set(key, value);
    for (const listener of settings.listeners) {
      listener({ kind: 'setting', key: key as never });
    }
  },
}));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  PlatformColor: (name: string) => name,
  View: ({ children, testID }: { children?: ReactNode; testID?: string }) =>
    createElement('div', { 'data-testid': testID }, children),
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  RefreshControl: ({ onRefresh, refreshing }: { onRefresh: () => void; refreshing: boolean }) => {
    refresh.onRefresh = onRefresh;
    refresh.refreshing = refreshing;
    return null;
  },
}));
vi.mock('@shopify/flash-list', () => ({
  FlashList: ({
    data,
    ListHeaderComponent,
    ListEmptyComponent,
    refreshControl,
    renderItem,
  }: {
    data: unknown[];
    ListHeaderComponent?: ReactNode;
    ListEmptyComponent?: ReactNode;
    refreshControl?: ReactNode;
    renderItem: (entry: { item: unknown; target: 'Cell' | 'Measurement' }) => ReactNode;
  }) =>
    createElement(
      'div',
      null,
      refreshControl,
      ListHeaderComponent,
      data.length === 0 ? ListEmptyComponent : null,
      ...data.map((item, index) =>
        createElement('div', { key: index }, renderItem({ item, target: recorded.renderTarget })),
      ),
    ),
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: refresh.invalidateQueries }),
  onlineManager: { isOnline: () => refresh.isOnline },
}));
vi.mock('../../../lib/routing/scoped-navigation', () => ({
  useScopedRouter: () => ({ push: navigation.push, navigate: vi.fn() }),
}));
vi.mock('../../../hooks/use-native-root-header', () => ({ useNativeRootHeader: () => false }));
vi.mock('../../../hooks/use-has-been-focused', () => ({ useHasBeenFocused: () => focus.hasBeenFocused }));
vi.mock('../../../hooks/use-bottom-chrome-metrics', () => ({
  useBottomChromeMetrics: () => ({ scrollBottomPadding: 0 }),
}));
vi.mock('../../../hooks/use-offline-query-state', () => ({
  useOfflineQueryState: () => ({ isBlocked: false, reason: null }),
}));
vi.mock('../../../components/ReadableColumn', () => ({
  ReadableColumn: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
vi.mock('../../../components/Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('p', null, children),
}));
vi.mock('../../../components/Icon', () => ({ Icon: () => null }));
vi.mock('../../../components/Card', () => ({
  Card: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
vi.mock('../../../components/Button', () => ({
  Button: ({ title, onPress, testID }: { title: string; onPress: () => void; testID?: string }) =>
    createElement('button', { onClick: onPress, 'data-testid': testID }, title),
}));
vi.mock('../../../components/home/HomeNotices', () => ({ HomeNotices: () => null }));
vi.mock('../../../components/home/FreshBetaGate', () => ({
  FreshBetaGate: (props: unknown) => void recorded.gateProps.push(props),
}));
vi.mock('../../../components/you/SessionFeedCard', () => ({ SessionFeedCard: () => null }));
vi.mock('../../../components/feed/NewClimbFeedCard', () => ({ NewClimbFeedCard: () => null }));
vi.mock('../../../components/you/use-feed-thread', () => ({ useFeedThread: () => ({ openThread: vi.fn() }) }));
vi.mock('../../../components/feed/FeedScopeTitle', () => ({ FeedScopeTitle: () => null }));
vi.mock('../../../components/feed/HomeTopChrome', () => ({
  TOP_ISLAND_BAND: 56,
  HomeTopChrome: (props: {
    showScopeMenu: boolean;
    scopeTitle: string;
    scopeActions: unknown[];
    onSelectScopeIndex: (index: number) => void;
  }) => {
    recorded.selectScopeIndex = props.onSelectScopeIndex;
    recorded.chrome.push({
      showScopeMenu: props.showScopeMenu,
      scopeTitle: props.scopeTitle,
      scopeActions: props.scopeActions,
    });
    return null;
  },
}));
vi.mock('../../../components/OfflineState', () => ({ OfflineState: () => null }));
vi.mock('../../../components/home/HomeCustomizeSheet', () => ({
  HomeCustomizeSheet: ({ visible }: { visible: boolean }) => {
    recorded.customizeSheet.push(visible);
    return null;
  },
}));
vi.mock('../../../components/home/HomeWeekSection', () => ({
  HomeWeekSection: () => createElement('div', { 'data-testid': 'section-week' }),
}));
vi.mock('../../../components/home/gym/HomeGymSection', () => ({
  HomeGymSection: () => createElement('div', { 'data-testid': 'section-gym' }),
}));
vi.mock('../../../components/home/gym/refresh-home-gym', () => ({
  refreshHomeGym: () => refresh.invalidateQueries({ queryKey: ['homeGym'] }),
}));
vi.mock('../../../components/home/HomeSessionSection', () => ({
  HomeSessionSection: () => createElement('div', { 'data-testid': 'section-session' }),
}));
vi.mock('../../../components/home/jump-back-in/JumpBackInSection', () => ({
  JumpBackInSection: () => createElement('div', { 'data-testid': 'section-jumpBackIn' }),
}));
vi.mock('../../../components/home/HomeProjectBetaSection', () => ({
  HomeProjectBetaSection: () => createElement('div', { 'data-testid': 'section-projectBeta' }),
}));
vi.mock('../../../components/home/HomeProjectsSection', () => ({
  HomeProjectsSection: () => createElement('div', { 'data-testid': 'section-projects' }),
}));
vi.mock('../../../components/home/board-week/HomeBoardWeekSection', () => ({
  HomeBoardWeekSection: () => createElement('div', { 'data-testid': 'section-boardWeek' }),
}));
vi.mock('../../../components/home/HomeClimbLaterSection', () => ({
  HomeClimbLaterSection: () => createElement('div', { 'data-testid': 'section-climbLater' }),
}));
vi.mock('../../../components/home/HomeNewBenchmarksSection', () => ({
  HomeNewBenchmarksSection: (props: { boardUuid: string | null; enabled: boolean }) => {
    recorded.newBenchmarksProps.push(props);
    return createElement('div', { 'data-testid': 'section-newBenchmarks' });
  },
}));
vi.mock('../../../components/home/HomePlaylistsSection', () => ({
  HomePlaylistsSection: () => createElement('div', { 'data-testid': 'section-playlists' }),
}));
vi.mock('../../../components/home/HomeBetaSection', () => ({
  HomeBetaSection: (props: { boardType: string | null; layoutId: number | null; enabled: boolean }) => {
    recorded.betaProps.push(props);
    return createElement('div', { 'data-testid': 'section-beta' });
  },
}));
vi.mock('../../../components/home/HomeCrewRingsSection', () => ({
  HomeCrewRingsSection: () => createElement('div', { 'data-testid': 'section-rings' }),
}));

function feedQuery() {
  return {
    data: undefined,
    isLoading: false,
    isError: false,
    isRefetching: refresh.isFeedRefetching,
    isFetchingNextPage: false,
    hasNextPage: false,
    refetch: refresh.refetchFeed,
    fetchNextPage: vi.fn(),
  };
}
vi.mock('../../../lib/graphql/hooks/use-crew-feed', () => ({
  useCrewFeed: (enabled: boolean) => {
    recorded.crewFeedEnabled.push(enabled);
    return { ...feedQuery(), data: { pages: [{ crewFeed: { items: recorded.crewFeedItems } }] } };
  },
}));
vi.mock('../../../lib/graphql/hooks', () => ({
  useSessionGroupedFeed: (_input: unknown, enabled: boolean) => {
    recorded.sessionFeedEnabled.push(enabled);
    return feedQuery();
  },
  useBulkVoteSummaries: () => ({ data: undefined, refetch: vi.fn() }),
}));
vi.mock('../../../lib/graphql/query-keys', () => ({
  FOLLOWED_LIVE_SESSIONS_QUERY_KEY: ['followed'],
  SESSION_SUMMARY_QUERY_KEY: 'sessionSummary',
  RECENT_BETA_LINKS_QUERY_KEY: 'recentBetaLinks',
  NEW_BENCHMARKS_FOR_ME_QUERY_KEY: 'newBenchmarksForMe',
  WEEK_ON_BOARD_QUERY_KEY: 'weekOnBoard',
}));
vi.mock('@boardsesh/playlists-react', () => ({ SMART_PLAYLIST_COUNTS_QUERY_KEY: 'mySmartPlaylistCounts' }));
vi.mock('../../../lib/graphql/hooks/use-home-board', () => ({
  useHomeBoard: () => homeBoardState,
}));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => account }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: { primary: 'brand' } }),
}));
vi.mock('../../../providers/drawer-host-provider', () => ({
  useDrawerHost: () => ({ openPlayDrawer: vi.fn() }),
}));
vi.mock('../../../lib/feed-time-buckets', () => ({ dedupeSessionsById: (sessions: unknown[]) => sessions }));
vi.mock('../../../lib/feed/crew-page-state', () => ({
  createFeedPageGate: () => ({ claim: () => true, release: () => {} }),
  requiresCrewPageTap: () => false,
}));
vi.mock('../../../lib/feed/vote-summary-map', () => ({
  buildVoteSummaryMap: () => new Map(),
  voteSummaryKey: () => '',
}));
// The list-play hook has its own suite; here the cards only have to reach it.
vi.mock('../../../lib/playlists/use-tick-list-activation', () => ({ useTickListActivation: () => vi.fn() }));
vi.mock('../../../lib/haptics', () => ({ hapticLight: vi.fn() }));
vi.mock('../../../lib/session-feed-navigation', () => ({ navigateToSessionFeedItem: vi.fn() }));
vi.mock('../../../lib/profiling/HomeStartupCommit', () => ({ HomeStartupCommit: () => null }));
vi.mock('../../../lib/profiling/startup-profile', () => ({ STARTUP_PROFILING_ENABLED: false }));
vi.mock('../../../lib/profiling/startup-collector', () => ({ homeEmptyStartupOutcome: () => null }));

import { HOME_SECTIONS, homeSectionsStore } from '../../../lib/home-sections';

/** The sections on screen, top to bottom, as one line. */
function sectionOrder(): string {
  const sections = screen.queryAllByTestId(/^section-/);
  return sections.map((element) => element.getAttribute('data-testid')?.replace('section-', '')).join(' ');
}

/** Only what never refetches with a pull (Jump back in aside, which can't be hidden), and `shown`. */
function showWithoutRequests(shown: Partial<typeof HOME_SECTIONS.defaults.visible>) {
  const quiet = {
    projectBeta: false,
    playlists: false,
    newBenchmarks: false,
    boardWeek: false,
    rings: false,
    gym: false,
    feed: false,
  };
  homeSectionsStore.apply({
    ...HOME_SECTIONS.defaults,
    visible: { ...HOME_SECTIONS.defaults.visible, ...quiet, ...shown },
  });
}

function lastChrome() {
  return recorded.chrome.at(-1);
}

beforeEach(() => {
  settings.values.clear();
  homeSectionsStore.restoreDefaults();
  focus.hasBeenFocused = true;
  account.isAuthenticated = true;
  homeBoardState.board = null;
  homeBoardState.isResolving = false;
  recorded.crewFeedEnabled = [];
  recorded.sessionFeedEnabled = [];
  recorded.gateProps = [];
  recorded.betaProps = [];
  recorded.newBenchmarksProps = [];
  recorded.chrome = [];
  recorded.customizeSheet = [];
  recorded.selectScopeIndex = null;
  recorded.crewFeedItems = [];
  recorded.renderTarget = 'Cell';
  refresh.onRefresh = null;
  refresh.refreshing = false;
  navigation.push.mockClear();
  refresh.invalidateQueries.mockClear();
  refresh.invalidateQueries.mockImplementation(() => Promise.resolve());
  refresh.refetchFeed.mockReset();
  refresh.refetchFeed.mockImplementation(() => Promise.resolve());
  refresh.isFeedRefetching = false;
  refresh.isOnline = true;
});

afterEach(cleanup);

export { account, focus, homeBoardState, lastChrome, navigation, recorded, refresh, sectionOrder, showWithoutRequests };
