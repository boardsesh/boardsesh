// Exercise the actual list, hero and dock with controlled search responses and native chrome.
import { vi } from 'vitest';
import { render } from '@testing-library/react';
import { createElement, type ReactElement, type ReactNode } from 'react';
import climbsCatalog from '@boardsesh/i18n/locales/en-US/climbs.json';
import type { ClimbSearchInput } from '@boardsesh/shared-schema';
import type { NoBoardPreviewConfig } from '../../../lib/boards/no-board-preview';

type Children = { children?: ReactNode };
type PreviewClimb = { uuid: string; name: string; frames: string };
type SearchResult = {
  data: { pages: { climbs: PreviewClimb[] }[] } | undefined;
  isError: boolean;
  isFetching?: boolean;
  isPaused?: boolean;
  failureCount?: number;
};

const searchMock = vi.hoisted(() => vi.fn());
const refetchMock = vi.hoisted(() => vi.fn(async () => undefined));
const ensureBackgroundsMock = vi.hoisted(() => vi.fn(async () => null));
const rowContentProps = vi.hoisted(() => vi.fn());
const boardImageProps = vi.hoisted(() => vi.fn());
const renderDataMock = vi.hoisted(() => vi.fn());
const headerControls = vi.hoisted(() => ({ native: false, height: 130 }));
vi.mock('../../../hooks/use-native-root-header', () => ({ useNativeRootHeader: () => headerControls.native }));
vi.mock('expo-router/react-navigation', () => ({ useHeaderHeight: () => headerControls.height }));
const windowSize = vi.hoisted(() => ({ width: 393, height: 852 }));
const chromeMetrics = vi.hoisted(() => ({ scrollBottomPadding: 120, floatingControlBottom: 90 }));
// What the component subscribed with, by event name.
const keyboardListeners = vi.hoisted(() => new Map<string, () => void>());
// The setup's own list by board type, and a name search by the name asked for.
const searchResults = vi.hoisted(() => ({
  byBoard: {} as Record<string, SearchResult>,
  byName: {} as Record<string, SearchResult>,
}));

vi.mock('react-native', () => ({
  View: ({ children, testID }: Children & { testID?: string }) =>
    createElement('div', { 'data-testid': testID }, children),
  Pressable: ({
    children,
    onPress,
    testID,
    accessibilityHint,
    disabled,
  }: Children & { onPress?: () => void; testID?: string; accessibilityHint?: string; disabled?: boolean }) =>
    createElement(
      'button',
      { type: 'button', onClick: onPress, disabled, 'data-testid': testID, title: accessibilityHint },
      children,
    ),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles, hairlineWidth: 1, absoluteFill: {} },
  Platform: { OS: 'ios' },
  Keyboard: {
    isVisible: () => false,
    addListener: (eventName: string, listener: () => void) => {
      keyboardListeners.set(eventName, listener);
      return { remove: () => keyboardListeners.delete(eventName) };
    },
  },
  PixelRatio: { get: () => 3 },
  useWindowDimensions: () => windowSize,
}));
vi.mock('../../../lib/schedule-idle-task', () => ({
  scheduleIdleTask: (task: () => void) => {
    task();
    return { cancel: vi.fn() };
  },
}));
vi.mock('@shopify/flash-list', () => ({
  FlashList: <TItem,>({
    data,
    renderItem,
    keyExtractor,
    contentContainerStyle,
    contentInsetAdjustmentBehavior,
    ListHeaderComponent,
    ListEmptyComponent,
    ListFooterComponent,
  }: {
    data: TItem[];
    renderItem: (info: { item: TItem; index: number }) => ReactElement;
    keyExtractor: (item: TItem) => string;
    contentContainerStyle?: { paddingBottom?: number };
    contentInsetAdjustmentBehavior?: string;
    ListHeaderComponent?: ReactElement | null;
    ListEmptyComponent?: ReactElement | null;
    ListFooterComponent?: ReactElement | null;
  }) =>
    createElement(
      'div',
      {
        'data-testid': 'list',
        'data-padding-bottom': contentContainerStyle?.paddingBottom,
        'data-inset-adjustment': contentInsetAdjustmentBehavior,
      },
      ListHeaderComponent,
      data.length === 0
        ? ListEmptyComponent
        : data.map((item, index) => createElement('div', { key: keyExtractor(item) }, renderItem({ item, index }))),
      ListFooterComponent,
    ),
}));
vi.mock('expo-linear-gradient', () => ({ LinearGradient: () => null }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 0 }) }));
// Resolves against the real en-US catalog, with {{placeholder}} interpolation.
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, string | number>) => {
      const lookUp = (dottedKey: string) =>
        dottedKey
          .split('.')
          .reduce<unknown>(
            (node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined),
            climbsCatalog,
          );
      // i18next's `context`: `key_<context>` when the catalog has it, else `key`.
      const contextual = values?.context === undefined ? undefined : lookUp(`${key}_${values.context}`);
      const found = typeof contextual === 'string' ? contextual : lookUp(key);
      if (typeof found !== 'string') {
        return key;
      }
      return found.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(values?.[name] ?? ''));
    },
  }),
}));
vi.mock('../../SearchField', () => ({
  SearchField: ({ value, onChangeText }: { value: string; onChangeText: (text: string) => void }) => (
    <input value={value} onChange={(event) => onChangeText(event.target.value)} />
  ),
}));
vi.mock('../../Text', () => ({ Text: ({ children }: Children) => createElement('span', null, children) }));
vi.mock('../../Button', () => ({
  Button: ({ title, onPress, testID }: { title: string; onPress: () => void; testID?: string }) =>
    createElement('button', { type: 'button', onClick: onPress, 'data-testid': testID }, title),
}));
vi.mock('../../ClimbListItemContent', () => ({
  ClimbListItemContent: (props: { climb: PreviewClimb }) => {
    rowContentProps(props);
    return createElement('span', null, props.climb.name);
  },
  LiveClimbGrade: () => createElement('span', { 'data-testid': 'hero-grade' }),
  LiveClimbSubtitle: () => createElement('span', { 'data-testid': 'hero-stats' }),
}));
vi.mock('../../climb-list-thumbnail-metrics', () => ({ useClimbListThumbnailSize: () => ({ width: 76 }) }));
vi.mock('../../../lib/climb-row-display-preference', () => ({ useClimbRowField: () => true }));
vi.mock('../../climb-row-layout', () => ({ climbRowSeparatorInset: () => 104 }));
vi.mock('../../ClimbListRowSkeleton', () => ({
  ClimbListRowSkeleton: () => createElement('div', { 'data-testid': 'skeleton-row' }),
}));
vi.mock('../../BoardImageNative', () => ({
  BoardImageNative: (props: { frames: string }) => {
    boardImageProps(props);
    return createElement('div', { 'data-testid': 'hero-board', 'data-frames': props.frames });
  },
}));
vi.mock('../../board-discovery/board-builder-labels', () => ({
  boardTypeLabel: (boardName: string) =>
    boardName === 'moonboard' ? 'MoonBoard' : boardName.charAt(0).toUpperCase() + boardName.slice(1),
}));
vi.mock('../../../lib/board-details', () => ({ getBoardRenderData: renderDataMock }));
vi.mock('../../../lib/spray/use-spray-wall-token', () => ({ useSprayWallToken: () => '' }));
vi.mock('../../climb-list-row-styles', () => ({ climbListRowStyles: { contentRow: {}, separator: {} } }));
vi.mock('../../board-discovery/BoardConfigChips', () => ({
  BoardConfigChips: ({
    groupLabel,
    options,
    onSelect,
  }: {
    groupLabel: string;
    options: { key: string; label: string; value: number; selected: boolean }[];
    onSelect: (value: number) => void;
  }) =>
    createElement(
      'div',
      { role: 'group', 'aria-label': groupLabel },
      options.map((option) =>
        createElement(
          'button',
          { key: option.key, type: 'button', 'aria-pressed': option.selected, onClick: () => onSelect(option.value) },
          option.label,
        ),
      ),
    ),
}));
vi.mock('../../../lib/graphql/hooks/use-infinite-search-climbs', () => ({
  // A marker in place of the real function, so a test can see which rule the
  // preview asked for. The rule itself is tested with the hook.
  staleTimeUnlessEmpty: (staleTimeMs: number) => ({ unlessEmptyMs: staleTimeMs }),
  useInfiniteSearchClimbs: (input: ClimbSearchInput, enabled: boolean, options: unknown) => {
    searchMock(input, enabled, options);
    const result = (input.name ? searchResults.byName[input.name] : searchResults.byBoard[input.boardName]) ?? {
      data: undefined,
      isError: false,
    };
    return { failureCount: 0, ...result, refetch: refetchMock };
  },
}));
vi.mock('../../../lib/background-image-cache', () => ({ ensureBackgroundsCached: ensureBackgroundsMock }));
vi.mock('../../../hooks/use-bottom-chrome-metrics', () => ({
  useBottomChromeMetrics: () => chromeMetrics,
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({
    systemColors: { background: '#000', separator: '#333', secondaryLabel: '#999', secondaryBackground: '#111' },
    brandColors: { primary: '#A78BFA' },
    variant: 'liquidGlass',
  }),
  useAppColorScheme: () => 'dark',
}));
vi.mock('../../../theme/colors', () => ({
  androidFallbackColors: { light: { background: '#F4F1FB' }, dark: { background: '#0F0B16' } },
}));
vi.mock('../../../theme/tokens', () => ({
  spacing: { 1: 4, 2: 8, 3: 12, 4: 16, 5: 20, 6: 24 },
  borderRadius: { xl: 16, full: 9999 },
  shadows: { lg: {} },
}));

const { NoBoardClimbsPreview, NO_BOARD_PREVIEW_PAGE_SIZE } = await import('../NoBoardClimbsPreview');
const { publishConnectivityBannerHeight, __resetConnectivityBannerHeightForTests } =
  await import('../../../lib/connectivity-banner-inset-store');

const KILTER: NoBoardPreviewConfig = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20', angle: 40 };
const TENSION: NoBoardPreviewConfig = { boardName: 'tension', layoutId: 9, sizeId: 1, setIds: '8,9', angle: 35 };

function climbsFor(names: string[]): SearchResult {
  return {
    data: { pages: [{ climbs: names.map((name) => ({ uuid: `uuid-${name}`, name, frames: `frames-${name}` })) }] },
    isError: false,
  };
}

const onFindBoard = vi.fn();
const onClimbPress = vi.fn();
const onHeroPress = vi.fn();
const onSearchSettled = vi.fn();

function preview(
  configs: readonly NoBoardPreviewConfig[],
  active?: boolean,
  searchName?: string,
  inlineSearch = false,
) {
  return (
    <NoBoardClimbsPreview
      configs={configs}
      active={active}
      searchName={searchName}
      inlineSearch={inlineSearch}
      onFindBoard={onFindBoard}
      onClimbPress={onClimbPress}
      onHeroPress={onHeroPress}
      onSearchSettled={onSearchSettled}
    />
  );
}

function renderPreview(
  configs: readonly NoBoardPreviewConfig[] = [KILTER, TENSION],
  active?: boolean,
  searchName?: string,
) {
  return render(preview(configs, active, searchName));
}

function lastBoardImage() {
  return boardImageProps.mock.lastCall?.[0] as {
    frames: string;
    boardName: string;
    renderWidth: number;
    backgroundVariant: string;
    style: { width: number; height: number };
    playSurface?: boolean;
    retainPreviousOverlay?: boolean;
  };
}

function resetPreview() {
  headerControls.native = false;
  vi.clearAllMocks();
  windowSize.width = 393;
  windowSize.height = 852;
  chromeMetrics.scrollBottomPadding = 120;
  chromeMetrics.floatingControlBottom = 90;
  keyboardListeners.clear();
  __resetConnectivityBannerHeightForTests();
  // A portrait wall, about the shape of a Kilter 12x12.
  renderDataMock.mockReturnValue({ boardWidth: 1080, boardHeight: 1500 });
  searchResults.byName = {};
  searchResults.byBoard = {
    kilter: climbsFor(['Jwb', 'Pinch Me']),
    tension: climbsFor(['Mirror Mirror']),
  };
}

export {
  KILTER,
  TENSION,
  NO_BOARD_PREVIEW_PAGE_SIZE,
  chromeMetrics,
  climbsFor,
  ensureBackgroundsMock,
  headerControls,
  keyboardListeners,
  lastBoardImage,
  onClimbPress,
  onFindBoard,
  onHeroPress,
  onSearchSettled,
  preview,
  publishConnectivityBannerHeight,
  refetchMock,
  renderDataMock,
  renderPreview,
  resetPreview,
  rowContentProps,
  searchMock,
  searchResults,
  windowSize,
};
