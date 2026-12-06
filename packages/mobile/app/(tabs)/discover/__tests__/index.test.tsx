// @vitest-environment jsdom
vi.mock('../../../../src/components/AccessibleTextInput', async () => {
  const { TextInput } = await import('react-native');
  return { AccessibleTextInput: TextInput };
});
vi.mock('../../../../src/hooks/use-bold-text', () => ({ useBoldText: () => false }));
vi.mock('../../../../src/components/PressableSurface', async () => {
  const { Pressable } = await import('react-native');
  const { createElement } = await import('react');
  return {
    PressableSurface: (props: React.ComponentProps<typeof Pressable>) =>
      createElement(Pressable, { ...props, onPress: props.disabled ? undefined : props.onPress }),
  };
});
import { variantFeatures } from '../../../../src/theme/variants/variant-features';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render as renderDom, waitFor } from '@testing-library/react';
import { assertNativeTextChildren, renderWithNativeTextCheck as render } from '../../../../test/native-text-contract';
import { router } from 'expo-router';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type PlaylistItem = {
  uuid: string;
  name: string;
  climbCount: number;
  creatorId?: string;
  creatorName?: string;
  color?: string;
  icon?: string;
  isPinnedByMe?: boolean;
  isPublic?: boolean;
  boardType?: string;
  layoutId?: number | null;
  primaryLayoutId?: number | null;
  gradeSummary?: { gradedClimbCount: number; p10Difficulty: number; p90Difficulty: number } | null;
};

type SmartCountItem = {
  type: string;
  count: number;
};

// Mutable hook return values — each test sets the slice it needs. The two
// section hooks both expose `hasError`; the hub must read them.
const userHook = vi.hoisted(() => ({
  playlists: [] as PlaylistItem[],
  isLoading: false,
  isLoadingMore: false,
  hasError: false,
  loadMore: vi.fn(),
  refetch: vi.fn(),
}));
const smartCountsHook = vi.hoisted(() => ({
  data: undefined as SmartCountItem[] | undefined,
  isLoading: false,
  isError: false,
  refetch: vi.fn(),
}));
const followedSettersHook = vi.hoisted(() => ({
  data: [] as { setterUsername: string; climbCount: number }[],
  isLoading: false,
  isError: false,
  refetch: vi.fn(),
}));
const setterStats = vi.hoisted(() =>
  vi.fn((_input: Record<string, unknown>, _enabled: boolean) => followedSettersHook),
);
const ladderSetterHook = vi.hoisted(() => ({
  data: [] as { setterUsername: string; climbCount: number }[],
  isLoading: false,
  isError: false,
  refetch: vi.fn(),
}));
const ladderSetterStats = vi.hoisted(() =>
  vi.fn((_input: Record<string, unknown>, _enabled: boolean) => ladderSetterHook),
);
const authState = vi.hoisted(() => ({ isAuthenticated: true, isLoading: false }));
const connectivityState = vi.hoisted(() => ({ effectiveOffline: false, reason: null as string | null }));
const focusState = vi.hoisted(() => ({ active: true, callback: undefined as (() => void) | undefined }));
const rootHeaderState = vi.hoisted(() => ({ native: false }));
vi.mock('../../../../src/hooks/use-native-root-header', () => ({ useNativeRootHeader: () => rootHeaderState.native }));
const activeBoardState = vi.hoisted(() => ({
  data: { boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2', angle: 40 } as {
    boardType: string;
    layoutId: number;
    sizeId: number;
    setIds: string;
    angle: number;
  } | null,
  isLoading: false,
}));
type CommunityShelfHook = {
  playlists: PlaylistItem[];
  totalCount: number;
  isLoading: boolean;
  isLoadingMore: boolean;
  hasMore: boolean;
  hasError: boolean;
  hasLoadMoreError: boolean;
  loadMore: ReturnType<typeof vi.fn>;
  retryLoadMore: ReturnType<typeof vi.fn>;
  refetch: ReturnType<typeof vi.fn>;
};
const makeShelfHook = (): CommunityShelfHook => ({
  playlists: [],
  totalCount: 0,
  isLoading: false,
  isLoadingMore: false,
  hasMore: false,
  hasError: false,
  hasLoadMoreError: false,
  loadMore: vi.fn(),
  retryLoadMore: vi.fn(),
  refetch: vi.fn(),
});
// One stream per community shelf: Popular, New, and From climbers you follow.
const popularHook = vi.hoisted(() => ({}) as CommunityShelfHook);
const newHook = vi.hoisted(() => ({}) as CommunityShelfHook);
const followingHook = vi.hoisted(() => ({}) as CommunityShelfHook);
const madeHook = vi.hoisted(() => ({}) as CommunityShelfHook);
// The ladder's whole read of the climber's owned playlists on this scope.
const ownedCountHook = vi.hoisted(() => ({ playlists: [] as PlaylistItem[], refetch: vi.fn() }));
const savedHook = vi.hoisted(() => ({
  playlists: [] as PlaylistItem[],
  otherBoardsCount: null as number | null,
  isLoading: false,
  hasError: false,
  refetch: vi.fn(),
}));
const scopeCountsHook = vi.hoisted(() => ({ data: undefined as unknown, options: [] as { enabled?: boolean }[] }));
const scopeState = vi.hoisted(() => ({ width: 'layout' as 'layout' | 'brand' | 'all', setWidth: vi.fn() }));
const sectionsState = vi.hoisted(() => ({
  order: ['saved', 'mine', 'forYou', 'madeByBoardsesh', 'following', 'popular', 'new'],
  visible: {
    saved: true,
    mine: true,
    forYou: true,
    madeByBoardsesh: true,
    following: true,
    popular: true,
    new: true,
  } as Record<string, boolean>,
}));
const createPlaylist = vi.hoisted(() => vi.fn());
const pinPlaylist = vi.hoisted(() => vi.fn());
const unpinPlaylist = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({ showToast: vi.fn() }));
// Theme variant + bottom-chrome metrics, so the Material create FAB's offset can
// be asserted. Defaults keep every other test on the variant-less glass path.
const chromeState = vi.hoisted(() => ({
  variant: undefined as 'material' | 'liquidGlass' | undefined,
  metrics: { scrollBottomPadding: 0, fixedFooterBottom: 0, floatingControlBottom: 0 },
}));
type CommunityOptions = { input: Record<string, unknown>; enabled?: boolean; pageSize?: number };
const communityOptions = vi.hoisted(() => [] as CommunityOptions[]);
type UserPlaylistsOptions = {
  token: string | null;
  source?: string;
  boardType?: string;
  layoutId?: number;
  pageSize?: number;
};
const userPlaylistsOptions = vi.hoisted(() => [] as UserPlaylistsOptions[]);
const ownedCountOptions = vi.hoisted(() => [] as UserPlaylistsOptions[]);
const savedOptions = vi.hoisted(() => [] as UserPlaylistsOptions[]);
const asyncStorage = vi.hoisted(() => ({
  storage: new Map<string, string>(),
  getItem: vi.fn(async (key: string) => asyncStorage.storage.get(key) ?? null),
  setItem: vi.fn(async (key: string, value: string) => {
    asyncStorage.storage.set(key, value);
  }),
}));

vi.mock('@boardsesh/playlists-react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@boardsesh/playlists-react')>();
  return {
    buildCommunityPlaylistsInput: actual.buildCommunityPlaylistsInput,
    DEFAULT_COMMUNITY_PLAYLIST_FILTERS: actual.DEFAULT_COMMUNITY_PLAYLIST_FILTERS,
    useUserPlaylists: (options: UserPlaylistsOptions) => {
      if (options.source === 'SAVED') {
        savedOptions.push(options);
        return { ...userHook, ...savedHook };
      }
      if (options.pageSize === 500) {
        ownedCountOptions.push(options);
        return { ...userHook, ...ownedCountHook };
      }
      userPlaylistsOptions.push(options);
      return userHook;
    },
    useCommunityPlaylists: (options: CommunityOptions) => {
      communityOptions.push(options);
      if (options.input.followedOnly) return followingHook;
      if (options.input.generatedRecommendation) return madeHook;
      return options.input.sortBy === 'popular' ? popularHook : newHook;
    },
    usePlaylistScopeCounts: (options: { enabled?: boolean }) => {
      scopeCountsHook.options.push(options);
      return { data: options.enabled ? scopeCountsHook.data : undefined };
    },
    useSmartPlaylistCounts: () => smartCountsHook,
    usePlaylistMutations: () => ({ createPlaylist, pinPlaylist, unpinPlaylist }),
  };
});
vi.mock('../../../../src/lib/discover/discover-scope', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../src/lib/discover/discover-scope')>();
  return {
    ...actual,
    useDiscoverScope: (board: { boardType: string; layoutId: number } | null | undefined) => ({
      scope: actual.resolveDiscoverScope(board, scopeState.width),
      widths: actual.availableDiscoverWidths(board),
      setWidth: scopeState.setWidth,
    }),
  };
});
vi.mock('../../../../src/lib/discover/discover-sections', () => ({
  useDiscoverSectionLayout: () => sectionsState,
}));
vi.mock('../../../../src/components/playlist/DiscoverScopeCapsule', () => ({
  DiscoverScopeCapsule: ({ width }: { width: string }) => createElement('span', { 'data-scope': width }),
}));
vi.mock('../../../../src/components/playlist/DiscoverScopeLadder', () => ({
  DiscoverScopeLadder: ({
    ladder,
    onWiden,
    onMakePublic,
    madeByBoardseshShelf,
    settersShelf,
  }: {
    ladder: { count: number; privatePlaylistCount: number; widen: { target: string }[] };
    onWiden: (width: string) => void;
    onMakePublic: () => void;
    madeByBoardseshShelf?: ReactNode;
    settersShelf?: ReactNode;
  }) =>
    createElement(
      'section',
      { 'data-ladder': ladder.count, 'data-private': ladder.privatePlaylistCount },
      madeByBoardseshShelf,
      ladder.widen.map((row) =>
        createElement('button', {
          key: row.target,
          'aria-label': `widen-${row.target}`,
          onClick: () => onWiden(row.target),
        }),
      ),
      ladder.privatePlaylistCount > 0
        ? createElement('button', { 'aria-label': 'make-public', onClick: onMakePublic }, 'make public')
        : null,
      settersShelf,
    ),
}));
vi.mock('../../../../src/components/TextAction', () => ({
  TextAction: ({ label, onPress }: { label: string; onPress: () => void }) =>
    createElement('button', { 'aria-label': label, onClick: onPress }, label),
}));

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: asyncStorage.getItem,
    setItem: asyncStorage.setItem,
  },
}));

// @tanstack/react-query is NOT mocked — the create flow writes to the real
// ['userPlaylists'] cache, which the Add-to-Playlist picker reads, so the test
// asserts against the live cache. Renders are wrapped in a QueryClientProvider.

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('expo-router', () => ({
  useIsFocused: () => focusState.active,
  router: { push: vi.fn() },
  useFocusEffect: (callback: () => void) => {
    focusState.callback = callback;
  },
}));
vi.mock('../../../../src/lib/connectivity/use-connectivity', () => ({ useConnectivity: () => connectivityState }));
vi.mock('../../../../src/components/OfflineStateView', () => ({
  OfflineStateView: () => createElement('div', { 'data-offline-state': true }),
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));

// Reanimated primitives the hub touches → inert stubs. Animated.ScrollView just
// renders its children so the in-body sections (and our error block) are in DOM.
vi.mock('react-native-reanimated', () => ({
  default: {
    ScrollView: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  },
  useAnimatedRef: () => ({ current: null }),
  useAnimatedScrollHandler: () => vi.fn(),
  useSharedValue: (initial: unknown) => ({ value: initial }),
}));

vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => createElement('div', { 'data-native-view': true }, children),
  ScrollView: ({
    children,
    refreshControl,
    contentInsetAdjustmentBehavior,
    contentContainerStyle,
  }: {
    children?: ReactNode;
    refreshControl?: ReactNode;
    contentInsetAdjustmentBehavior?: string;
    contentContainerStyle?: { paddingTop?: number };
  }) =>
    createElement(
      'div',
      {
        'data-scroll-inset': contentInsetAdjustmentBehavior,
        'data-scroll-padding-top': contentContainerStyle?.paddingTop,
      },
      refreshControl,
      children,
    ),
  RefreshControl: ({ refreshing, onRefresh }: { refreshing?: boolean; onRefresh?: () => void }) =>
    createElement('button', { 'data-refresh-control': String(!!refreshing), onClick: onRefresh }, 'pull-to-refresh'),
  Pressable: ({
    children,
    onPress,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    accessibilityLabel?: string;
  }) => createElement('button', { onClick: onPress, 'aria-label': accessibilityLabel }, children),
  StyleSheet: {
    flatten: (style: unknown) => Object.assign({}, ...[style].flat(10).filter(Boolean)),
    create: (styles: Record<string, unknown>) => styles,
    hairlineWidth: 1,
    absoluteFill: {},
  },
  Platform: { OS: 'ios' },
}));

vi.mock('../../../../src/theme/tokens', () => ({
  opacity: { disabled: 0.5 },
  spacing: { 1: 4, 2: 8, 3: 12, 4: 16, 6: 24, 8: 32, 10: 40, 16: 64 },
}));
vi.mock('../../../../src/theme/ios-colors', () => ({
  iosSystemColors: { systemGray: '#8E8E93', systemGray4: '#C7C7CC', separator: '#ddd' },
}));
vi.mock('../../../../src/providers/theme-provider', () => ({
  useOptionalTheme: () => null,
  useTheme: () => ({
    brandColors: { primary: '#6D28D9' },
    variant: chromeState.variant ?? 'liquidGlass',
    features: variantFeatures[chromeState.variant ?? 'liquidGlass'],
    systemColors: {
      separator: 'theme-separator',
      secondaryLabel: 'theme-secondary-label',
      tertiaryLabel: 'theme-tertiary-label',
    },
  }),
}));
vi.mock('react-native-paper', () => ({
  FAB: ({ style, accessibilityLabel }: { style?: unknown; accessibilityLabel?: string }) =>
    createElement('div', {
      'data-create-fab': 'true',
      'aria-label': accessibilityLabel,
      'data-style': JSON.stringify(style),
    }),
}));
vi.mock('../../../../src/providers/auth-provider', () => ({
  useAuth: () => authState,
}));
vi.mock('../../../../src/providers/toast-provider', () => ({
  useToast: () => toast,
}));
vi.mock('../../../../src/lib/graphql/use-auth-token', () => ({
  useAuthToken: () => ({ data: 'token' }),
}));
vi.mock('../../../../src/lib/graphql/hooks', () => ({
  useProfile: () => ({ data: { id: 'me' } }),
  // Followed setters (For you) and the ladder's "Setters on {layout}" are two calls.
  useSetterStats: (input: Record<string, unknown>, enabled: boolean) =>
    input.onlyFollowedAuthors ? setterStats(input, enabled) : ladderSetterStats(input, enabled),
}));
vi.mock('../../../../src/lib/graphql/use-active-board', () => ({
  useActiveBoard: () => activeBoardState,
}));
vi.mock('../../../../src/hooks/use-bottom-chrome-metrics', () => ({
  useBottomChromeMetrics: () => chromeState.metrics,
}));
vi.mock('../../../../src/lib/smart-playlists', () => ({
  DEFAULT_PINNED_SMART_PLAYLIST_TYPES: ['LIKED_CLIMBS', 'FIVE_STARS'],
  smartPlaylistHref: (type: string, source: string) => ({
    pathname: '/(tabs)/discover/smart/[type]',
    params: { type, source },
  }),
  SMART_PLAYLISTS: [
    {
      type: 'CREATED_CLIMBS',
      slug: 'created-climbs',
      icon: '🛠️',
      color: '#9C27B0',
      titleI18nKey: 'library.smart.createdClimbs.title',
    },
    {
      type: 'RECOMMENDED_CROWD_FAVORITES',
      slug: 'crowd-favorites',
      icon: '🔥',
      color: '#D65A4F',
      titleI18nKey: 'library.smart.crowdFavorites.title',
    },
    {
      type: 'RECOMMENDED_HIDDEN_GEMS',
      slug: 'hidden-gems',
      icon: '💎',
      color: '#9C27B0',
      titleI18nKey: 'library.smart.hiddenGems.title',
    },
    {
      type: 'RECOMMENDED_AT_LEVEL',
      slug: 'at-your-level',
      icon: '📈',
      color: '#5FB27A',
      titleI18nKey: 'library.smart.atYourLevel.title',
    },
    {
      type: 'RECOMMENDED_FRESH',
      slug: 'fresh',
      icon: '🌱',
      color: '#FBBF24',
      titleI18nKey: 'library.smart.fresh.title',
    },
    {
      type: 'LIKED_CLIMBS',
      slug: 'liked-climbs',
      icon: '❤️',
      color: '#EC4899',
      titleI18nKey: 'library.smart.likedClimbs.title',
    },
    {
      type: 'FIVE_STARS',
      slug: 'five-stars',
      icon: '⭐',
      color: '#FBBF24',
      titleI18nKey: 'library.smart.fiveStars.title',
    },
    {
      type: 'MOST_REPEATED',
      slug: 'most-repeated',
      icon: '🔁',
      color: '#9C27B0',
      titleI18nKey: 'library.smart.mostRepeated.title',
    },
    {
      type: 'PROJECTS',
      slug: 'projects',
      icon: '🎯',
      color: '#2563EB',
      titleI18nKey: 'library.smart.projects.title',
    },
  ],
}));

vi.mock('../../../../src/components/Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../../../../src/components/Icon', () => ({
  Icon: ({ name }: { name: string }) => createElement('span', { 'data-icon': name }),
}));
vi.mock('../../../../src/components/ActivityIndicator', () => ({
  ActivityIndicator: () => createElement('div', { 'data-spinner': 'true' }),
}));
vi.mock('../../../../src/components/SectionHeader', () => ({
  SectionHeader: ({ title, actionLabel }: { title: string; actionLabel?: string }) =>
    createElement('h2', { 'data-section': title }, actionLabel ? `${title} ${actionLabel}` : title),
}));
// The form sheet exposes a submit button driving onSubmit with fixed form
// values, so the test can trigger the create flow without the real sheet UI.
const FORM_VALUES = {
  name: 'Crimps',
  description: '',
  color: undefined,
  icon: undefined,
  isPublic: false,
};
vi.mock('../../../../src/components/playlist/PlaylistCard', () => ({
  PlaylistCard: ({
    name,
    metaLabel,
    isPinned,
    onTogglePin,
    onPress,
    climbCount,
    gradeLabel,
    boardLabel,
  }: {
    name: string;
    metaLabel?: string;
    gradeLabel?: string | null;
    boardLabel?: string | null;
    isPinned?: boolean;
    onTogglePin?: () => void;
    onPress?: () => void;
    climbCount: number;
  }) =>
    createElement(
      'div',
      {
        'data-card': name,
        'data-pinned': isPinned ? 'true' : 'false',
        'data-count': climbCount,
        'data-grade': gradeLabel ?? '',
        'data-board': boardLabel ?? '',
      },
      createElement('span', null, metaLabel ? `${name} ${metaLabel}` : name),
      createElement('button', { 'aria-label': `open-${name}`, onClick: onPress }, 'open'),
      onTogglePin ? createElement('button', { 'aria-label': `pin-${name}`, onClick: onTogglePin }, 'pin') : null,
    ),
}));
vi.mock('../../../../src/components/playlist', () => ({
  PlaylistFormSheet: ({
    visible,
    submitError,
    onSubmit,
    onClose,
  }: {
    visible: boolean;
    submitError?: string | null;
    onSubmit: (values: typeof FORM_VALUES) => void;
    onClose: () => void;
  }) =>
    visible
      ? createElement(
          'div',
          null,
          submitError ? createElement('span', { 'data-create-error': 'true' }, submitError) : null,
          createElement('button', { 'aria-label': 'submit-create', onClick: () => onSubmit(FORM_VALUES) }, 'submit'),
          createElement('button', { 'aria-label': 'close-create', onClick: onClose }, 'close'),
        )
      : null,
}));
vi.mock('../../../../src/components/HorizontalScrollSection', () => ({
  HorizontalScrollSection: ({ children, title }: { children?: ReactNode; title: string }) =>
    createElement('section', { 'data-scroll-section': title }, createElement('h2', null, title), children),
}));
vi.mock('../../../../src/components/playlist/PlaylistShelf', () => ({
  PlaylistShelf: ({
    items,
    renderItem,
    title,
    keyExtractor,
    loading,
    isLoadingMore,
    actionLabel,
    onActionPress,
  }: {
    items: PlaylistItem[];
    renderItem: (entry: { item: PlaylistItem; index: number }) => ReactNode;
    title: string;
    keyExtractor: (item: PlaylistItem, index: number) => string;
    loading?: boolean;
    isLoadingMore?: boolean;
    actionLabel?: string;
    onActionPress?: () => void;
  }) =>
    createElement(
      'section',
      { 'data-scroll-section': title, 'data-loading': loading, 'data-loading-more': isLoadingMore },
      createElement('h2', null, title),
      actionLabel && onActionPress
        ? createElement('button', { 'aria-label': `${title} ${actionLabel}`, onClick: onActionPress }, actionLabel)
        : null,
      items.map((item, index) => createElement('div', { key: keyExtractor(item, index) }, renderItem({ item, index }))),
    ),
}));
// The chrome exposes the create button so the test can open + submit the flow.
vi.mock('../../../../src/components/chrome', () => ({
  DiscoverTopChrome: ({ onCreate, children }: { onCreate: () => void; children?: ReactNode }) =>
    createElement(
      'div',
      null,
      createElement('button', { 'aria-label': 'open-create', onClick: onCreate }, 'create'),
      children,
    ),
}));

import DiscoverLibrary from '../index';
import { View } from 'react-native';
import { Text } from '../../../../src/components/Text';

describe('native text host contract', () => {
  it.each([' ', 'unwrapped text', 0])('rejects raw %j inside nested fragments', (rawText) => {
    const { container } = renderDom(
      <View>
        <>
          <>{rawText}</>
        </>
      </View>,
    );
    expect(() => assertNativeTextChildren(container)).toThrow('Text strings must be rendered within a <Text>');
  });

  it('accepts text inside Text through fragments', () => {
    const { getByText } = render(
      <View>
        <>
          <Text>Pinned climbs</Text>
        </>
      </View>,
    );
    expect(getByText('Pinned climbs')).toBeTruthy();
  });

  it('rejects raw text beside a route root through fragments', () => {
    const { container } = renderDom(
      <>
        <View />
        <> </>
      </>,
    );
    expect(() => assertNativeTextChildren(container)).toThrow('Text strings must be rendered within a <Text>');
  });
});

// The hub calls useQueryClient(); give it a real client so cache writes/reads
// behave. Surface the client so the create test can read ['userPlaylists'].
function renderHub() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <DiscoverLibrary />
    </QueryClientProvider>,
  );
  return { ...utils, queryClient };
}

beforeEach(() => {
  rootHeaderState.native = false;
  chromeState.variant = undefined;
  chromeState.metrics = { scrollBottomPadding: 0, fixedFooterBottom: 0, floatingControlBottom: 0 };
  followedSettersHook.data = [];
  followedSettersHook.isLoading = false;
  followedSettersHook.isError = false;
  followedSettersHook.refetch.mockClear();
  setterStats.mockClear();
  ladderSetterStats.mockClear();
  ladderSetterHook.data = [];
  authState.isAuthenticated = true;
  connectivityState.effectiveOffline = false;
  connectivityState.reason = null;
  focusState.active = true;
  focusState.callback = undefined;
  activeBoardState.data = { boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2', angle: 40 };
  activeBoardState.isLoading = false;
  userPlaylistsOptions.length = 0;
  userHook.playlists = [];
  userHook.isLoading = false;
  userHook.hasError = false;
  userHook.refetch.mockClear();
  smartCountsHook.data = [
    { type: 'CREATED_CLIMBS', count: 4 },
    { type: 'RECOMMENDED_CROWD_FAVORITES', count: 748 },
    { type: 'RECOMMENDED_HIDDEN_GEMS', count: 1178 },
    { type: 'RECOMMENDED_AT_LEVEL', count: 719 },
    { type: 'RECOMMENDED_FRESH', count: 5485 },
    { type: 'FIVE_STARS', count: 523 },
    { type: 'MOST_REPEATED', count: 292 },
    { type: 'PROJECTS', count: 92 },
    { type: 'LIKED_CLIMBS', count: 46 },
  ];
  smartCountsHook.isLoading = false;
  smartCountsHook.isError = false;
  smartCountsHook.refetch.mockClear();
  asyncStorage.storage.clear();
  asyncStorage.getItem.mockClear();
  asyncStorage.setItem.mockClear();
  Object.assign(popularHook, makeShelfHook());
  Object.assign(newHook, makeShelfHook());
  Object.assign(followingHook, makeShelfHook());
  // Enough playlists that the empty-state ladder stays away unless a test asks.
  popularHook.totalCount = 50;
  newHook.totalCount = 50;
  savedHook.playlists = [];
  savedHook.otherBoardsCount = null;
  savedHook.isLoading = false;
  savedHook.hasError = false;
  savedHook.refetch.mockClear();
  savedOptions.length = 0;
  scopeCountsHook.data = undefined;
  scopeCountsHook.options = [];
  scopeState.width = 'layout';
  scopeState.setWidth.mockClear();
  sectionsState.order = ['saved', 'mine', 'forYou', 'madeByBoardsesh', 'following', 'popular', 'new'];
  sectionsState.visible = {
    saved: true,
    mine: true,
    forYou: true,
    madeByBoardsesh: true,
    following: true,
    popular: true,
    new: true,
  };
  Object.assign(madeHook, makeShelfHook());
  ownedCountHook.playlists = [];
  ownedCountHook.refetch.mockClear();
  ownedCountOptions.length = 0;
  createPlaylist.mockReset();
  pinPlaylist.mockReset();
  unpinPlaylist.mockReset();
  toast.showToast.mockClear();
  communityOptions.length = 0;
});

describe('DiscoverLibrary first focus', () => {
  it('lets UIKit own the title and top inset from the first render', () => {
    rootHeaderState.native = true;
    const { container, queryByText } = renderHub();

    expect(queryByText('bottomTabBar.discover')).toBeNull();
    expect(container.querySelector('[data-scroll-inset="automatic"]')?.getAttribute('data-scroll-padding-top')).toBe(
      '0',
    );
  });

  it('keeps the body title and measured chrome padding without a native header', () => {
    const { container, getByText } = renderHub();

    expect(getByText('bottomTabBar.discover')).toBeTruthy();
    expect(container.querySelector('[data-scroll-inset="never"]')?.getAttribute('data-scroll-padding-top')).toBe('56');
  });

  it('holds reads before first focus and keeps them enabled after blur', () => {
    focusState.active = false;
    const { rerender, queryClient } = renderHub();
    expect(userPlaylistsOptions.at(-1)?.token).toBeNull();
    expect(setterStats.mock.calls.at(-1)?.[1]).toBe(false);
    expect(communityOptions.at(-1)?.enabled).toBe(false);
    focusState.active = true;
    rerender(
      <QueryClientProvider client={queryClient}>
        <DiscoverLibrary />
      </QueryClientProvider>,
    );
    expect(userPlaylistsOptions.at(-1)?.token).toBe('token');
    expect(setterStats.mock.calls.at(-1)?.[1]).toBe(true);
    expect(communityOptions.at(-1)?.enabled).toBe(true);
    focusState.active = false;
    rerender(
      <QueryClientProvider client={queryClient}>
        <DiscoverLibrary />
      </QueryClientProvider>,
    );
    expect(userPlaylistsOptions.at(-1)?.token).toBe('token');
    expect(setterStats.mock.calls.at(-1)?.[1]).toBe(true);
    expect(communityOptions.at(-1)?.enabled).toBe(true);
  });
});

describe('DiscoverLibrary followed setter playlists', () => {
  it('queries the complete active board and appends setters after personal smart playlists', () => {
    followedSettersHook.data = [
      { setterUsername: 'Setter / One', climbCount: 12 },
      { setterUsername: 'Empty setter', climbCount: 0 },
    ];
    const { container, getByLabelText, queryByText } = renderHub();
    expect(setterStats).toHaveBeenLastCalledWith(
      {
        boardName: 'kilter',
        layoutId: 1,
        sizeId: 10,
        setIds: '1,2',
        angle: 40,
        onlyFollowedAuthors: true,
      },
      true,
    );
    const cards = container.querySelectorAll('[data-scroll-section="library.sections.forYou"] [data-card]');
    expect(cards[cards.length - 1]?.getAttribute('data-card')).toBe('Setter / One');
    expect(cards[cards.length - 1]?.getAttribute('data-count')).toBe('12');
    expect(queryByText('Empty setter')).toBeNull();
    expect(container.querySelector('[aria-label="pin-Setter / One"]')).toBeNull();
    fireEvent.click(getByLabelText('open-Setter / One'));
    // Pushed inside Discover, never into the Climbs tab, so Back stays in Discover.
    expect(router.push).toHaveBeenLastCalledWith({
      pathname: '/(tabs)/discover/setter/[username]',
      params: { username: 'Setter / One' },
    });
  });

  it.each(['signed out', 'no board'] as const)('disables setters with %s', (scenario) => {
    if (scenario === 'signed out') authState.isAuthenticated = false;
    else activeBoardState.data = null;
    followedSettersHook.data = [{ setterUsername: 'Hidden setter', climbCount: 3 }];
    const { queryByText } = renderHub();
    expect(setterStats.mock.calls.at(-1)?.[1]).toBe(false);
    expect(queryByText('Hidden setter')).toBeNull();
  });

  it('updates the setter query when the active board changes', () => {
    const { rerender, queryClient } = renderHub();
    activeBoardState.data = { boardType: 'tension', layoutId: 8, sizeId: 12, setIds: '20', angle: 25 };
    rerender(
      <QueryClientProvider client={queryClient}>
        <DiscoverLibrary />
      </QueryClientProvider>,
    );
    expect(setterStats).toHaveBeenLastCalledWith(
      {
        boardName: 'tension',
        layoutId: 8,
        sizeId: 12,
        setIds: '20',
        angle: 25,
        onlyFollowedAuthors: true,
      },
      true,
    );
  });

  it('counts every angle on Woods, like the setter page a row opens (#5642)', () => {
    activeBoardState.data = { boardType: 'woods', layoutId: 1, sizeId: 2, setIds: '1', angle: 40 };
    renderHub();
    expect(setterStats).toHaveBeenLastCalledWith(
      {
        boardName: 'woods',
        layoutId: 1,
        sizeId: 2,
        setIds: '1',
        angle: 40,
        onlyFollowedAuthors: true,
        crossAngleStats: true,
      },
      true,
    );
  });

  it('keeps personal cards visible while setters load', () => {
    followedSettersHook.isLoading = true;
    const { container, getByText } = renderHub();
    expect(getByText('library.smart.likedClimbs.title')).toBeTruthy();
    const shelf = container.querySelector('[data-scroll-section="library.sections.forYou"]');
    expect(shelf?.getAttribute('data-loading')).toBe('false');
    expect(shelf?.getAttribute('data-loading-more')).toBe('true');
  });

  it('retries a failed setter request instead of showing an empty library', () => {
    smartCountsHook.data = undefined;
    followedSettersHook.isError = true;
    const { getByLabelText, queryByText } = renderHub();
    expect(queryByText('library.empty.title')).toBeNull();
    fireEvent.click(getByLabelText('library.errors.tryAgain'));
    expect(followedSettersHook.refetch).toHaveBeenCalledTimes(1);
  });

  it('refreshes followed setters on subsequent focus', () => {
    renderHub();
    act(() => {
      focusState.callback?.();
    });
    expect(followedSettersHook.refetch).not.toHaveBeenCalled();
    act(() => {
      focusState.callback?.();
    });
    expect(followedSettersHook.refetch).toHaveBeenCalledTimes(1);
  });

  it('does not refetch setters on focus without an active board', () => {
    activeBoardState.data = null;
    renderHub();
    act(() => {
      focusState.callback?.();
    });
    expect(followedSettersHook.refetch).not.toHaveBeenCalled();
    act(() => {
      focusState.callback?.();
    });
    expect(followedSettersHook.refetch).not.toHaveBeenCalled();
  });

  it('shows locally available setters offline instead of an empty-state placard', () => {
    connectivityState.effectiveOffline = true;
    connectivityState.reason = 'device_offline';
    smartCountsHook.data = undefined;
    followedSettersHook.data = [{ setterUsername: 'Offline setter', climbCount: 8 }];
    const { container, getByText, queryByText } = renderHub();
    expect(getByText('Offline setter')).toBeTruthy();
    expect(queryByText('library.empty.title')).toBeNull();
    expect(container.querySelector('[data-offline-state]')).toBeNull();
  });

  it('shows offline fallback when no cards are locally available', () => {
    connectivityState.effectiveOffline = true;
    connectivityState.reason = 'device_offline';
    smartCountsHook.data = undefined;
    const { container, queryByText } = renderHub();
    expect(container.querySelector('[data-offline-state]')).not.toBeNull();
    expect(queryByText('library.empty.title')).toBeNull();
  });
});

describe('DiscoverLibrary owned playlists and the active board', () => {
  it('holds the owned-playlists query until the stored active board has been read', () => {
    // A cold start reads the board from storage. Asking before it lands sends
    // an unfiltered page that is dropped the moment the board filter arrives.
    activeBoardState.data = null;
    activeBoardState.isLoading = true;

    renderHub();

    expect(userPlaylistsOptions.length).toBeGreaterThan(0);
    for (const options of userPlaylistsOptions) expect(options.token).toBeNull();
  });

  it('asks for the active board\u2019s playlists once the board has resolved', () => {
    renderHub();

    expect(userPlaylistsOptions.at(-1)).toMatchObject({ token: 'token', boardType: 'kilter', layoutId: 1 });
  });

  it('asks for every board\u2019s playlists when the read settles with no active board', () => {
    activeBoardState.data = null;

    renderHub();

    const options = userPlaylistsOptions.at(-1);
    expect(options?.token).toBe('token');
    expect(options?.boardType).toBeUndefined();
    expect(options?.layoutId).toBeUndefined();
  });
});

describe('DiscoverLibrary owned playlists in a screenshot capture', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('uses the ordinary unscoped query when no board is selected', () => {
    // A capture boots with no stored board and binds one a moment later. The
    // recorded fixture set holds only board-filtered pages.
    vi.stubEnv('EXPO_PUBLIC_SCREENSHOT_MODE', '1');
    activeBoardState.data = null;

    renderHub();

    expect(userPlaylistsOptions.length).toBeGreaterThan(0);
    for (const options of userPlaylistsOptions) expect(options.token).toBe('token');
  });

  it('asks for the bound board\u2019s playlists once the capture has one', () => {
    vi.stubEnv('EXPO_PUBLIC_SCREENSHOT_MODE', '1');

    renderHub();

    expect(userPlaylistsOptions.at(-1)).toMatchObject({ token: 'token', boardType: 'kilter', layoutId: 1 });
  });
});

describe('DiscoverLibrary error handling', () => {
  it('shows a load-error state with a retry (not the empty state) when a section fails and the hub is empty', () => {
    smartCountsHook.data = undefined;
    userHook.hasError = true;
    const { getByText, queryByText, getByLabelText } = renderHub();

    expect(getByText('library.errors.loadTitle')).toBeTruthy();
    // Must not fall through to the misleading "no playlists yet" empty copy.
    expect(queryByText('library.empty.title')).toBeNull();

    fireEvent.click(getByLabelText('library.errors.tryAgain'));
    expect(userHook.refetch).toHaveBeenCalledTimes(1);
  });

  it('retries only the community stream when only it failed', () => {
    smartCountsHook.data = undefined;
    popularHook.hasError = true;
    const { getByLabelText } = renderHub();

    fireEvent.click(getByLabelText('library.errors.tryAgain'));
    expect(popularHook.refetch).toHaveBeenCalledTimes(1);
    expect(newHook.refetch).not.toHaveBeenCalled();
    expect(userHook.refetch).not.toHaveBeenCalled();
  });

  it('retries only the for-you smart count stream when only it failed', () => {
    smartCountsHook.data = undefined;
    smartCountsHook.isError = true;
    const { getByLabelText } = renderHub();

    fireEvent.click(getByLabelText('library.errors.tryAgain'));
    expect(smartCountsHook.refetch).toHaveBeenCalledTimes(1);
    expect(popularHook.refetch).not.toHaveBeenCalled();
    expect(userHook.refetch).not.toHaveBeenCalled();
  });

  it('keeps showing content (no error block) when a section errored but data is present', () => {
    userHook.hasError = true;
    userHook.playlists = [{ uuid: 'a', name: 'Alpha', climbCount: 1 }];
    const { queryByText } = renderHub();

    expect(queryByText('library.errors.loadTitle')).toBeNull();
  });

  it('renders for-you smart cards and community playlists', () => {
    popularHook.playlists = [
      {
        uuid: 'community',
        name: 'Setter picks',
        climbCount: 7,
        creatorId: 'creator-2',
        creatorName: 'Jess',
      },
    ];

    const { getByText } = renderHub();

    expect(getByText('library.smart.crowdFavorites.title')).toBeTruthy();
    expect(getByText('library.smart.hiddenGems.title')).toBeTruthy();
    expect(getByText('library.smart.atYourLevel.title')).toBeTruthy();
    expect(getByText('library.smart.fresh.title')).toBeTruthy();
    expect(getByText('library.smart.fiveStars.title')).toBeTruthy();
    expect(getByText('library.smart.mostRepeated.title')).toBeTruthy();
    expect(getByText('library.smart.projects.title')).toBeTruthy();
    expect(getByText('library.smart.likedClimbs.title')).toBeTruthy();
    expect(getByText('Setter picks library.communityByline')).toBeTruthy();
  });

  it("opens the full community list from the shelf's See all", () => {
    popularHook.playlists = [
      {
        uuid: 'community',
        name: 'Setter picks',
        climbCount: 7,
        creatorId: 'creator-2',
        creatorName: 'Jess',
      },
    ];

    const { getByLabelText } = renderHub();
    fireEvent.click(getByLabelText('library.sections.popularOn library.allPlaylists.seeAll'));
    expect(router.push).toHaveBeenLastCalledWith({
      pathname: '/(tabs)/discover/community',
      params: { sort: 'popular' },
    });
  });

  it('hides the community See all while the shelf is still loading', () => {
    popularHook.isLoading = true;
    const { container, queryByLabelText } = renderHub();
    expect(container.querySelector('[data-scroll-section="library.sections.popularOn"]')).not.toBeNull();
    expect(queryByLabelText('library.sections.popularOn library.allPlaylists.seeAll')).toBeNull();
  });

  it('shows each community playlist\u2019s grade band, and none for a playlist without graded climbs', () => {
    popularHook.playlists = [
      {
        uuid: 'graded',
        name: 'Graded picks',
        climbCount: 12,
        creatorId: 'creator-2',
        creatorName: 'Jess',
        boardType: 'kilter',
        gradeSummary: { gradedClimbCount: 12, p10Difficulty: 16, p90Difficulty: 20 },
      },
      {
        uuid: 'ungraded',
        name: 'Fresh sets',
        climbCount: 3,
        creatorId: 'creator-3',
        creatorName: 'Sam',
        boardType: 'kilter',
        gradeSummary: null,
      },
    ];

    const { container } = renderHub();

    expect(container.querySelector('[data-card="Graded picks"]')?.getAttribute('data-grade')).toBe('V3\u2013V5');
    expect(container.querySelector('[data-card="Fresh sets"]')?.getAttribute('data-grade')).toBe('');
  });

  it('orders for-you smart cards in the mobile product order', () => {
    const { container } = renderHub();
    const forYouSection = container.querySelector('[data-scroll-section="library.sections.forYou"]');
    const sectionText = forYouSection?.textContent ?? '';
    const expectedTitles = [
      'library.smart.likedClimbs.title',
      'library.smart.fiveStars.title',
      'library.smart.projects.title',
      'library.smart.mostRepeated.title',
      'library.smart.crowdFavorites.title',
      'library.smart.hiddenGems.title',
      'library.smart.atYourLevel.title',
      'library.smart.fresh.title',
    ];

    let previousIndex = -1;
    for (const title of expectedTitles) {
      const currentIndex = sectionText.indexOf(title);
      expect(currentIndex).toBeGreaterThan(previousIndex);
      previousIndex = currentIndex;
    }
  });

  it("keeps Boardsesh's generated lists off every shelf but Made by Boardsesh", () => {
    renderHub();

    const generated = communityOptions.filter((options) => options.input.generatedRecommendation === true);
    expect(generated.length).toBeGreaterThan(0);
    for (const options of communityOptions) {
      if (options.input.generatedRecommendation !== true) expect(options.input.generatedRecommendation).toBe(false);
    }
  });

  it('renders pinned grid, owned playlists, for-you smart cards, and community in order', () => {
    savedHook.playlists = [{ uuid: 'pinned', name: 'Pinned list', climbCount: 2, isPinnedByMe: true }];
    userHook.playlists = [
      { uuid: 'pinned', name: 'Pinned list', climbCount: 2, isPinnedByMe: true },
      { uuid: 'owned', name: 'Project drawer', climbCount: 5, isPinnedByMe: false },
    ];
    popularHook.playlists = [
      {
        uuid: 'community',
        name: 'Setter picks',
        climbCount: 7,
        creatorId: 'creator-2',
        creatorName: 'Jess',
      },
    ];

    const { container, getByText } = renderHub();
    const bodyText = container.textContent ?? '';
    const pinnedIndex = bodyText.indexOf('library.sections.saved');
    const pinnedItemIndex = bodyText.indexOf('Pinned list');
    const userPlaylistsIndex = bodyText.indexOf('library.allPlaylists.title');
    const forYouIndex = bodyText.indexOf('library.sections.forYou');
    const communityIndex = bodyText.indexOf('library.sections.popularOn');

    expect(getByText('Pinned list')).toBeTruthy();
    expect(getByText('Project drawer')).toBeTruthy();
    expect(pinnedIndex).toBeGreaterThanOrEqual(0);
    expect(pinnedItemIndex).toBeGreaterThan(pinnedIndex);
    expect(pinnedItemIndex).toBeLessThan(userPlaylistsIndex);
    expect(userPlaylistsIndex).toBeLessThan(forYouIndex);
    expect(forYouIndex).toBeLessThan(communityIndex);
  });

  it('renders for-you smart cards when generated discover playlists are empty', () => {
    userHook.playlists = [{ uuid: 'owned', name: 'Project drawer', climbCount: 5, isPinnedByMe: false }];
    popularHook.playlists = [
      {
        uuid: 'community',
        name: 'Setter picks',
        climbCount: 7,
        creatorId: 'creator-2',
        creatorName: 'Jess',
      },
    ];

    const { getByText } = renderHub();

    expect(getByText('library.sections.forYou')).toBeTruthy();
    expect(getByText('library.smart.crowdFavorites.title')).toBeTruthy();
  });

  it("opens the library's Saved view from the Saved header's See all", () => {
    savedHook.playlists = [{ uuid: 'pinned', name: 'Pinned list', climbCount: 2, isPinnedByMe: true }];
    userHook.playlists = [
      { uuid: 'pinned', name: 'Pinned list', climbCount: 2, isPinnedByMe: true },
      { uuid: 'owned', name: 'Project drawer', climbCount: 5, isPinnedByMe: false },
    ];

    const { container } = renderHub();
    const savedHeader = container.querySelector('[data-section="library.sections.saved"]');

    expect(savedHeader?.textContent).toBe('library.sections.saved library.allPlaylists.seeAll');
    expect(savedOptions.at(-1)).toMatchObject({ source: 'SAVED', boardType: 'kilter', layoutId: 1 });
  });

  it('shows pin controls on community playlist cards', async () => {
    popularHook.playlists = [
      {
        uuid: 'community',
        name: 'Setter picks',
        climbCount: 7,
        creatorId: 'creator-2',
        creatorName: 'Jess',
      },
    ];
    pinPlaylist.mockResolvedValue(true);

    const { getByLabelText } = renderHub();

    await act(async () => {
      fireEvent.click(getByLabelText('pin-Setter picks'));
    });

    expect(pinPlaylist).toHaveBeenCalledWith('community');
    expect(savedHook.refetch).toHaveBeenCalledTimes(1);
  });

  it('pins for-you smart cards into the pinned grid without calling playlist pin mutations', async () => {
    const { container, findByLabelText } = renderHub();

    fireEvent.click(await findByLabelText('pin-library.smart.likedClimbs.title'));

    const bodyText = container.textContent ?? '';
    const pinnedIndex = bodyText.indexOf('library.sections.saved');
    const pinnedSmartIndex = bodyText.indexOf('library.smart.likedClimbs.title');
    const pinnedSmartLastIndex = bodyText.lastIndexOf('library.smart.likedClimbs.title');
    const forYouIndex = bodyText.indexOf('library.sections.forYou');
    const forYouSection = container.querySelector('[data-scroll-section="library.sections.forYou"]');

    expect(pinnedIndex).toBeGreaterThanOrEqual(0);
    expect(pinnedSmartIndex).toBeGreaterThan(pinnedIndex);
    expect(pinnedSmartIndex).toBeLessThan(forYouIndex);
    expect(pinnedSmartLastIndex).toBe(pinnedSmartIndex);
    expect(forYouSection?.textContent).not.toContain('library.smart.likedClimbs.title');
    expect(asyncStorage.setItem).toHaveBeenCalledWith(
      'boardsesh_pinned_smart_playlists_v1_me',
      JSON.stringify(['LIKED_CLIMBS']),
    );
    expect(pinPlaylist).not.toHaveBeenCalled();
    expect(unpinPlaylist).not.toHaveBeenCalled();
  });

  it('shows a retry when smart counts fail even with stored smart pins', async () => {
    smartCountsHook.data = undefined;
    smartCountsHook.isError = true;
    asyncStorage.storage.set('boardsesh_pinned_smart_playlists_v1_me', JSON.stringify(['LIKED_CLIMBS']));

    const { findByText, queryByText } = renderHub();

    expect(await findByText('library.errors.loadTitle')).toBeTruthy();
    expect(queryByText('library.sections.saved')).toBeNull();
  });

  it('reserves pinned-grid slots for regular playlist pins when many smart playlists are pinned', async () => {
    savedHook.playlists = Array.from({ length: 8 }, (_, index) => ({
      uuid: `pinned-${index}`,
      name: `Pinned ${index + 1}`,
      climbCount: index,
      isPinnedByMe: true,
    }));
    asyncStorage.storage.set(
      'boardsesh_pinned_smart_playlists_v1_me',
      JSON.stringify([
        'LIKED_CLIMBS',
        'FIVE_STARS',
        'PROJECTS',
        'MOST_REPEATED',
        'RECOMMENDED_CROWD_FAVORITES',
        'RECOMMENDED_HIDDEN_GEMS',
        'RECOMMENDED_AT_LEVEL',
        'RECOMMENDED_FRESH',
      ]),
    );

    const { getByText, queryByText } = renderHub();

    await waitFor(() => expect(getByText('library.smart.mostRepeated.title')).toBeTruthy());
    expect(getByText('Pinned 1')).toBeTruthy();
    expect(getByText('Pinned 4')).toBeTruthy();
    expect(queryByText('Pinned 5')).toBeNull();
  });

  it('deduplicates appended owned pages while excluding pinned playlists from the shelf', () => {
    savedHook.playlists = [{ uuid: 'pinned', name: 'Pinned list', climbCount: 2, isPinnedByMe: true }];
    userHook.playlists = [
      { uuid: 'pinned', name: 'Pinned list', climbCount: 2, isPinnedByMe: true },
      { uuid: 'owned', name: 'Owned list', climbCount: 5 },
      { uuid: 'owned', name: 'Owned list', climbCount: 5 },
      { uuid: 'later', name: 'Later page', climbCount: 1 },
    ];
    const { container } = renderHub();
    const shelf = container.querySelector('[data-scroll-section="library.allPlaylists.title"]');
    expect(shelf?.querySelectorAll('[data-card="Owned list"]')).toHaveLength(1);
    expect(shelf?.querySelector('[data-card="Pinned list"]')).toBeNull();
    expect(shelf?.querySelector('[data-card="Later page"]')).not.toBeNull();
  });
  it('caps the pinned grid at eight playlists', () => {
    savedHook.playlists = Array.from({ length: 9 }, (_, index) => ({
      uuid: `pinned-${index}`,
      name: `Pinned ${index + 1}`,
      climbCount: index,
      isPinnedByMe: true,
    }));

    const { getByText, queryByText } = renderHub();

    expect(getByText('Pinned 1')).toBeTruthy();
    expect(getByText('Pinned 8')).toBeTruthy();
    expect(queryByText('Pinned 9')).toBeNull();
  });
});

describe('DiscoverLibrary generated authored climbs', () => {
  it.each([false, true])('opens My climbs without changing boards (no active board: %s)', async (withoutBoard) => {
    if (withoutBoard) activeBoardState.data = null;
    const boardBeforeOpen = activeBoardState.data;
    const { getByLabelText, container } = renderHub();
    await act(async () => {});
    const shelf = container.querySelector('[data-scroll-section="library.sections.forYou"]');
    expect(shelf?.querySelector('[data-card="library.smart.createdClimbs.title"]')?.getAttribute('data-count')).toBe(
      '4',
    );

    vi.mocked(router.push).mockClear();
    fireEvent.click(getByLabelText('open-library.smart.createdClimbs.title'));

    expect(router.push).toHaveBeenCalledExactlyOnceWith({
      pathname: '/(tabs)/discover/smart/[type]',
      params: { type: 'CREATED_CLIMBS', source: 'discover' },
    });
    expect(activeBoardState.data).toBe(boardBeforeOpen);
  });

  it('keeps My climbs discoverable before the first published climb', async () => {
    smartCountsHook.data = [{ type: 'CREATED_CLIMBS', count: 0 }];
    const { container } = renderHub();
    await act(async () => {});
    expect(container.querySelector('[data-card="library.smart.createdClimbs.title"]')?.getAttribute('data-count')).toBe(
      '0',
    );
  });

  it('hides the personal generated list when signed out', async () => {
    authState.isAuthenticated = false;
    const { queryByLabelText } = renderHub();
    await act(async () => {});
    expect(queryByLabelText('open-library.smart.createdClimbs.title')).toBeNull();
  });

  it('pins My climbs locally and restores the pin on the next visit', async () => {
    const firstVisit = renderHub();
    fireEvent.click(await firstVisit.findByLabelText('pin-library.smart.createdClimbs.title'));
    await waitFor(() =>
      expect(asyncStorage.setItem).toHaveBeenCalledWith(
        'boardsesh_pinned_smart_playlists_v1_me',
        JSON.stringify(['CREATED_CLIMBS']),
      ),
    );
    expect(
      firstVisit.container
        .querySelector('[data-card="library.smart.createdClimbs.title"]')
        ?.getAttribute('data-pinned'),
    ).toBe('true');
    expect(
      firstVisit.container.querySelector('[data-scroll-section="library.sections.forYou"]')?.textContent,
    ).not.toContain('library.smart.createdClimbs.title');
    firstVisit.unmount();

    const nextVisit = renderHub();
    await waitFor(() =>
      expect(
        nextVisit.container
          .querySelector('[data-card="library.smart.createdClimbs.title"]')
          ?.getAttribute('data-pinned'),
      ).toBe('true'),
    );
    expect(nextVisit.container.querySelectorAll('[data-card="library.smart.createdClimbs.title"]')).toHaveLength(1);
    expect(pinPlaylist).not.toHaveBeenCalled();
    expect(unpinPlaylist).not.toHaveBeenCalled();
  });
});

describe('DiscoverLibrary create flow', () => {
  it('prepends a created playlist to the ["userPlaylists"] cache the picker reads', async () => {
    const created = {
      id: '99',
      uuid: 'p-new',
      name: 'Crimps',
      climbCount: 0,
      boardType: 'kilter',
      layoutId: 1,
      isPublic: false,
      followerCount: 0,
      isFollowedByMe: false,
      isPinnedByMe: false,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    createPlaylist.mockResolvedValue(created);

    const { getByLabelText, queryClient } = renderHub();
    // Seed the picker's cache so the prepend is observable against existing data.
    queryClient.setQueryData(['userPlaylists'], [{ ...created, uuid: 'p-old', name: 'Slopers' }]);

    fireEvent.click(getByLabelText('open-create'));
    await act(async () => {
      fireEvent.click(getByLabelText('submit-create'));
    });

    const cached = queryClient.getQueryData<Array<{ uuid: string }>>(['userPlaylists']);
    expect(cached?.map((playlist) => playlist.uuid)).toEqual(['p-new', 'p-old']);
  });

  it('shows the create failure inline in the sheet (not a toast) and keeps the sheet open', async () => {
    createPlaylist.mockRejectedValue(new Error('create failed'));

    const { getByLabelText, container } = renderHub();

    fireEvent.click(getByLabelText('open-create'));
    await act(async () => {
      fireEvent.click(getByLabelText('submit-create'));
    });

    // The error renders in the sheet's inline slot, not via the root toast (which
    // would be hidden behind the native sheet).
    expect(container.querySelector('[data-create-error="true"]')?.textContent).toBe(
      'bottomTabBar.createPlaylistFailed',
    );
    // No toast at all on create failure — a root toast would be hidden behind the
    // native sheet.
    expect(toast.showToast).not.toHaveBeenCalled();
    // The sheet stays open so the user can correct and retry.
    expect(getByLabelText('submit-create')).toBeTruthy();
  });

  it('clears the create error after the sheet is closed and reopened', async () => {
    createPlaylist.mockRejectedValue(new Error('create failed'));

    const { getByLabelText, queryByLabelText, container } = renderHub();

    fireEvent.click(getByLabelText('open-create'));
    await act(async () => {
      fireEvent.click(getByLabelText('submit-create'));
    });
    expect(container.querySelector('[data-create-error="true"]')).not.toBeNull();

    fireEvent.click(getByLabelText('close-create'));
    expect(queryByLabelText('submit-create')).toBeNull();

    fireEvent.click(getByLabelText('open-create'));
    // Reopened with a clean slate — no stale error from the previous attempt.
    expect(container.querySelector('[data-create-error="true"]')).toBeNull();
  });
});

// HIG Refresh content controls: a pull refetches every shelf on the hub.
describe('DiscoverLibrary pull to refresh', () => {
  function pull(container: HTMLElement) {
    fireEvent.click(container.querySelector('[data-refresh-control]') as HTMLElement);
  }
  function spinnerOn(container: HTMLElement) {
    return container.querySelector('[data-refresh-control]')?.getAttribute('data-refresh-control');
  }
  function hub() {
    return (
      <QueryClientProvider client={new QueryClient()}>
        <DiscoverLibrary />
      </QueryClientProvider>
    );
  }

  it('refetches owned, pinned, community, smart and setter shelves on a pull', async () => {
    followedSettersHook.data = [{ setterUsername: 'setter', climbCount: 3 }];
    const { container } = renderHub();

    await act(async () => pull(container));

    expect(userHook.refetch).toHaveBeenCalledTimes(1);
    expect(savedHook.refetch).toHaveBeenCalledTimes(1);
    expect(popularHook.refetch).toHaveBeenCalledTimes(1);
    expect(smartCountsHook.refetch).toHaveBeenCalledTimes(1);
    expect(followedSettersHook.refetch).toHaveBeenCalledTimes(1);
  });

  it('keeps the spinner until the playlist shelves finish loading', async () => {
    // Like the real hook: a refetch flips the shelf's loading flag at once.
    userHook.refetch.mockImplementationOnce(() => {
      userHook.isLoading = true;
    });
    const { container, rerender } = render(hub());

    await act(async () => pull(container));
    expect(spinnerOn(container)).toBe('true');

    userHook.isLoading = false;
    rerender(hub());
    expect(spinnerOn(container)).toBe('false');
  });
});

describe('DiscoverLibrary Material create FAB', () => {
  function readFabBottom(container: HTMLElement): number {
    const style = container.querySelector('[data-create-fab]')?.getAttribute('data-style') ?? '';
    const match = /"bottom":(-?\d+(?:\.\d+)?)/.exec(style);
    if (!match) throw new Error(`no bottom in FAB style: ${style}`);
    return Number(match[1]);
  }

  it('sits 16dp above the fixed-footer offset, which already carries the queue bar and rest pill', () => {
    chromeState.variant = 'material';
    // Material, climb on the wall, rest timer armed: 48dp queue bar + 54dp pill.
    // floatingControlBottom also carries the 64dp in-flow tab bar plus the inset,
    // which this screen already sits above, so the FAB must not read it.
    chromeState.metrics = {
      scrollBottomPadding: 0,
      fixedFooterBottom: 48 + 54,
      floatingControlBottom: 24 + 64 + 48 + 54,
    };
    const { container } = renderHub();
    expect(readFabBottom(container)).toBe(48 + 54 + 16);
  });

  it('drops to 16dp when nothing is docked', () => {
    chromeState.variant = 'material';
    chromeState.metrics = { scrollBottomPadding: 0, fixedFooterBottom: 0, floatingControlBottom: 24 + 80 };
    const { container } = renderHub();
    expect(readFabBottom(container)).toBe(16);
  });

  it('does not render on Liquid Glass, where create lives in the top chrome', () => {
    chromeState.variant = 'liquidGlass';
    const { container } = renderHub();
    expect(container.querySelector('[data-create-fab]')).toBeNull();
  });
});

describe('DiscoverLibrary scope (#8387)', () => {
  const community = (uuid: string, extra: Partial<PlaylistItem> = {}): PlaylistItem => ({
    uuid,
    name: uuid,
    climbCount: 10,
    creatorId: 'someone',
    creatorName: 'Sam',
    boardType: 'kilter',
    layoutId: 1,
    ...extra,
  });
  const popularInput = () =>
    communityOptions
      .filter((options) => options.input.sortBy === 'popular' && !options.input.generatedRecommendation)
      .at(-1);
  const madeOptions = () => communityOptions.filter((options) => options.input.generatedRecommendation).at(-1);

  it("scopes every shelf to the active board's layout by default", () => {
    popularHook.playlists = [community('here')];
    newHook.playlists = [community('fresh')];
    const { container } = renderHub();
    expect(popularInput()?.input).toMatchObject({ boardType: 'kilter', layoutId: 1, excludeCreatorIds: ['me'] });
    expect(savedOptions.at(-1)).toMatchObject({ boardType: 'kilter', layoutId: 1 });
    expect(container.querySelector('[data-scroll-section="library.sections.popularOn"]')).not.toBeNull();
    expect(container.querySelector('[data-scroll-section="library.sections.newOn"]')).not.toBeNull();
    expect(container.querySelector('[data-card="here"]')?.getAttribute('data-board')).toBe('');
    expect(container.querySelector('[data-scope="layout"]')).not.toBeNull();
  });

  it('widens to the brand and names other layouts under the title, never on the art', () => {
    scopeState.width = 'brand';
    popularHook.playlists = [community('original'), community('homewall', { layoutId: 8 })];
    const { container } = renderHub();
    expect(popularInput()?.input).toMatchObject({ boardType: 'kilter' });
    expect(popularInput()?.input).not.toHaveProperty('layoutId');
    expect(userPlaylistsOptions.at(-1)).toMatchObject({ boardType: 'kilter', layoutId: undefined });
    expect(container.querySelector('[data-card="original"]')?.getAttribute('data-board')).toBe('');
    expect(container.querySelector('[data-card="homewall"]')?.getAttribute('data-board')).toBe('Kilter Homewall');
  });

  it('drops the board filter at every board and says so in the titles', () => {
    scopeState.width = 'all';
    popularHook.playlists = [community('mirror', { boardType: 'tension', layoutId: 10 })];
    const { container } = renderHub();
    expect(popularInput()?.input).not.toHaveProperty('boardType');
    expect(container.querySelector('[data-scroll-section="library.sections.popularEverywhere"]')).not.toBeNull();
    expect(container.querySelector('[data-card="mirror"]')?.getAttribute('data-board')).toBe('Tension 2 Mirror');
  });

  it('draws the shelves in the order Settings › Discover keeps', () => {
    sectionsState.order = ['popular', 'forYou', 'saved', 'mine', 'madeByBoardsesh', 'following', 'new'];
    popularHook.playlists = [community('popular-one')];
    const { container } = renderHub();
    const text = container.textContent ?? '';
    expect(text.indexOf('library.sections.popularOn')).toBeLessThan(text.indexOf('library.sections.forYou'));
  });

  it('does no fetch work for a hidden shelf (#6726)', () => {
    sectionsState.visible = {
      saved: false,
      mine: true,
      forYou: false,
      madeByBoardsesh: false,
      following: false,
      popular: false,
      new: true,
    };
    newHook.playlists = [community('fresh')];
    const { container } = renderHub();
    expect(setterStats.mock.calls.at(-1)?.[1]).toBe(false);
    expect(savedOptions.at(-1)?.token).toBeNull();
    for (const options of communityOptions) {
      if (options.input.sortBy === 'popular' || options.input.followedOnly || options.input.generatedRecommendation) {
        expect(options.enabled).toBe(false);
      }
    }
    expect(
      communityOptions.filter((options) => options.input.sortBy === 'recent' && !options.input.followedOnly).at(-1)
        ?.enabled,
    ).toBe(true);
    expect(container.querySelector('[data-scroll-section="library.sections.forYou"]')).toBeNull();
  });

  it('opens what is saved on other boards from the Saved footer', () => {
    savedHook.playlists = [{ uuid: 'saved', name: 'Saved list', climbCount: 2, isPinnedByMe: true }];
    savedHook.otherBoardsCount = 4;
    const { getByLabelText } = renderHub();
    fireEvent.click(getByLabelText('library.savedOtherBoards'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/(tabs)/discover/all', params: { source: 'saved' } });
  });

  describe('Made by Boardsesh', () => {
    const made = (uuid: string, extra: Partial<PlaylistItem> = {}) =>
      community(uuid, { creatorId: 'boardsesh', creatorName: 'Boardsesh', ...extra });
    const madeSection = (container: HTMLElement, key: string) =>
      container.querySelector(`[data-scroll-section="${key}"]`);

    it("asks for Boardsesh's lists on the active layout, most saved first", () => {
      madeHook.playlists = [made('crowd-favorites')];
      const { container } = renderHub();
      expect(madeOptions()?.input).toEqual({
        generatedRecommendation: true,
        sortBy: 'popular',
        boardType: 'kilter',
        layoutId: 1,
      });
      expect(madeOptions()?.enabled).toBe(true);
      const section = madeSection(container, 'library.sections.madeByBoardsesh');
      expect(section?.querySelector('[data-card="crowd-favorites"]')).not.toBeNull();
      // The title names the maker, so the card keeps the plain climb count.
      expect(section?.textContent).not.toContain('library.communityByline');
    });

    it('sits after For you and before the climbers you follow by default', () => {
      madeHook.playlists = [made('crowd-favorites')];
      followingHook.playlists = [community('crew-list')];
      const { container } = renderHub();
      const text = container.textContent ?? '';
      expect(text.indexOf('library.sections.forYou')).toBeLessThan(text.indexOf('library.sections.madeByBoardsesh'));
      expect(text.indexOf('library.sections.madeByBoardsesh')).toBeLessThan(text.indexOf('library.sections.following'));
    });

    it('widens with the capsule and says how wide in the title', () => {
      scopeState.width = 'brand';
      madeHook.playlists = [made('homewall-favorites', { layoutId: 8 })];
      const { container } = renderHub();
      expect(madeOptions()?.input).toMatchObject({ generatedRecommendation: true, boardType: 'kilter' });
      expect(madeOptions()?.input).not.toHaveProperty('layoutId');
      expect(madeSection(container, 'library.sections.madeByBoardseshFor')).not.toBeNull();
      expect(container.querySelector('[data-card="homewall-favorites"]')?.getAttribute('data-board')).toBe(
        'Kilter Homewall',
      );
    });

    it('drops the board filter at every board', () => {
      scopeState.width = 'all';
      madeHook.playlists = [made('mirror-favorites', { boardType: 'tension', layoutId: 10 })];
      const { container } = renderHub();
      expect(madeOptions()?.input).toEqual({ generatedRecommendation: true, sortBy: 'popular' });
      expect(madeSection(container, 'library.sections.madeByBoardseshEverywhere')).not.toBeNull();
    });

    it('starts no query when hidden in Settings › Discover', () => {
      sectionsState.visible = { ...sectionsState.visible, madeByBoardsesh: false };
      madeHook.playlists = [made('crowd-favorites')];
      const { container } = renderHub();
      expect(madeOptions()?.enabled).toBe(false);
      expect(madeSection(container, 'library.sections.madeByBoardsesh')).toBeNull();
    });

    it('hides when Boardsesh has no lists for this board', () => {
      const { container } = renderHub();
      expect(madeSection(container, 'library.sections.madeByBoardsesh')).toBeNull();
    });

    it('retries with the other shelves when it alone failed on an empty hub', () => {
      smartCountsHook.data = undefined;
      madeHook.hasError = true;
      const { getByLabelText } = renderHub();
      fireEvent.click(getByLabelText('library.errors.tryAgain'));
      expect(madeHook.refetch).toHaveBeenCalledTimes(1);
      expect(popularHook.refetch).not.toHaveBeenCalled();
    });
  });

  it('links to Settings › Discover', () => {
    popularHook.playlists = [community('one')];
    const { getByLabelText } = renderHub();
    fireEvent.click(getByLabelText('library.customizeDiscover'));
    expect(router.push).toHaveBeenLastCalledWith('/(tabs)/discover/settings/discover');
  });

  describe('when the board has few public playlists', () => {
    beforeEach(() => {
      popularHook.playlists = [community('only-one')];
      popularHook.totalCount = 1;
      newHook.playlists = [community('only-one')];
      newHook.totalCount = 1;
      scopeCountsHook.data = {
        boardType: 'kilter',
        layoutId: 1,
        layoutCount: 1,
        boardTypeCount: 6,
        allBoardsCount: 900,
        otherLayouts: [{ layoutId: 8, layoutName: 'Kilter Board Homewall', count: 5 }],
      };
    });

    it('asks for the wider counts only then, and shows the ladder in place of New', () => {
      const { container } = renderHub();
      expect(scopeCountsHook.options.at(-1)?.enabled).toBe(true);
      expect(container.querySelector('[data-ladder="1"]')).not.toBeNull();
      expect(container.querySelector('[data-scroll-section="library.sections.newOn"]')).toBeNull();
    });

    it('widens the capsule from a ladder row, never the active board', () => {
      const { getByLabelText } = renderHub();
      fireEvent.click(getByLabelText('widen-brand'));
      expect(scopeState.setWidth).toHaveBeenLastCalledWith('brand');
      fireEvent.click(getByLabelText('widen-all'));
      expect(scopeState.setWidth).toHaveBeenLastCalledWith('all');
    });

    it("makes Boardsesh's lists the first rung, and draws them only there", () => {
      madeHook.playlists = [community('crowd-favorites', { creatorName: 'Boardsesh' })];
      const { container } = renderHub();
      const rung = container.querySelector('[data-ladder] [data-scroll-section="library.sections.madeByBoardseshFor"]');
      expect(rung?.querySelector('[data-card="crowd-favorites"]')).not.toBeNull();
      expect(container.querySelectorAll('[data-card="crowd-favorites"]')).toHaveLength(1);
      expect(container.querySelector('[data-scroll-section="library.sections.madeByBoardsesh"]')).toBeNull();
    });

    it("leaves Boardsesh's lists out of the ladder when the shelf is hidden", () => {
      sectionsState.visible = { ...sectionsState.visible, madeByBoardsesh: false };
      madeHook.playlists = [community('crowd-favorites', { creatorName: 'Boardsesh' })];
      const { container } = renderHub();
      expect(container.querySelector('[data-ladder]')).not.toBeNull();
      expect(container.querySelector('[data-card="crowd-favorites"]')).toBeNull();
    });

    it('counts every private playlist on the scope, not just the first page', () => {
      ownedCountHook.playlists = Array.from({ length: 25 }, (_, index) => ({
        uuid: `private-${index}`,
        name: `Private ${index}`,
        climbCount: 3,
        isPublic: false,
      }));
      const { container } = renderHub();
      expect(ownedCountOptions.at(-1)).toMatchObject({
        token: 'token',
        boardType: 'kilter',
        layoutId: 1,
        pageSize: 500,
      });
      expect(container.querySelector('[data-private="25"]')).not.toBeNull();
    });

    it('rereads the private count when Discover comes back into focus', () => {
      renderHub();
      act(() => {
        focusState.callback?.();
      });
      expect(ownedCountHook.refetch).not.toHaveBeenCalled();
      act(() => {
        focusState.callback?.();
      });
      expect(ownedCountHook.refetch).toHaveBeenCalledTimes(1);
    });

    it('opens the one private playlist for Make public, flipping nothing', () => {
      ownedCountHook.playlists = [
        { uuid: 'public-one', name: 'Shared', climbCount: 3, isPublic: true },
        { uuid: 'private-one', name: 'Secret', climbCount: 3, isPublic: false },
      ];
      const { container, getByLabelText } = renderHub();
      expect(container.querySelector('[data-private="1"]')).not.toBeNull();
      fireEvent.click(getByLabelText('make-public'));
      expect(router.push).toHaveBeenLastCalledWith('/(tabs)/discover/private-one');
      expect(createPlaylist).not.toHaveBeenCalled();
    });

    it('lists the setters on the layout as the last rung', () => {
      ladderSetterHook.data = [{ setterUsername: 'lee', climbCount: 40 }];
      const { container } = renderHub();
      expect(ladderSetterStats).toHaveBeenLastCalledWith(
        expect.objectContaining({ boardName: 'kilter', layoutId: 1 }),
        true,
      );
      expect(
        container.querySelector('[data-scroll-section="library.ladder.settersOn"] [data-card="lee"]'),
      ).not.toBeNull();
    });

    it("never shows just because Boardsesh's lists are few or many", () => {
      popularHook.totalCount = 50;
      madeHook.playlists = [community('crowd-favorites', { creatorName: 'Boardsesh' })];
      madeHook.totalCount = 1;
      const { container } = renderHub();
      expect(container.querySelector('[data-ladder]')).toBeNull();
      expect(container.querySelector('[data-scroll-section="library.sections.madeByBoardsesh"]')).not.toBeNull();
      expect(ownedCountOptions.at(-1)?.token).toBeNull();
    });

    it('never shows at every board', () => {
      scopeState.width = 'all';
      const { container } = renderHub();
      expect(container.querySelector('[data-ladder]')).toBeNull();
      expect(scopeCountsHook.options.at(-1)?.enabled).toBe(false);
    });
  });
});
