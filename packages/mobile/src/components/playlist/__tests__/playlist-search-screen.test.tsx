// @vitest-environment jsdom
import { act, fireEvent, render } from '@testing-library/react';
import { createElement, forwardRef, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DiscoverablePlaylist, PlaylistCreator } from '@boardsesh/graphql/operations/playlists';
import type { UsePlaylistSearchOptions } from '@boardsesh/playlists-react';

const mockStorage = new Map<string, string>();
const analytics = vi.hoisted(() => ({ track: vi.fn() }));
const router = vi.hoisted(() => ({ push: vi.fn() }));
const hub = vi.hoisted(() => ({ width: 'layout' as 'layout' | 'brand' | 'all' }));
const discoverScopeHook = vi.hoisted(() => ({ calls: 0 }));
const search = vi.hoisted(() => ({
  calls: [] as UsePlaylistSearchOptions[],
  playlists: [] as DiscoverablePlaylist[],
  creators: [] as PlaylistCreator[],
  totalCount: 0,
  hasMore: false,
  loadMore: vi.fn(),
}));

vi.mock('react-native-mmkv', () => ({
  createMMKV: vi.fn(() => ({
    getString: (key: string) => mockStorage.get(key),
    set: (key: string, value: string) => {
      mockStorage.set(key, value);
    },
    remove: (key: string) => {
      mockStorage.delete(key);
    },
    clearAll: () => mockStorage.clear(),
  })),
}));
vi.mock('../../../lib/analytics', () => ({ track: analytics.track }));
vi.mock('expo-router', () => ({ router, useFocusEffect: () => {} }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key),
  }),
}));
vi.mock('@boardsesh/playlists-react', () => ({
  usePlaylistSearch: (options: UsePlaylistSearchOptions) => {
    search.calls.push(options);
    const active = options.enabled !== false && options.input.query.length > 0;
    return {
      playlists: active ? search.playlists : [],
      creators: active ? search.creators : [],
      totalCount: active ? search.totalCount : 0,
      isSettled: active,
      isLoading: false,
      isLoadingMore: false,
      hasMore: search.hasMore,
      hasError: false,
      hasLoadMoreError: false,
      loadMore: search.loadMore,
      retryLoadMore: vi.fn(),
      refetch: vi.fn(),
      query: { status: 'success', fetchStatus: 'idle', data: {} },
    };
  },
}));
vi.mock('../../../lib/graphql/use-active-board', () => ({
  useActiveBoard: () => ({ data: { boardType: 'kilter', layoutId: 1, name: 'Home wall' } }),
}));
vi.mock('../../../lib/discover/discover-scope', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/discover/discover-scope')>();
  return {
    ...actual,
    // Discover's own width, which search must never start from or write to.
    useDiscoverScope: (board: { boardType: string; layoutId: number }) => {
      discoverScopeHook.calls += 1;
      return {
        scope: actual.resolveDiscoverScope(board, hub.width),
        widths: actual.availableDiscoverWidths(board),
        setWidth: vi.fn(),
      };
    },
  };
});
vi.mock('../../../hooks/use-offline-query-state', () => ({
  useOfflineQueryState: () => ({ isOffline: false, isBlocked: false, reason: null }),
}));
vi.mock('../../../hooks/use-bottom-chrome-metrics', () => ({
  useBottomChromeMetrics: () => ({ scrollBottomPadding: 0 }),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: { background: '#fff', secondaryLabel: '#666' } }),
}));
vi.mock('../../../theme/tokens', () => ({ spacing: { 1: 4, 2: 8, 4: 16, 5: 20, 6: 24, 8: 32 } }));
vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles, hairlineWidth: 1 },
}));
vi.mock('@shopify/flash-list', () => ({
  FlashList: ({
    data,
    renderItem,
    ListEmptyComponent,
    ListFooterComponent,
    onEndReached,
  }: {
    data: readonly { key: string }[];
    renderItem: (info: { item: { key: string }; index: number }) => ReactNode;
    ListEmptyComponent?: ReactNode;
    ListFooterComponent?: ReactNode;
    onEndReached?: () => void;
  }) =>
    createElement(
      'div',
      null,
      data.length > 0
        ? data.map((item, index) => createElement('div', { key: item.key }, renderItem({ item, index })))
        : ListEmptyComponent,
      ListFooterComponent,
      createElement('button', { onClick: onEndReached }, 'end-reached'),
    ),
}));
vi.mock('../../SearchField', () => ({
  SearchField: forwardRef(function SearchField(
    {
      value,
      onChangeText,
      onSubmitEditing,
    }: { value: string; onChangeText: (text: string) => void; onSubmitEditing?: () => void },
    _ref,
  ) {
    return createElement('input', {
      'aria-label': 'search-field',
      value,
      onChange: (event: { target: { value: string } }) => onChangeText(event.target.value),
      onKeyDown: (event: { key: string }) => {
        if (event.key === 'Enter') onSubmitEditing?.();
      },
    });
  }),
}));
vi.mock('../DiscoverScopeCapsule', () => ({
  DiscoverScopeCapsule: ({ width, onChange }: { width: string; onChange: (width: string) => void }) =>
    createElement(
      'div',
      { 'data-scope': width },
      ['layout', 'brand', 'all'].map((option) =>
        createElement('button', { key: option, onClick: () => onChange(option) }, `scope:${option}`),
      ),
    ),
}));
vi.mock('../PlaylistListRow', () => ({
  PlaylistListRow: ({
    uuid,
    name,
    boardLabel,
    meta,
    onPressUuid,
  }: {
    uuid: string;
    name: string;
    boardLabel?: string;
    meta?: string;
    onPressUuid: (uuid: string) => void;
  }) =>
    createElement(
      'button',
      { 'data-row': 'playlist', onClick: () => onPressUuid(uuid) },
      `${name}|${boardLabel}|${meta}`,
    ),
}));
vi.mock('../PlaylistSearchRows', () => ({
  PlaylistSearchCreatorRow: ({
    creator,
    countBrand,
    onPressUserId,
  }: {
    creator: PlaylistCreator;
    countBrand: string | null;
    onPressUserId: (userId: string) => void;
  }) =>
    createElement(
      'button',
      {
        'data-row': 'creator',
        'data-count-brand': countBrand ?? 'every-board',
        onClick: () => onPressUserId(creator.userId),
      },
      creator.displayName,
    ),
  PlaylistSearchRecentRow: ({ query, onPressQuery }: { query: string; onPressQuery: (query: string) => void }) =>
    createElement('button', { 'data-row': 'recent', onClick: () => onPressQuery(query) }, query),
}));
vi.mock('../../ShelfHeader', () => ({
  ShelfHeader: ({ title, action }: { title: string; action?: { label: string; onPress: () => void } }) =>
    createElement(
      'div',
      null,
      createElement('h2', null, title),
      action ? createElement('button', { onClick: action.onPress }, action.label) : null,
    ),
}));
vi.mock('../../EmptyState', () => ({
  EmptyState: ({ title, body, actions }: { title: string; body?: string; actions?: ReactNode }) =>
    createElement('div', { 'data-empty': 'true' }, title, body, actions),
}));
vi.mock('../../Button', () => ({
  Button: ({ title, onPress }: { title: string; onPress: () => void }) =>
    createElement('button', { onClick: onPress }, title),
}));
vi.mock('../../TextAction', () => ({
  TextAction: ({ label, onPress }: { label: string; onPress: () => void }) =>
    createElement('button', { onClick: onPress }, label),
}));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => createElement('span', null, 'loading') }));
vi.mock('../../OfflineState', () => ({ OfflineState: () => null }));
vi.mock('../../ReadableColumn', () => ({
  ReadableColumn: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));

import { resetAllSettings } from '../../../settings';
import { rememberPlaylistSearch } from '../../../lib/discover/playlist-search';
import { PlaylistSearchScreen } from '../PlaylistSearchScreen';

function playlist(uuid: string, boardType: string, layoutId: number): DiscoverablePlaylist {
  return {
    id: uuid,
    uuid,
    boardType,
    layoutId,
    primaryLayoutId: layoutId,
    name: `Warmups ${uuid}`,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    climbCount: 12,
    creatorId: 'sam',
    creatorName: 'Sam',
    isGeneratedRecommendation: false,
  };
}

function lastInput() {
  return search.calls[search.calls.length - 1];
}

function type(text: string) {
  const field = document.querySelector('input[aria-label="search-field"]') as HTMLInputElement;
  fireEvent.change(field, { target: { value: text } });
  act(() => {
    vi.advanceTimersByTime(300);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  mockStorage.clear();
  resetAllSettings();
  analytics.track.mockClear();
  router.push.mockClear();
  hub.width = 'layout';
  discoverScopeHook.calls = 0;
  search.calls = [];
  search.playlists = [];
  search.creators = [];
  search.totalCount = 0;
  search.hasMore = false;
  search.loadMore.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('PlaylistSearchScreen', () => {
  it('shows recent searches before typing, and searches one again on tap', () => {
    rememberPlaylistSearch('crimps');
    const { getByText, queryByText } = render(createElement(PlaylistSearchScreen));
    expect(getByText('library.search.recentTitle')).toBeTruthy();
    expect(search.calls.every((call) => call.enabled === false)).toBe(true);

    fireEvent.click(getByText('crimps'));
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(lastInput()).toMatchObject({ enabled: true, input: { query: 'crimps' } });
    expect(queryByText('library.search.recentTitle')).toBeNull();
  });

  it('shows a hint, not recents, the first time', () => {
    const { getByText } = render(createElement(PlaylistSearchScreen));
    expect(getByText('library.search.hint')).toBeTruthy();
  });

  it('waits for typing to pause before searching', () => {
    render(createElement(PlaylistSearchScreen));
    const field = document.querySelector('input[aria-label="search-field"]') as HTMLInputElement;
    fireEvent.change(field, { target: { value: 'war' } });
    act(() => {
      vi.advanceTimersByTime(100);
    });
    fireEvent.change(field, { target: { value: 'warm' } });
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(search.calls.some((call) => call.enabled && call.input.query.startsWith('war'))).toBe(false);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(lastInput()).toMatchObject({ enabled: true, input: { query: 'warm' } });
  });

  it('starts at every board with the climber’s layout first, whatever width Discover shows', () => {
    hub.width = 'layout';
    const { container, getByText } = render(createElement(PlaylistSearchScreen));
    expect(container.querySelector('[data-scope]')?.getAttribute('data-scope')).toBe('all');
    type('warm');
    expect(lastInput().input).toEqual({ query: 'warm', preferBoardType: 'kilter', preferLayoutId: 1 });
    expect(discoverScopeHook.calls).toBe(0);

    fireEvent.click(getByText('scope:layout'));
    expect(lastInput().input).toEqual({ query: 'warm', boardType: 'kilter', layoutId: 1 });
    fireEvent.click(getByText('scope:brand'));
    expect(lastInput().input).toEqual({
      query: 'warm',
      boardType: 'kilter',
      preferBoardType: 'kilter',
      preferLayoutId: 1,
    });
  });

  it('labels every row with its board in the server’s order, then climbers', () => {
    search.playlists = [playlist('mine', 'kilter', 1), playlist('other', 'tension', 10)];
    search.creators = [{ userId: 'u1', displayName: 'Sam', avatarUrl: null, playlistCount: 3 }];
    search.totalCount = 2;
    const { container } = render(createElement(PlaylistSearchScreen));
    type('warm');
    const rows = Array.from(container.querySelectorAll('[data-row]')).map((row) => row.textContent ?? '');
    expect(rows[0]).toContain('Warmups mine|Kilter Original|');
    expect(rows[1]).toContain('Warmups other|Tension 2 Mirror|');
    expect(rows[2]).toBe('Sam');
    // Across every board the count is every board's.
    expect(container.querySelector('[data-row="creator"]')?.getAttribute('data-count-brand')).toBe('every-board');
    fireEvent.click(container.querySelectorAll('[data-row="creator"]')[0]);
    expect(router.push).toHaveBeenCalledWith({ pathname: '/users/[userId]', params: { userId: 'u1' } });
  });

  it('names the brand on a climber’s count once the search is narrowed', () => {
    search.playlists = [playlist('mine', 'kilter', 1)];
    search.creators = [{ userId: 'u1', displayName: 'Sam', avatarUrl: null, playlistCount: 3 }];
    search.totalCount = 1;
    const { container, getByText } = render(createElement(PlaylistSearchScreen));
    type('warm');
    fireEvent.click(getByText('scope:layout'));
    // The server counts on the board type even at one layout, so the row says "Kilter".
    expect(container.querySelector('[data-row="creator"]')?.getAttribute('data-count-brand')).toBe('Kilter');
  });

  it('offers a wider search when a narrowed one finds nothing', () => {
    const { getByText } = render(createElement(PlaylistSearchScreen));
    fireEvent.click(getByText('scope:layout'));
    type('zzz');
    expect(getByText(/library\.search\.noPlaylistsTitle/)).toBeTruthy();
    fireEvent.click(getByText('library.search.widenBrand:{"brand":"Kilter"}'));
    expect(lastInput().input).toMatchObject({ query: 'zzz', boardType: 'kilter', preferLayoutId: 1 });
  });

  it('reports a submitted search once, without its text, and remembers it', () => {
    search.playlists = [playlist('mine', 'kilter', 1)];
    search.totalCount = 7;
    const { container } = render(createElement(PlaylistSearchScreen));
    type('Sam Smith');
    const field = container.querySelector('input[aria-label="search-field"]') as HTMLInputElement;
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.click(container.querySelectorAll('[data-row="playlist"]')[0]);

    const submissions = analytics.track.mock.calls.filter(([event]) => event === 'Playlist Search Submitted');
    expect(submissions).toEqual([
      ['Playlist Search Submitted', { queryLength: 9, scope: 'all', resultCount: 7, creatorCount: 0 }],
    ]);
    expect(JSON.stringify(analytics.track.mock.calls)).not.toContain('Sam');
    expect(router.push).toHaveBeenCalledWith('/(tabs)/discover/mine');
    expect(mockStorage.get('playlistSearchRecentsV1')).toBe(JSON.stringify(['Sam Smith']));
  });

  it('asks for the next page when the list ends', () => {
    search.playlists = [playlist('mine', 'kilter', 1)];
    search.hasMore = true;
    const { getByText } = render(createElement(PlaylistSearchScreen));
    type('warm');
    fireEvent.click(getByText('end-reached'));
    expect(search.loadMore).toHaveBeenCalledTimes(1);
  });
});
