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
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, fireEvent } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';

type PlaylistItem = {
  uuid: string;
  name: string;
  climbCount: number;
  color?: string;
  icon?: string;
  boardType?: string;
  layoutId?: number | null;
  layoutName?: string | null;
  userRole?: string;
  creator?: { userId: string; displayName: string } | null;
};

// Mutable return value for useUserPlaylists — each test sets the slice it needs.
const hook = vi.hoisted(() => ({
  playlists: [] as PlaylistItem[],
  isLoading: false,
  isLoadingMore: false,
  hasMore: false,
  totalCount: 0,
  hasError: false,
  hasLoadMoreError: false,
  loadMore: vi.fn(),
  retryLoadMore: vi.fn(),
  refetch: vi.fn(),
}));

// Capture the focus callback so a test can replay focus events and assert the
// skip-first-focus refetch guard (the real useFocusEffect runs it on focus).
const focusEffect = vi.hoisted(() => ({ cb: null as null | (() => void) }));

// The options the screen last asked the hook for (the library source).
const hookOptions = vi.hoisted(() => ({ last: null as null | { source?: string; boardType?: string } }));
vi.mock('@boardsesh/playlists-react', () => ({
  useUserPlaylists: (options: { source?: string; boardType?: string }) => {
    hookOptions.last = options;
    return hook;
  },
}));
const routeParams = vi.hoisted(() => ({ current: {} as { source?: string } }));
vi.mock('../../../../src/components/filter-capsules/CapsuleRow', () => ({
  CapsuleRow: ({ capsules }: { capsules: { key: string; label: string; active: boolean; onPress: () => void }[] }) =>
    createElement(
      'div',
      { 'data-capsules': 'true' },
      capsules.map((capsule) =>
        createElement(
          'button',
          {
            key: capsule.key,
            'data-capsule': capsule.key,
            'data-active': String(capsule.active),
            onClick: capsule.onPress,
          },
          capsule.label,
        ),
      ),
    ),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('expo-router', () => ({
  router: { push: vi.fn() },
  useLocalSearchParams: () => routeParams.current,
  useFocusEffect: (cb: () => void) => {
    focusEffect.cb = cb;
  },
}));

// react-native primitives → DOM. FlatList renders its data (or the empty
// component) plus the footer so the error/retry affordances are assertable.
// ReadableColumn pads by the side safe area; a portrait phone has none.
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

vi.mock('react-native', () => ({
  View: ({ children, style }: { children?: ReactNode; style?: unknown }) =>
    createElement('div', { 'data-native-style': JSON.stringify(style) }, children),
  Pressable: ({
    children,
    onPress,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    accessibilityLabel?: string;
  }) => createElement('button', { onClick: onPress, 'aria-label': accessibilityLabel }, children),
  TextInput: ({
    value,
    onChangeText,
    accessibilityLabel,
    placeholder,
  }: {
    value?: string;
    onChangeText?: (text: string) => void;
    accessibilityLabel?: string;
    placeholder?: string;
  }) =>
    createElement('input', {
      value: value ?? '',
      placeholder,
      'aria-label': accessibilityLabel,
      onChange: (event: { target: { value: string } }) => onChangeText?.(event.target.value),
    }),
  RefreshControl: ({ refreshing, onRefresh }: { refreshing?: boolean; onRefresh?: () => void }) =>
    createElement('button', { 'data-refresh-control': String(!!refreshing), onClick: onRefresh }, 'pull-to-refresh'),
  FlatList: ({
    data,
    renderItem,
    ListEmptyComponent,
    ListFooterComponent,
    refreshControl,
  }: {
    data?: PlaylistItem[];
    renderItem: (info: { item: PlaylistItem; index: number }) => ReactNode;
    ListEmptyComponent?: ReactNode;
    ListFooterComponent?: ReactNode;
    refreshControl?: ReactNode;
  }) =>
    createElement(
      'div',
      { 'data-list': 'true' },
      refreshControl,
      data && data.length > 0
        ? data.map((item, index) => createElement('div', { key: item.uuid }, renderItem({ item, index })))
        : ListEmptyComponent,
      ListFooterComponent,
    ),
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
  iosSystemColors: { systemGray: '#8E8E93', systemGray4: '#C7C7CC' },
}));
vi.mock('../../../../src/providers/theme-provider', () => ({
  useOptionalTheme: () => null,
  useTheme: () => ({
    systemColors: { background: '#fff', fill: '#eee', label: '#000', secondaryLabel: '#666', separator: '#ddd' },
    brandColors: { primary: '#6D28D9' },
  }),
}));
vi.mock('../../../../src/providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: true, isLoading: false }),
}));
vi.mock('../../../../src/lib/graphql/use-auth-token', () => ({ useAuthToken: () => ({ data: 'token' }) }));
vi.mock('../../../../src/hooks/use-bottom-chrome-metrics', () => ({
  useBottomChromeMetrics: () => ({ scrollBottomPadding: 0 }),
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
vi.mock('../../../../src/components/playlist', () => ({
  PlaylistListRow: ({ name, meta }: { name: string; meta?: string }) =>
    createElement('div', { 'data-playlist-row': name, 'data-meta': meta }),
  PlaylistListRowSeparator: () => createElement('div', { 'data-playlist-separator': 'true' }),
}));

import AllPlaylistsScreen from '../all';

beforeEach(() => {
  hook.playlists = [];
  hook.isLoading = false;
  hook.isLoadingMore = false;
  hook.hasMore = false;
  hook.hasError = false;
  hook.hasLoadMoreError = false;
  hook.loadMore.mockClear();
  hook.retryLoadMore.mockClear();
  hook.refetch.mockClear();
  focusEffect.cb = null;
  hookOptions.last = null;
  routeParams.current = {};
});

describe('AllPlaylistsScreen', () => {
  it('lets the search field grow beyond its 40-point minimum', () => {
    const { getByLabelText } = render(<AllPlaylistsScreen />);
    const input = getByLabelText('library.allPlaylists.searchPlaceholder');
    const fieldStyles = JSON.parse(input?.parentElement?.getAttribute('data-native-style') ?? '[]') as {
      minHeight?: number;
      height?: number;
    }[];
    expect(Object.assign({}, ...fieldStyles)).toMatchObject({ minHeight: 40 });
    expect(Object.assign({}, ...fieldStyles).height).toBeUndefined();
  });

  it('shows an error state with a working retry when the initial load fails', () => {
    hook.hasError = true;
    const { getByText, getByLabelText } = render(<AllPlaylistsScreen />);

    expect(getByText('library.errors.loadTitle')).toBeTruthy();
    fireEvent.click(getByLabelText('library.errors.tryAgain'));
    expect(hook.refetch).toHaveBeenCalledTimes(1);
  });

  it('shows the loading spinner (not the error state) while a retry is in flight', () => {
    hook.hasError = true;
    hook.isLoading = true;
    const { queryByText, container } = render(<AllPlaylistsScreen />);

    expect(queryByText('library.errors.loadTitle')).toBeNull();
    expect(container.querySelector('[data-spinner="true"]')).not.toBeNull();
  });

  it('flags an incomplete list and retries background pagination from the footer', () => {
    hook.playlists = [{ uuid: 'a', name: 'Alpha', climbCount: 1, boardType: 'kilter' }];
    hook.hasLoadMoreError = true;
    const { getByText, getByLabelText } = render(<AllPlaylistsScreen />);

    expect(getByText('library.allPlaylists.loadMoreError')).toBeTruthy();
    // The retry button's a11y label carries the error context, not just "Try Again".
    const retryButton = getByLabelText('library.allPlaylists.loadMoreError library.errors.tryAgain');
    fireEvent.click(retryButton);
    expect(hook.retryLoadMore).toHaveBeenCalledTimes(1);
  });

  it('skips the first focus but refetches on a return focus (e.g. after a detail edit)', () => {
    hook.playlists = [{ uuid: 'a', name: 'Alpha', climbCount: 1, boardType: 'kilter' }];
    render(<AllPlaylistsScreen />);

    // The component registered a focus callback; the mount load already ran, so
    // the first focus must NOT refetch.
    expect(focusEffect.cb).toBeTypeOf('function');
    focusEffect.cb?.();
    expect(hook.refetch).not.toHaveBeenCalled();

    // A later focus (returning from a pushed detail screen) refetches so an edit
    // there lands here.
    focusEffect.cb?.();
    expect(hook.refetch).toHaveBeenCalledTimes(1);
  });
});

// HIG Refresh content controls.
describe('AllPlaylistsScreen pull to refresh', () => {
  it('refetches on a pull and spins until the reload finishes', async () => {
    hook.playlists = [{ uuid: 'p-1', name: 'Projects', climbCount: 3, boardType: 'kilter' }];
    // Like the real hook: a refetch flips `isLoading` at once.
    hook.refetch.mockImplementationOnce(() => {
      hook.isLoading = true;
    });
    const { container, rerender } = render(<AllPlaylistsScreen />);
    const spinnerOn = () => container.querySelector('[data-refresh-control]')?.getAttribute('data-refresh-control');

    await act(async () => {
      fireEvent.click(container.querySelector('[data-refresh-control]') as HTMLElement);
    });
    expect(hook.refetch).toHaveBeenCalledTimes(1);
    expect(spinnerOn()).toBe('true');

    hook.isLoading = false;
    rerender(<AllPlaylistsScreen />);
    expect(spinnerOn()).toBe('false');
  });
});

describe('AllPlaylistsScreen library source (#8387)', () => {
  const activeChip = (container: HTMLElement) =>
    container.querySelector('[data-capsule][data-active="true"]')?.getAttribute('data-capsule');

  it('opens on All, across every board', () => {
    const { container } = render(<AllPlaylistsScreen />);
    expect(activeChip(container)).toBe('ALL');
    expect(hookOptions.last).toMatchObject({ source: 'ALL' });
    expect(hookOptions.last?.boardType).toBeUndefined();
  });

  it('honours source=saved from Discover\'s "more saved on other boards" link', () => {
    routeParams.current = { source: 'saved' };
    const { container } = render(<AllPlaylistsScreen />);
    expect(activeChip(container)).toBe('SAVED');
    expect(hookOptions.last).toMatchObject({ source: 'SAVED' });
  });

  it('keeps the chips on the error state, so offline All can switch to Made by you', () => {
    hook.hasError = true;
    const { container, getByText } = render(<AllPlaylistsScreen />);
    expect(getByText('library.errors.loadTitle')).toBeTruthy();
    fireEvent.click(container.querySelector('[data-capsule="OWNED"]') as HTMLButtonElement);
    expect(hookOptions.last).toMatchObject({ source: 'OWNED' });
  });

  it('switches source from the chips', () => {
    const { container } = render(<AllPlaylistsScreen />);
    fireEvent.click(container.querySelector('[data-capsule="OWNED"]') as HTMLButtonElement);
    expect(activeChip(container)).toBe('OWNED');
    expect(hookOptions.last).toMatchObject({ source: 'OWNED' });
  });

  it('names the board on every row and the creator on a saved one', () => {
    hook.playlists = [
      { uuid: 'mine', name: 'Mine', climbCount: 3, boardType: 'kilter', layoutId: 1, userRole: 'owner' },
      {
        uuid: 'theirs',
        name: 'Theirs',
        climbCount: 18,
        boardType: 'tension',
        layoutId: null,
        userRole: 'viewer',
        creator: { userId: 'sam', displayName: 'Sam' },
      },
    ];
    const { container } = render(<AllPlaylistsScreen />);
    expect(container.querySelector('[data-playlist-row="Mine"]')?.getAttribute('data-meta')).toBe('save.rowMeta');
    expect(container.querySelector('[data-playlist-row="Theirs"]')?.getAttribute('data-meta')).toBe('save.rowMetaBy');
  });

  it('shows the Saved empty state when nothing is saved', () => {
    routeParams.current = { source: 'saved' };
    const { getByText } = render(<AllPlaylistsScreen />);
    expect(getByText('save.library.savedEmptyTitle')).not.toBeNull();
  });
});
