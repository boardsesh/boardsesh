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
import { act, fireEvent, render as renderDom } from '@testing-library/react';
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
  coverClimbs?: { uuid: string; frames: string; layoutId: number; compatibleSizeIds?: number[] | null }[];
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
const draftCountHook = vi.hoisted(() => ({ data: undefined as number | undefined }));
const smartCountsHook = vi.hoisted(() => ({
  data: undefined as SmartCountItem[] | undefined,
  isLoading: false,
  isError: false,
  refetch: vi.fn(),
}));
const setterHook = vi.hoisted(() => ({
  data: [] as { setterUsername: string; climbCount: number }[],
  isLoading: false,
  isError: false,
  refetch: vi.fn(),
}));
const setterStats = vi.hoisted(() => vi.fn((_input: Record<string, unknown>, _enabled: boolean) => setterHook));
const setterAvatarHook = vi.hoisted(() => ({
  data: undefined as { setterUsername: string; userId: string; avatarUrl: string }[] | undefined,
}));
const setterAvatars = vi.hoisted(() =>
  vi.fn((_boardType: string | undefined, _usernames: readonly string[], _enabled: boolean) => setterAvatarHook),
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
const newBenchmarksHook = vi.hoisted(() => ({}) as CommunityShelfHook);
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
const DEFAULT_ORDER = [
  'yourPlaylists',
  'pick',
  'moreFromBoardsesh',
  'newBenchmarks',
  'popular',
  'setters',
  'new',
  'following',
];
const ALL_VISIBLE: Record<string, boolean> = {
  yourPlaylists: true,
  pick: true,
  moreFromBoardsesh: true,
  newBenchmarks: true,
  popular: true,
  setters: true,
  new: true,
  following: true,
};
const sectionsState = vi.hoisted(() => ({ order: [] as string[], visible: {} as Record<string, boolean> }));
const createPlaylist = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({ showToast: vi.fn() }));
// Theme variant + bottom-chrome metrics, so the Material create FAB's offset can
// be asserted. Defaults keep every other test on the variant-less glass path.
const chromeState = vi.hoisted(() => ({
  variant: undefined as 'material' | 'liquidGlass' | undefined,
  metrics: { scrollBottomPadding: 0, fixedFooterBottom: 0, floatingControlBottom: 0 },
}));
type CommunityOptions = { input: Record<string, unknown>; enabled?: boolean; pageSize?: number; document?: string };
const communityOptions = vi.hoisted(() => [] as CommunityOptions[]);
type UserPlaylistsOptions = {
  token: string | null;
  source?: string;
  boardType?: string;
  layoutId?: number;
  pageSize?: number;
  document?: string;
};
const userPlaylistsOptions = vi.hoisted(() => [] as UserPlaylistsOptions[]);
const ownedCountOptions = vi.hoisted(() => [] as UserPlaylistsOptions[]);
const savedOptions = vi.hoisted(() => [] as UserPlaylistsOptions[]);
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
      if (options.input.followedOnly) {
        return followingHook;
      }
      if (options.input.generatedKind === 'new-benchmarks') {
        return newBenchmarksHook;
      }
      if (options.input.generatedRecommendation) {
        return madeHook;
      }
      return options.input.sortBy === 'popular' ? popularHook : newHook;
    },
    usePlaylistScopeCounts: (options: { enabled?: boolean }) => {
      scopeCountsHook.options.push(options);
      return { data: options.enabled ? scopeCountsHook.data : undefined };
    },
    useSmartPlaylistCounts: () => smartCountsHook,
    useMyDraftClimbCount: () => draftCountHook,
    usePlaylistMutations: () => ({ createPlaylist }),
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
  }: {
    ladder: { count: number; privatePlaylistCount: number; widen: { target: string }[] };
    onWiden: (width: string) => void;
    onMakePublic: () => void;
  }) =>
    createElement(
      'section',
      { 'data-ladder': ladder.count, 'data-private': ladder.privatePlaylistCount },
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
    ),
}));
vi.mock('../../../../src/components/TextAction', () => ({
  TextAction: ({ label, onPress }: { label: string; onPress: () => void }) =>
    createElement('button', { 'aria-label': label, onClick: onPress }, label),
}));
vi.mock('../../../../src/components/Button', () => ({
  Button: ({ title, icon, onPress }: { title: string; icon?: string; onPress: () => void }) =>
    createElement('button', { 'aria-label': title, 'data-button-icon': icon, onClick: onPress }, title),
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
// The cover board rule has its own tests; here, a climb draws on the climber's
// board when there is one, else at a made-up size 0 on its own layout.
vi.mock('../../../../src/lib/playlists/playlist-cover-board', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../src/lib/playlists/playlist-cover-board')>();
  return {
    ...actual,
    resolvePlaylistCoverRender: (
      boardType: string,
      climb: { uuid: string; frames: string; layoutId: number } | null | undefined,
      board: { boardName: string; layoutId: number; sizeId: number; setIds: string } | null,
    ) =>
      climb
        ? {
            climbUuid: climb.uuid,
            frames: climb.frames,
            boardName: board?.boardName ?? boardType,
            layoutId: board?.layoutId ?? climb.layoutId,
            sizeId: board?.sizeId ?? 0,
            setIds: board?.setIds ?? '',
          }
        : null,
  };
});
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
  useSetterStats: (input: Record<string, unknown>, enabled: boolean) => setterStats(input, enabled),
  useSetterAvatars: (boardType: string | undefined, usernames: readonly string[], enabled: boolean) =>
    setterAvatars(boardType, usernames, enabled),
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
type CardMockProps = {
  name: string;
  size?: string;
  mutedGrade?: string | null;
  mutedDetail?: string | null;
  boardType?: string;
  coverClimbUuid?: string;
  coverBoardName?: string;
  coverLayoutId?: number;
  coverSizeId?: number;
  onOpen: (key: string) => void;
};
/** A cover's climb and the board it draws on, `''` for the colour cover. */
const coverAttribute = (props: Omit<CardMockProps, 'name' | 'onOpen'>) =>
  props.coverClimbUuid
    ? `${props.coverClimbUuid}@${props.coverBoardName}:${props.coverLayoutId}:${props.coverSizeId}`
    : '';
const cardAttributes = (props: CardMockProps) => ({
  'data-card': props.name,
  'data-size': props.size,
  'data-muted': [props.mutedGrade, props.mutedDetail].filter(Boolean).join(' · '),
  'data-cover': coverAttribute(props),
});
vi.mock('../../../../src/components/playlist/DiscoverPlaylistCard', () => ({
  DiscoverPlaylistCard: (props: CardMockProps & { uuid: string }) =>
    createElement(
      'div',
      cardAttributes(props),
      createElement(
        'button',
        { 'aria-label': `open-${props.name}`, onClick: () => props.onOpen(props.uuid) },
        props.name,
      ),
    ),
  DiscoverSmartPlaylistCard: (props: CardMockProps & { smartType: string }) =>
    createElement(
      'div',
      { ...cardAttributes(props), 'data-smart-card': props.smartType },
      createElement(
        'button',
        { 'aria-label': `open-${props.name}`, onClick: () => props.onOpen(props.smartType) },
        props.name,
      ),
    ),
  DiscoverPlaylistQuickTile: (
    props: Omit<CardMockProps, 'name' | 'onOpen'> & { uuid: string; title: string; onOpen: (uuid: string) => void },
  ) =>
    createElement(
      'button',
      {
        'data-tile': props.uuid,
        'data-cover': coverAttribute(props),
        'aria-label': `tile-${props.title}`,
        onClick: () => props.onOpen(props.uuid),
      },
      props.title,
    ),
  DiscoverSmartQuickTile: (props: { smartType: string; title: string; onOpen: (type: string) => void }) =>
    createElement(
      'button',
      {
        'data-tile': `smart:${props.smartType}`,
        'aria-label': `tile-${props.title}`,
        onClick: () => props.onOpen(props.smartType),
      },
      props.title,
    ),
}));
vi.mock('../../../../src/components/playlist/DiscoverQuickGrid', () => ({
  DiscoverQuickGrid: ({ tiles, footer }: { tiles: { key: string; element: ReactNode }[]; footer?: ReactNode }) =>
    createElement(
      'section',
      { 'data-grid': tiles.length },
      tiles.map((tile) => createElement('div', { key: tile.key }, tile.element)),
      footer,
    ),
  DiscoverQuickGridLink: ({ label, onPress }: { label: string; onPress: () => void }) =>
    createElement('button', { 'aria-label': label, onClick: onPress }, label),
}));
vi.mock('../../../../src/components/playlist/DiscoverHeroSection', () => ({
  DiscoverHeroSection: ({
    playlist,
    title,
    muted,
    covers,
    onOpen,
  }: {
    playlist: { uuid: string };
    title: string;
    muted: { grade: string | null; detail: string | null };
    covers: { climbUuid: string; boardName: string; layoutId: number; sizeId: number }[];
    onOpen: (uuid: string) => void;
  }) =>
    createElement(
      'section',
      {
        'data-hero': playlist.uuid,
        'data-muted': [muted.grade, muted.detail].filter(Boolean).join(' · '),
        'data-covers': covers
          .map((cover) => `${cover.climbUuid}@${cover.boardName}:${cover.layoutId}:${cover.sizeId}`)
          .join(','),
      },
      createElement('button', { 'aria-label': 'open-hero', onClick: () => onOpen(playlist.uuid) }, title),
    ),
}));
vi.mock('../../../../src/components/playlist/DiscoverSetterShelf', () => ({
  DiscoverSetterShelf: ({
    title,
    setters,
    loading,
    countLabel,
    avatars,
    onOpen,
  }: {
    title: string;
    setters: { username: string; climbCount: number }[];
    loading: boolean;
    countLabel: (count: number) => string;
    avatars?: { setterUsername: string; avatarUrl?: string | null }[];
    onOpen: (username: string) => void;
  }) =>
    createElement(
      'section',
      {
        'data-setters': title,
        'data-loading': loading,
        'data-avatars': (avatars ?? []).map((avatar) => avatar.setterUsername).join(','),
      },
      createElement('h2', null, title),
      setters.map((setter) =>
        createElement(
          'button',
          { key: setter.username, 'data-setter': setter.username, onClick: () => onOpen(setter.username) },
          `${setter.username} ${countLabel(setter.climbCount)}`,
        ),
      ),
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
    cardSize,
  }: {
    cardSize?: string;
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
      {
        'data-scroll-section': title,
        'data-loading': loading,
        'data-loading-more': isLoadingMore,
        'data-card-size': cardSize,
      },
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
      { 'data-chrome': true },
      createElement('button', { 'aria-label': 'open-create', onClick: onCreate }, 'create'),
      children,
    ),
}));

import DiscoverLibrary from '../index';
import {
  DISCOVER_MIXES_WITH_COVERS,
  DISCOVER_PLAYLISTS_WITH_COVER,
  GET_LIBRARY_PLAYLISTS_WITH_COVER,
  GET_OWN_PLAYLISTS_WITH_COVER,
} from '../../../../src/lib/graphql/operations';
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
  setterHook.data = [];
  setterHook.isLoading = false;
  setterHook.isError = false;
  setterHook.refetch.mockClear();
  setterStats.mockClear();
  setterAvatarHook.data = undefined;
  setterAvatars.mockClear();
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
    { type: 'RECOMMENDED_FRESH', count: 0 },
    { type: 'FIVE_STARS', count: 523 },
    { type: 'MOST_REPEATED', count: 292 },
    { type: 'PROJECTS', count: 92 },
    { type: 'LIKED_CLIMBS', count: 46 },
  ];
  smartCountsHook.isLoading = false;
  draftCountHook.data = undefined;
  smartCountsHook.isError = false;
  smartCountsHook.refetch.mockClear();
  Object.assign(popularHook, makeShelfHook());
  Object.assign(newHook, makeShelfHook());
  Object.assign(followingHook, makeShelfHook());
  Object.assign(madeHook, makeShelfHook());
  Object.assign(newBenchmarksHook, makeShelfHook());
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
  sectionsState.order = [...DEFAULT_ORDER];
  sectionsState.visible = { ...ALL_VISIBLE };
  ownedCountHook.playlists = [];
  ownedCountHook.refetch.mockClear();
  ownedCountOptions.length = 0;
  createPlaylist.mockReset();
  toast.showToast.mockClear();
  communityOptions.length = 0;
  vi.mocked(router.push).mockClear();
});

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
/** A Boardsesh list, named the way the nightly job names them. */
const made = (uuid: string, name: string, extra: Partial<PlaylistItem> = {}): PlaylistItem =>
  community(uuid, { name, creatorId: 'boardsesh', creatorName: 'Boardsesh', ...extra });
const GRADE_SUMMARY = { gradedClimbCount: 20, p10Difficulty: 16, p90Difficulty: 22 };
const popularInput = () =>
  communityOptions
    .filter((options) => options.input.sortBy === 'popular' && !options.input.generatedRecommendation)
    .at(-1);
const madeOptions = () =>
  communityOptions
    .filter((options) => options.input.generatedRecommendation && options.input.generatedKind !== 'new-benchmarks')
    .at(-1);
const newBenchmarksOptions = () =>
  communityOptions.filter((options) => options.input.generatedKind === 'new-benchmarks').at(-1);
const sectionOrder = (container: HTMLElement): string[] =>
  Array.from(container.querySelectorAll('[data-grid], [data-hero], [data-scroll-section], [data-setters]')).map(
    (element) =>
      element.getAttribute('data-scroll-section') ??
      element.getAttribute('data-setters') ??
      (element.hasAttribute('data-grid') ? 'grid' : 'hero'),
  );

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
    expect(communityOptions.at(-1)?.enabled).toBe(true);
  });
});

describe('DiscoverLibrary layout (#8387, Hub B)', () => {
  beforeEach(() => {
    savedHook.playlists = [{ uuid: 'saved-1', name: 'Saved one', climbCount: 12 }];
    madeHook.playlists = [
      made('hidden', 'Hidden Gems · Kilter Original 12 x 12 @ 40°', { icon: 'DiamondOutlined' }),
      made('crowd', 'Crowd Favorites · Kilter Original 12 x 12 @ 40°', { icon: 'LocalFireDepartmentOutlined' }),
    ];
    popularHook.playlists = [community('popular-1')];
    newHook.playlists = [community('new-1')];
    followingHook.playlists = [community('crew-1')];
    setterHook.data = [{ setterUsername: 'CrimpLord', climbCount: 8 }];
  });

  it('puts the scope capsule in the scroll content, not the floating chrome', () => {
    const { container } = renderHub();
    expect(container.querySelector('[data-chrome] [data-scope]')).toBeNull();
    expect(container.querySelector('[data-scope="layout"]')).not.toBeNull();
  });

  it('asks every shelf and the grid for cover climbs through the app’s own documents', () => {
    renderHub();
    // Web shares the default documents, so the app names its own.
    expect(popularInput()?.document).toBe(DISCOVER_PLAYLISTS_WITH_COVER);
    expect(madeOptions()?.document).toBe(DISCOVER_MIXES_WITH_COVERS);
    expect(communityOptions.every((options) => options.document !== undefined)).toBe(true);
    expect(savedOptions.at(-1)?.document).toBe(GET_LIBRARY_PLAYLISTS_WITH_COVER);
    expect(userPlaylistsOptions.at(-1)?.document).toBe(GET_OWN_PLAYLISTS_WITH_COVER);
    // The ladder only counts lists: no covers.
    expect(ownedCountOptions.at(-1)?.document).toBeUndefined();
  });

  it('hands each card and tile its first climb on the climber’s board, and none to a list without one', () => {
    const cover = (uuid: string) => [{ uuid, frames: 'p1r12', layoutId: 1 }];
    popularHook.playlists = [community('popular-1', { coverClimbs: cover('popular-climb') }), community('bare')];
    savedHook.playlists = [{ uuid: 'saved-1', name: 'Saved one', climbCount: 12, coverClimbs: cover('saved-climb') }];
    const { container } = renderHub();
    const popular = container.querySelector('[data-scroll-section="library.sections.popular"]');
    expect(popular?.querySelector('[data-card="popular-1"]')?.getAttribute('data-cover')).toBe(
      'popular-climb@kilter:1:10',
    );
    expect(popular?.querySelector('[data-card="bare"]')?.getAttribute('data-cover')).toBe('');
    expect(container.querySelector('[data-tile="saved-1"]')?.getAttribute('data-cover')).toBe(
      'saved-climb@kilter:1:10',
    );
  });

  it('draws grid, pick, More from Boardsesh, Popular, Setters, New, then Following', () => {
    const { container } = renderHub();
    expect(sectionOrder(container)).toEqual([
      'grid',
      'hero',
      'library.sections.moreFromBoardsesh',
      'library.sections.popular',
      'library.sections.setters',
      'library.sections.new',
      'library.sections.following',
    ]);
  });

  it('draws large cards for More from Boardsesh and Popular, small ones for New', () => {
    const { container } = renderHub();
    const size = (title: string) =>
      container.querySelector(`[data-scroll-section="${title}"]`)?.getAttribute('data-card-size');
    expect(size('library.sections.moreFromBoardsesh')).toBe('large');
    expect(size('library.sections.popular')).toBe('large');
    expect(size('library.sections.new')).toBe('small');
  });

  it('draws the sections in the order Settings › Discover keeps', () => {
    sectionsState.order = ['popular', 'yourPlaylists', 'pick', 'moreFromBoardsesh', 'setters', 'new', 'following'];
    const { container } = renderHub();
    expect(sectionOrder(container).slice(0, 2)).toEqual(['library.sections.popular', 'grid']);
  });

  it('does no fetch work for a hidden section (#6726)', () => {
    sectionsState.visible = {
      yourPlaylists: false,
      pick: false,
      moreFromBoardsesh: false,
      newBenchmarks: false,
      popular: false,
      setters: false,
      new: true,
      following: false,
    };
    const { container } = renderHub();
    expect(setterStats.mock.calls.at(-1)?.[1]).toBe(false);
    expect(savedOptions.at(-1)?.token).toBeNull();
    expect(userPlaylistsOptions.at(-1)?.token).toBeNull();
    expect(madeOptions()?.enabled).toBe(false);
    expect(newBenchmarksOptions()?.enabled).toBe(false);
    expect(popularInput()?.enabled).toBe(false);
    expect(communityOptions.filter((options) => options.input.followedOnly).at(-1)?.enabled).toBe(false);
    expect(
      communityOptions
        .filter(
          (options) =>
            options.input.sortBy === 'recent' && !options.input.followedOnly && !options.input.generatedRecommendation,
        )
        .at(-1)?.enabled,
    ).toBe(true);
    expect(sectionOrder(container)).toEqual(['library.sections.new']);
  });

  it('keeps asking for Boardsesh lists while either the pick or More from Boardsesh shows', () => {
    sectionsState.visible = { ...ALL_VISIBLE, pick: false };
    const { container } = renderHub();
    expect(madeOptions()?.enabled).toBe(true);
    expect(container.querySelector('[data-hero]')).toBeNull();
    // With no pick, every Boardsesh list stays on the shelf.
    expect(container.querySelector('[data-card="Crowd Favorites"]')).not.toBeNull();
  });

  it('links to Settings › Discover', () => {
    const { getByLabelText } = renderHub();
    const customize = getByLabelText('library.customizeDiscover');
    // An outlined button with the sliders glyph, not a bare text link.
    expect(customize.getAttribute('data-button-icon')).toBe('view.options');
    fireEvent.click(customize);
    expect(router.push).toHaveBeenLastCalledWith('/(tabs)/discover/settings/discover');
  });

  it('draws no pin control on any card', () => {
    const { container } = renderHub();
    expect(container.querySelector('[aria-label^="pin-"]')).toBeNull();
  });
});

describe('DiscoverLibrary quick grid', () => {
  const tiles = (container: HTMLElement) =>
    Array.from(container.querySelectorAll('[data-tile]')).map((tile) => tile.getAttribute('data-tile'));

  it('puts saved first, then your own, then your smart lists with climbs, six at most', () => {
    savedHook.playlists = [
      { uuid: 'saved-a', name: 'Saved A', climbCount: 3 },
      { uuid: 'mine-b', name: 'Mine B', climbCount: 5 },
    ];
    userHook.playlists = [
      { uuid: 'mine-b', name: 'Mine B', climbCount: 5 },
      { uuid: 'mine-c', name: 'Mine C', climbCount: 7 },
    ];
    const { container } = renderHub();
    expect(tiles(container)).toEqual([
      'saved-a',
      'mine-b',
      'mine-c',
      'smart:LIKED_CLIMBS',
      'smart:FIVE_STARS',
      'smart:CREATED_CLIMBS',
    ]);
    // A tile shows its title alone: no count.
    expect(container.querySelector('[data-tile="saved-a"]')?.textContent).toBe('Saved A');
  });

  it('asks for six of each, scoped like the shelves', () => {
    renderHub();
    expect(savedOptions.at(-1)).toMatchObject({ token: 'token', pageSize: 6, boardType: 'kilter', layoutId: 1 });
    expect(userPlaylistsOptions.at(-1)).toMatchObject({
      token: 'token',
      pageSize: 6,
      boardType: 'kilter',
      layoutId: 1,
    });
  });

  it('falls back to smart lists when the climber has nothing of their own here (MoonBoard)', () => {
    activeBoardState.data = { boardType: 'moonboard', layoutId: 3, sizeId: 1, setIds: '1', angle: 40 };
    smartCountsHook.data = [
      { type: 'FIVE_STARS', count: 1073 },
      { type: 'LIKED_CLIMBS', count: 0 },
      { type: 'CREATED_CLIMBS', count: 0 },
      { type: 'PROJECTS', count: 0 },
      { type: 'MOST_REPEATED', count: 0 },
    ];
    savedHook.otherBoardsCount = 5;
    const { container, getByLabelText } = renderHub();
    // The list with climbs first, then empty ones only up to two rows.
    expect(tiles(container)).toEqual([
      'smart:FIVE_STARS',
      'smart:LIKED_CLIMBS',
      'smart:CREATED_CLIMBS',
      'smart:PROJECTS',
    ]);
    fireEvent.click(getByLabelText('library.quickGrid.seeAll'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/(tabs)/discover/all', params: { source: 'saved' } });
  });

  it('counts drafts toward My climbs, so a climber with only drafts keeps its tile up front', () => {
    activeBoardState.data = { boardType: 'moonboard', layoutId: 3, sizeId: 1, setIds: '1', angle: 40 };
    smartCountsHook.data = [
      { type: 'FIVE_STARS', count: 1073 },
      { type: 'LIKED_CLIMBS', count: 0 },
      { type: 'CREATED_CLIMBS', count: 0 },
      { type: 'PROJECTS', count: 0 },
      { type: 'MOST_REPEATED', count: 0 },
    ];
    draftCountHook.data = 2;
    const { container } = renderHub();
    expect(tiles(container).slice(0, 2)).toEqual(['smart:FIVE_STARS', 'smart:CREATED_CLIMBS']);
  });

  it('opens tiles: a playlist by uuid, a smart list by type', () => {
    savedHook.playlists = [{ uuid: 'saved-a', name: 'Saved A', climbCount: 3 }];
    const { getByLabelText } = renderHub();
    fireEvent.click(getByLabelText('tile-Saved A'));
    expect(router.push).toHaveBeenLastCalledWith('/(tabs)/discover/saved-a');
    fireEvent.click(getByLabelText('tile-library.smart.likedClimbs.title'));
    expect(router.push).toHaveBeenLastCalledWith({
      pathname: '/(tabs)/discover/smart/[type]',
      params: { type: 'LIKED_CLIMBS', source: 'discover' },
    });
  });

  it('links to the whole library only when the grid could not show it all', () => {
    userHook.playlists = [{ uuid: 'mine-a', name: 'Mine A', climbCount: 3 }];
    const few = renderHub();
    expect(few.queryByLabelText('library.quickGrid.seeAll')).toBeNull();
    few.unmount();

    Object.assign(userHook, { totalCount: 9 });
    const many = renderHub();
    fireEvent.click(many.getByLabelText('library.quickGrid.seeAll'));
    expect(router.push).toHaveBeenLastCalledWith('/(tabs)/discover/all');
    Object.assign(userHook, { totalCount: undefined });
  });

  it('waits for the smart counts before adding smart tiles, so the grid never reshuffles', () => {
    smartCountsHook.data = undefined;
    savedHook.playlists = [{ uuid: 'saved-a', name: 'Saved A', climbCount: 3 }];
    const { container } = renderHub();
    expect(tiles(container)).toEqual(['saved-a']);
  });

  it('is not drawn signed out', () => {
    authState.isAuthenticated = false;
    const { container } = renderHub();
    expect(container.querySelector('[data-grid]')).toBeNull();
  });
});

describe('DiscoverLibrary Made by Boardsesh pick', () => {
  it("asks for Boardsesh's lists on the active layout, most saved first", () => {
    madeHook.playlists = [made('crowd', 'Crowd Favorites · Kilter Original 12 x 12 @ 40°')];
    renderHub();
    expect(madeOptions()?.input).toEqual({
      generatedRecommendation: true,
      // The new-benchmarks lists have their own shelf.
      excludeGeneratedKinds: ['new-benchmarks'],
      sortBy: 'popular',
      boardType: 'kilter',
      layoutId: 1,
    });
    expect(madeOptions()?.enabled).toBe(true);
  });

  it('picks Crowd Favorites at the climber’s angle, titled by its kind, grade then angle', () => {
    madeHook.playlists = [
      made('hidden', 'Hidden Gems · Kilter Original 12 x 12 @ 40°'),
      made('crowd-45', 'Crowd Favorites · Kilter Original 12 x 12 @ 45°'),
      made('crowd-40', 'Crowd Favorites · Kilter Original 12 x 12 @ 40°', { gradeSummary: GRADE_SUMMARY }),
    ];
    madeHook.playlists[2].coverClimbs = ['one', 'two', 'three', 'four'].map((uuid) => ({
      uuid,
      frames: 'p1r12',
      layoutId: 1,
    }));
    const { container, getByLabelText } = renderHub();
    const hero = container.querySelector('[data-hero]');
    expect(hero?.getAttribute('data-hero')).toBe('crowd-40');
    expect(hero?.textContent).toBe('Crowd Favorites');
    // The grade cover prints the grades, so the caption keeps only the angle its kicker doesn't say.
    expect(hero?.getAttribute('data-muted')).toBe('40°');
    // The art draws its first three climbs, on the climber's board.
    expect(hero?.getAttribute('data-covers')).toBe('one@kilter:1:10,two@kilter:1:10,three@kilter:1:10');
    fireEvent.click(getByLabelText('open-hero'));
    expect(router.push).toHaveBeenLastCalledWith('/(tabs)/discover/crowd-40');
    // The pick never repeats on the shelf after it, and the 45° copy of it stays off:
    // the shelf shows each mix at the climber's angle only.
    const more = container.querySelector('[data-scroll-section="library.sections.moreFromBoardsesh"]');
    expect(more?.querySelector('[data-card="Crowd Favorites"]')).toBeNull();
    expect(more?.querySelector('[data-card="Hidden Gems"]')?.getAttribute('data-muted')).toBe('40°');
  });

  it('keeps the pick when a later page of Boardsesh lists loads', () => {
    madeHook.playlists = [
      made('crowd-45', 'Crowd Favorites · Kilter Original 12 x 12 @ 45°'),
      ...Array.from({ length: 9 }, (_, index) => made(`gems-${index}`, `Hidden Gems · Board ${index} @ 40°`)),
      // Page two: at the climber's angle, but the pick is already on screen.
      made('crowd-40', 'Crowd Favorites · Kilter Original 12 x 14 @ 40°'),
    ];
    const { container } = renderHub();
    expect(container.querySelector('[data-hero]')?.getAttribute('data-hero')).toBe('crowd-45');
  });

  it('keeps a later page’s copy of the pick at another angle off the shelf', () => {
    madeHook.playlists = [
      made('crowd-45', 'Crowd Favorites · Kilter Original 12 x 12 @ 45°'),
      ...Array.from({ length: 9 }, (_, index) => made(`gems-${index}`, `Hidden Gems · Board ${index} @ 40°`)),
      // Page two: the same list at the climber's angle.
      made('crowd-40', 'Crowd Favorites · Kilter Original 12 x 12 @ 40°'),
    ];
    const { container } = renderHub();
    expect(container.querySelector('[data-hero]')?.getAttribute('data-hero')).toBe('crowd-45');
    const more = container.querySelector('[data-scroll-section="library.sections.moreFromBoardsesh"]');
    expect(more?.querySelector('[data-card="Crowd Favorites"]')).toBeNull();
  });

  it('adds the smart lists Boardsesh picks for the climber after its nightly lists', () => {
    madeHook.playlists = [made('hidden', 'Hidden Gems · Kilter Original 12 x 12 @ 40°')];
    const { container } = renderHub();
    const more = container.querySelector('[data-scroll-section="library.sections.moreFromBoardsesh"]');
    const cards = Array.from(more?.querySelectorAll('[data-card]') ?? []).map(
      (card) => card.getAttribute('data-smart-card') ?? card.getAttribute('data-card'),
    );
    // Fresh has no climbs for this climber, so it stays out.
    expect(cards).toEqual(['RECOMMENDED_AT_LEVEL', 'RECOMMENDED_HIDDEN_GEMS', 'RECOMMENDED_CROWD_FAVORITES']);
    expect(more?.querySelector('[data-smart-card="RECOMMENDED_AT_LEVEL"]')?.getAttribute('data-muted')).toBe(
      'library.moreFromBoardsesh.forYou',
    );
  });

  it('widens with the capsule and names the board in the muted line', () => {
    scopeState.width = 'all';
    madeHook.playlists = [
      made('mirror', 'Crowd Favorites · TB2 Mirror 12 x 12 @ 40°', { boardType: 'tension', layoutId: 10 }),
    ];
    const { container } = renderHub();
    expect(madeOptions()?.input).toEqual({
      generatedRecommendation: true,
      excludeGeneratedKinds: ['new-benchmarks'],
      sortBy: 'popular',
    });
    expect(container.querySelector('[data-hero]')?.getAttribute('data-muted')).toBe('Tension 2 Mirror');
    expect(
      container.querySelector('[data-scroll-section="library.sections.moreFromBoardseshEverywhere"]'),
    ).not.toBeNull();
  });

  it('hides when Boardsesh has no lists for this board', () => {
    smartCountsHook.data = [];
    const { container } = renderHub();
    expect(container.querySelector('[data-hero]')).toBeNull();
    expect(container.querySelector('[data-scroll-section="library.sections.moreFromBoardsesh"]')).toBeNull();
  });
});

describe('DiscoverLibrary card muted line', () => {
  it('reads the creator alone beside a grade cover, with no climb count and no board line', () => {
    popularHook.playlists = [community('graded', { gradeSummary: GRADE_SUMMARY }), community('ungraded')];
    const { container } = renderHub();
    // The grade cover prints the grades in big type: the caption doesn't repeat them.
    const graded = container.querySelector('[data-card="graded"]')?.getAttribute('data-muted') ?? '';
    expect(graded).toBe('Sam');
    expect(container.querySelector('[data-card="ungraded"]')?.getAttribute('data-muted')).toBe('Sam');
  });

  it('hides the community See all while the shelf is still loading', () => {
    popularHook.isLoading = true;
    const { container, queryByLabelText } = renderHub();
    expect(container.querySelector('[data-scroll-section="library.sections.popular"]')).not.toBeNull();
    expect(queryByLabelText('library.sections.popular library.allPlaylists.seeAll')).toBeNull();
  });

  it('names the board instead of the creator once widened, the climber’s own layout included', () => {
    scopeState.width = 'brand';
    popularHook.playlists = [community('original'), community('homewall', { layoutId: 8 })];
    const { container } = renderHub();
    expect(popularInput()?.input).toMatchObject({ boardType: 'kilter' });
    expect(popularInput()?.input).not.toHaveProperty('layoutId');
    expect(container.querySelector('[data-card="original"]')?.getAttribute('data-muted')).toBe('Kilter Original');
    expect(container.querySelector('[data-card="homewall"]')?.getAttribute('data-muted')).toBe('Kilter Homewall');
  });

  it('drops the board filter at every board and says so in the titles', () => {
    scopeState.width = 'all';
    popularHook.playlists = [community('mirror', { boardType: 'tension', layoutId: 10 })];
    const { container } = renderHub();
    expect(popularInput()?.input).not.toHaveProperty('boardType');
    expect(container.querySelector('[data-scroll-section="library.sections.popularEverywhere"]')).not.toBeNull();
    expect(container.querySelector('[data-card="mirror"]')?.getAttribute('data-muted')).toBe('Tension 2 Mirror');
  });

  it("keeps the viewer's own playlists and Boardsesh's lists off the community shelves", () => {
    popularHook.playlists = [community('mine', { creatorId: 'me' }), community('theirs')];
    const { container } = renderHub();
    expect(container.querySelector('[data-scroll-section="library.sections.popular"] [data-card="mine"]')).toBeNull();
    expect(popularInput()?.input).toMatchObject({ generatedRecommendation: false });
  });
});

describe('DiscoverLibrary setters', () => {
  it('shows the layout’s setters as people, a dozen at most, without the empty ones', () => {
    setterHook.data = [
      { setterUsername: 'lee', climbCount: 40 },
      { setterUsername: 'nobody', climbCount: 0 },
      ...Array.from({ length: 14 }, (_, index) => ({ setterUsername: `setter-${index}`, climbCount: 3 })),
    ];
    const { container } = renderHub();
    expect(setterStats).toHaveBeenLastCalledWith(
      expect.objectContaining({ boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2', angle: 40 }),
      true,
    );
    const setters = Array.from(container.querySelectorAll('[data-setter]')).map((setter) =>
      setter.getAttribute('data-setter'),
    );
    expect(setters).toHaveLength(12);
    expect(setters[0]).toBe('lee');
    expect(setters).not.toContain('nobody');
  });

  it('counts every angle on an angle-bound board, like the setter page a circle opens (#5642)', () => {
    activeBoardState.data = { boardType: 'woods', layoutId: 1, sizeId: 1, setIds: '1', angle: 40 };
    renderHub();
    expect(setterStats.mock.calls.at(-1)?.[0]).toMatchObject({ crossAngleStats: true });
  });

  it('opens the setter in the Discover stack', () => {
    setterHook.data = [{ setterUsername: 'lee', climbCount: 40 }];
    const { container } = renderHub();
    fireEvent.click(container.querySelector('[data-setter="lee"]') as HTMLElement);
    expect(router.push).toHaveBeenLastCalledWith({
      pathname: '/(tabs)/discover/setter/[username]',
      params: { username: 'lee' },
    });
  });

  it('needs an active board', () => {
    activeBoardState.data = null;
    setterHook.data = [{ setterUsername: 'lee', climbCount: 40 }];
    const { container } = renderHub();
    expect(setterStats.mock.calls.at(-1)?.[1]).toBe(false);
    expect(setterAvatars.mock.calls.at(-1)?.[2]).toBe(false);
    expect(container.querySelector('[data-setters]')).toBeNull();
  });

  it('asks for photos of exactly the setters the row shows, on its board', () => {
    setterHook.data = [
      { setterUsername: 'lee', climbCount: 40 },
      { setterUsername: 'nobody', climbCount: 0 },
      ...Array.from({ length: 14 }, (_, index) => ({ setterUsername: `setter-${index}`, climbCount: 3 })),
    ];
    renderHub();
    const [boardType, usernames, enabled] = setterAvatars.mock.calls.at(-1) ?? [];
    expect(boardType).toBe('kilter');
    expect(enabled).toBe(true);
    expect(usernames).toHaveLength(12);
    expect(usernames?.[0]).toBe('lee');
    expect(usernames).not.toContain('nobody');
  });

  it('hands the photos to the row, and nothing before they arrive', () => {
    setterHook.data = [
      { setterUsername: 'lee', climbCount: 40 },
      { setterUsername: 'sam', climbCount: 12 },
    ];
    const first = renderHub();
    expect(first.container.querySelector('[data-setters]')?.getAttribute('data-avatars')).toBe('');
    first.unmount();

    setterAvatarHook.data = [{ setterUsername: 'sam', userId: 'user-2', avatarUrl: 'https://cdn.example/sam.jpg' }];
    const { container } = renderHub();
    expect(container.querySelector('[data-setters]')?.getAttribute('data-avatars')).toBe('sam');
  });

  it('asks for no photos while the setters row is hidden', () => {
    sectionsState.visible = { ...sectionsState.visible, setters: false };
    setterHook.data = [{ setterUsername: 'lee', climbCount: 40 }];
    renderHub();
    expect(setterAvatars.mock.calls.at(-1)?.[2]).toBe(false);
  });
});

describe('DiscoverLibrary owned playlists and the active board', () => {
  it('holds the playlist reads until the stored active board has been read', () => {
    // A cold start reads the board from storage. Asking before it lands sends
    // an unfiltered page that is dropped the moment the board filter arrives.
    activeBoardState.data = null;
    activeBoardState.isLoading = true;

    renderHub();

    expect(userPlaylistsOptions.length).toBeGreaterThan(0);
    for (const options of userPlaylistsOptions) {
      expect(options.token).toBeNull();
    }
  });

  it('asks for every board’s playlists when the read settles with no active board', () => {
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
    for (const options of userPlaylistsOptions) {
      expect(options.token).toBe('token');
    }
  });
});

describe('DiscoverLibrary New benchmarks shelf', () => {
  const newList = (uuid: string, name: string, extra: Partial<PlaylistItem> = {}) => made(uuid, name, extra);

  it("asks for the layout's new-benchmarks lists sized to the climber's board, newest first", () => {
    renderHub();
    expect(newBenchmarksOptions()?.input).toEqual({
      generatedRecommendation: true,
      generatedKind: 'new-benchmarks',
      sortBy: 'recent',
      boardType: 'kilter',
      layoutId: 1,
      sizeId: 10,
    });
    expect(newBenchmarksOptions()?.enabled).toBe(true);
  });

  it("uses Kilter's word, leads with the climber's angle and opens that list from See all", () => {
    newBenchmarksHook.playlists = [
      newList('nb-45', 'New Verified climbs · Kilter Board Original @ 45°', { climbCount: 7 }),
      newList('nb-40', 'New Verified climbs · Kilter Board Original @ 40°', { climbCount: 12 }),
    ];
    const { container, getByLabelText } = renderHub();
    const shelf = container.querySelector('[data-scroll-section="library.sections.newVerified"]');
    expect(shelf).not.toBeNull();
    const cards = Array.from(shelf?.querySelectorAll('[data-card]') ?? []).map((card) =>
      card.getAttribute('data-card'),
    );
    expect(cards).toEqual(['Kilter Board Original @ 40°', 'Kilter Board Original @ 45°']);
    expect(shelf?.querySelector('[data-card="Kilter Board Original @ 40°"]')?.getAttribute('data-muted')).toBe(
      'detail.climbCount',
    );
    fireEvent.click(getByLabelText('library.sections.newVerified library.allPlaylists.seeAll'));
    expect(router.push).toHaveBeenLastCalledWith('/(tabs)/discover/nb-40');
  });

  it('says benchmark on other boards and drops the size once the capsule widens', () => {
    activeBoardState.data = { boardType: 'tension', layoutId: 11, sizeId: 6, setIds: '1', angle: 40 };
    scopeState.width = 'brand';
    newBenchmarksHook.playlists = [newList('nb-mirror', 'New benchmarks · Tension Board 2 Mirror @ 40°')];
    const { container } = renderHub();
    expect(newBenchmarksOptions()?.input).toEqual({
      generatedRecommendation: true,
      generatedKind: 'new-benchmarks',
      sortBy: 'recent',
      boardType: 'tension',
    });
    expect(container.querySelector('[data-scroll-section="library.sections.newBenchmarksOn"]')).not.toBeNull();
  });

  it('draws nothing with no list, and never asks for a spray wall', () => {
    const empty = renderHub();
    expect(empty.container.querySelector('[data-scroll-section="library.sections.newVerified"]')).toBeNull();
    empty.unmount();

    communityOptions.length = 0;
    activeBoardState.data = { boardType: 'spray', layoutId: 900, sizeId: 1, setIds: '', angle: 40 };
    renderHub();
    expect(newBenchmarksOptions()?.enabled).toBe(false);
  });

  it('does no fetch work when hidden', () => {
    sectionsState.visible = { ...ALL_VISIBLE, newBenchmarks: false };
    newBenchmarksHook.playlists = [newList('nb-40', 'New Verified climbs · Kilter Board Original @ 40°')];
    const { container } = renderHub();
    expect(newBenchmarksOptions()?.enabled).toBe(false);
    expect(container.querySelector('[data-scroll-section="library.sections.newVerified"]')).toBeNull();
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

  it('retries the smart counts and the setters when they failed', () => {
    smartCountsHook.data = undefined;
    smartCountsHook.isError = true;
    setterHook.isError = true;
    const { getByLabelText } = renderHub();

    fireEvent.click(getByLabelText('library.errors.tryAgain'));
    expect(smartCountsHook.refetch).toHaveBeenCalledTimes(1);
    expect(setterHook.refetch).toHaveBeenCalledTimes(1);
    expect(popularHook.refetch).not.toHaveBeenCalled();
  });

  it('retries Boardsesh’s lists when they alone failed on an empty hub', () => {
    smartCountsHook.data = undefined;
    madeHook.hasError = true;
    const { getByLabelText } = renderHub();
    fireEvent.click(getByLabelText('library.errors.tryAgain'));
    expect(madeHook.refetch).toHaveBeenCalledTimes(1);
    expect(popularHook.refetch).not.toHaveBeenCalled();
  });

  it('keeps showing content (no error block) when a section errored but data is present', () => {
    userHook.hasError = true;
    userHook.playlists = [{ uuid: 'a', name: 'Alpha', climbCount: 1 }];
    const { queryByText } = renderHub();

    expect(queryByText('library.errors.loadTitle')).toBeNull();
  });

  it('shows locally available content offline instead of a placard', () => {
    connectivityState.effectiveOffline = true;
    savedHook.playlists = [{ uuid: 'saved-a', name: 'Saved A', climbCount: 3 }];
    const { container } = renderHub();
    expect(container.querySelector('[data-offline-state]')).toBeNull();
    expect(container.querySelector('[data-tile="saved-a"]')).not.toBeNull();
  });

  it('shows the offline placard when nothing is available', () => {
    connectivityState.effectiveOffline = true;
    smartCountsHook.data = undefined;
    const { container } = renderHub();
    expect(container.querySelector('[data-offline-state]')).not.toBeNull();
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
    expect(userHook.refetch).toHaveBeenCalled();
  });

  it('shows the create failure inline in the sheet (not a toast) and keeps the sheet open', async () => {
    createPlaylist.mockRejectedValue(new Error('create failed'));

    const { getByLabelText, container } = renderHub();

    fireEvent.click(getByLabelText('open-create'));
    await act(async () => {
      fireEvent.click(getByLabelText('submit-create'));
    });

    expect(container.querySelector('[data-create-error="true"]')?.textContent).toBe(
      'bottomTabBar.createPlaylistFailed',
    );
    expect(toast.showToast).not.toHaveBeenCalled();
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
    expect(container.querySelector('[data-create-error="true"]')).toBeNull();
  });
});

// HIG Refresh content controls: a pull refetches every section on the hub.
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

  it('refetches the grid, Boardsesh, community, smart and setter reads on a pull', async () => {
    const { container } = renderHub();

    await act(async () => pull(container));

    expect(userHook.refetch).toHaveBeenCalledTimes(1);
    expect(savedHook.refetch).toHaveBeenCalledTimes(1);
    expect(popularHook.refetch).toHaveBeenCalledTimes(1);
    expect(madeHook.refetch).toHaveBeenCalledTimes(1);
    expect(smartCountsHook.refetch).toHaveBeenCalledTimes(1);
    expect(setterHook.refetch).toHaveBeenCalledTimes(1);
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

  it('refetches the grid when Discover comes back into focus, not on the first focus', () => {
    renderHub();
    act(() => {
      focusState.callback?.();
    });
    expect(userHook.refetch).not.toHaveBeenCalled();
    act(() => {
      focusState.callback?.();
    });
    expect(userHook.refetch).toHaveBeenCalledTimes(1);
    expect(savedHook.refetch).toHaveBeenCalledTimes(1);
  });
});

describe('DiscoverLibrary Material create FAB', () => {
  function readFabBottom(container: HTMLElement): number {
    const style = container.querySelector('[data-create-fab]')?.getAttribute('data-style') ?? '';
    const match = /"bottom":(-?\d+(?:\.\d+)?)/.exec(style);
    if (!match) {
      throw new Error(`no bottom in FAB style: ${style}`);
    }
    return Number(match[1]);
  }

  it('sits 16dp above the fixed-footer offset, which already carries the queue bar and rest pill', () => {
    chromeState.variant = 'material';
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

describe('DiscoverLibrary when the board has few public playlists', () => {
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
    expect(container.querySelector('[data-scroll-section="library.sections.new"]')).toBeNull();
  });

  it('keeps the pick and the setters in their own sections beside the ladder', () => {
    madeHook.playlists = [made('crowd', 'Crowd Favorites · MoonBoard 2024 @ 40°')];
    setterHook.data = [{ setterUsername: 'lee', climbCount: 40 }];
    const { container } = renderHub();
    expect(container.querySelector('[data-hero="crowd"]')).not.toBeNull();
    expect(container.querySelector('[data-ladder] [data-hero]')).toBeNull();
    expect(container.querySelector('[data-setters] [data-setter="lee"]')).not.toBeNull();
  });

  it('widens the capsule from a ladder row, never the active board', () => {
    const { getByLabelText } = renderHub();
    fireEvent.click(getByLabelText('widen-brand'));
    expect(scopeState.setWidth).toHaveBeenLastCalledWith('brand');
    fireEvent.click(getByLabelText('widen-all'));
    expect(scopeState.setWidth).toHaveBeenLastCalledWith('all');
  });

  it('counts every private playlist on the scope, not just the grid’s six', () => {
    ownedCountHook.playlists = Array.from({ length: 25 }, (_, index) => ({
      uuid: `private-${index}`,
      name: `Private ${index}`,
      climbCount: 3,
      isPublic: false,
    }));
    const { container } = renderHub();
    expect(ownedCountOptions.at(-1)).toMatchObject({ token: 'token', boardType: 'kilter', layoutId: 1, pageSize: 500 });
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

  it('never shows at every board', () => {
    scopeState.width = 'all';
    const { container } = renderHub();
    expect(container.querySelector('[data-ladder]')).toBeNull();
    expect(scopeCountsHook.options.at(-1)?.enabled).toBe(false);
  });
});
