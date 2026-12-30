// @vitest-environment jsdom
import { act, fireEvent, render } from '@testing-library/react';
import { createElement, forwardRef, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DiscoverablePlaylist, PlaylistCreator } from '@boardsesh/graphql/operations/playlists';
import type { UsePlaylistSearchOptions } from '@boardsesh/playlists-react';
import type { BrowseTile } from '../../../lib/discover/playlist-browse';
import type { BoardBrandMatch, MixCover } from '../../../lib/discover/playlist-search';
import type { StoredPlaylistSearchRecent } from '../../../settings/types';
import type { Capsule } from '../../filter-capsules/CapsuleRow.types';

const mockStorage = new Map<string, string>();
const { analytics, router } = vi.hoisted(() => ({ analytics: { track: vi.fn() }, router: { push: vi.fn() } }));
const search = vi.hoisted(() => ({
  calls: [] as UsePlaylistSearchOptions[],
  playlists: [] as DiscoverablePlaylist[],
  creators: [] as PlaylistCreator[],
  totalCount: 0,
  mixes: [] as DiscoverablePlaylist[],
  mixCount: 0,
  hasMore: false,
  loadMore: vi.fn(),
  loadMoreMixes: vi.fn(),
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
vi.mock('../../../hooks/use-end-reached-while-focused');
vi.mock('expo-router', () => ({ router }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key),
  }),
}));
vi.mock('@boardsesh/playlists-react', () => {
  return {
    usePlaylistSearch: (options: UsePlaylistSearchOptions) => {
      search.calls.push(options);
      const active = options.enabled !== false && options.input.query.length > 0;
      const mixes = options.input.generatedRecommendation === true;
      const resolvePlaylists = () => {
        if (active) {
          if (mixes) {
            return search.mixes;
          }
          return search.playlists;
        }
        return [];
      };
      const resolveTotalCount = () => {
        if (active) {
          if (mixes) {
            return search.mixCount;
          }
          return search.totalCount;
        }
        return 0 as const;
      };
      return {
        playlists: resolvePlaylists(),
        creators: active ? search.creators : [],
        totalCount: resolveTotalCount(),
        isSettled: active,
        isLoading: false,
        isLoadingMore: false,
        hasMore: search.hasMore,
        hasError: false,
        hasLoadMoreError: false,
        loadMore: mixes ? search.loadMoreMixes : search.loadMore,
        retryLoadMore: vi.fn(),
        refetch: vi.fn(),
        query: {
          status: 'success',
          fetchStatus: 'idle',
          data: {},
        },
      };
    },
  };
});
vi.mock('../../../lib/graphql/use-active-board', () => ({
  useActiveBoard: () => ({ data: { boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20', name: 'Home wall' } }),
}));
vi.mock('../../../lib/graphql/hooks', () => ({ useMyBoards: () => ({ data: undefined }) }));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: false }) }));
vi.mock('../../../hooks/use-board-catalog', () => ({
  useAvailableCatalogBoards: () => ['kilter', 'tension', 'moonboard'],
}));
vi.mock('../../../hooks/use-board-visibility', () => ({ useIsBoardConfigVisible: () => () => true }));
vi.mock('../../../hooks/use-playlist-grade-band', () => ({ usePlaylistGradeBand: () => () => 'V3–V5' }));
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
      onFocus,
      onBlur,
    }: {
      value: string;
      onChangeText: (text: string) => void;
      onSubmitEditing?: () => void;
      onFocus?: () => void;
      onBlur?: () => void;
    },
    _ref,
  ) {
    return createElement('input', {
      'aria-label': 'search-field',
      value,
      onFocus,
      onBlur,
      onChange: (event: { target: { value: string } }) => onChangeText(event.target.value),
      onKeyDown: (event: { key: string }) => {
        if (event.key === 'Enter') {
          onSubmitEditing?.();
        }
      },
    });
  }),
}));
vi.mock('../../filter-capsules/CapsuleRow', () => ({
  CapsuleRow: ({ capsules }: { capsules: readonly Capsule[] }) =>
    createElement(
      'div',
      { 'data-chips': capsules.map((capsule) => capsule.key).join(',') },
      capsules.map((capsule) =>
        createElement(
          'button',
          { key: capsule.key, onClick: () => (capsule.kind === 'toggle' ? capsule.onPress() : undefined) },
          `chip:${capsule.key}${capsule.kind === 'toggle' && capsule.active ? ':on' : ''}`,
        ),
      ),
    ),
}));
vi.mock('../PlaylistSearchRows', () => {
  const button = (row: string, label: string, onClick: () => void) =>
    createElement('button', { 'data-row': row, onClick }, label);
  return {
    BrowseTileRow: ({
      tiles,
      onPressTile,
    }: {
      tiles: readonly BrowseTile[];
      onPressTile: (tile: BrowseTile) => void;
    }) =>
      createElement(
        'div',
        null,
        tiles.map((tile) =>
          createElement('button', { key: tile.key, 'data-row': 'tile', onClick: () => onPressTile(tile) }, tile.title),
        ),
      ),
    RecentRow: ({
      recent,
      recentKey,
      onPressRecent,
      onRemoveRecent,
    }: {
      recent: StoredPlaylistSearchRecent;
      recentKey: string;
      onPressRecent: (recent: StoredPlaylistSearchRecent) => void;
      onRemoveRecent: (key: string) => void;
    }) =>
      createElement(
        'div',
        null,
        button('recent', recentKey, () => onPressRecent(recent)),
        createElement('button', { onClick: () => onRemoveRecent(recentKey) }, `remove:${recentKey}`),
      ),
    TopBoardResult: ({
      match,
      onOpenBoard,
    }: {
      match: BoardBrandMatch;
      onOpenBoard: (match: BoardBrandMatch) => void;
    }) => button('top-board', match.label, () => onOpenBoard(match)),
    TopPlaylistResult: ({
      playlist,
      onOpenPlaylist,
    }: {
      playlist: DiscoverablePlaylist;
      onOpenPlaylist: (playlist: DiscoverablePlaylist) => void;
    }) => button('top-playlist', playlist.name, () => onOpenPlaylist(playlist)),
    TopClimberResult: ({
      creator,
      onOpenCreator,
    }: {
      creator: PlaylistCreator;
      onOpenCreator: (creator: PlaylistCreator) => void;
    }) => button('top-climber', creator.displayName, () => onOpenCreator(creator)),
    PlaylistResultRow: ({
      playlist,
      boardLabel,
      gradeLabel,
      onOpenPlaylist,
    }: {
      playlist: DiscoverablePlaylist;
      boardLabel: string | null;
      gradeLabel: string | null;
      onOpenPlaylist: (playlist: DiscoverablePlaylist) => void;
    }) => button('playlist', `${playlist.name}|${boardLabel ?? 'yours'}|${gradeLabel}`, () => onOpenPlaylist(playlist)),
    ClimberStrip: ({
      creators,
      onOpenCreator,
    }: {
      creators: readonly PlaylistCreator[];
      onOpenCreator: (creator: PlaylistCreator) => void;
    }) =>
      createElement(
        'div',
        null,
        creators.map((creator) =>
          createElement(
            'button',
            { key: creator.userId, 'data-row': 'circle', onClick: () => onOpenCreator(creator) },
            creator.displayName,
          ),
        ),
      ),
    ClimberResultRow: ({ creator }: { creator: PlaylistCreator }) =>
      button('climber', creator.displayName, () => undefined),
    MixesFoldRow: ({ count, onPress }: { count: number; covers: readonly MixCover[]; onPress: () => void }) =>
      button('fold', `mixes:${count}`, onPress),
    MixResultRow: ({ playlist, detail }: { playlist: DiscoverablePlaylist; detail: string | null }) =>
      button('mix', `${playlist.name}|${detail}`, () => undefined),
  };
});
vi.mock('../../ShelfHeader', () => ({
  ShelfHeader: ({ title, trailing }: { title: string; trailing?: ReactNode }) =>
    createElement('div', null, createElement('h2', null, title), trailing),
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
import { readRecentPlaylistSearches, recentKey, rememberPlaylistSearch } from '../../../lib/discover/playlist-search';
import { PlaylistSearchScreen } from '../PlaylistSearchScreen';

function playlist(uuid: string, boardType: string, layoutId: number, name = `Warmups ${uuid}`): DiscoverablePlaylist {
  return {
    id: uuid,
    uuid,
    boardType,
    layoutId,
    primaryLayoutId: layoutId,
    name,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    climbCount: 12,
    creatorId: 'sam',
    creatorName: 'Sam',
    isGeneratedRecommendation: false,
  };
}

function field() {
  return document.querySelector('input[aria-label="search-field"]') as HTMLInputElement;
}

function type(text: string) {
  fireEvent.change(field(), { target: { value: text } });
  act(() => {
    vi.advanceTimersByTime(300);
  });
}

function rowTexts(container: HTMLElement, row: string): string[] {
  return Array.from(container.querySelectorAll(`[data-row="${row}"]`)).map((node) => node.textContent ?? '');
}

function lastInputs() {
  return search.calls.slice(-2).map((call) => call.input);
}

beforeEach(() => {
  vi.useFakeTimers();
  mockStorage.clear();
  resetAllSettings();
  analytics.track.mockClear();
  router.push.mockClear();
  search.calls = [];
  search.playlists = [];
  search.creators = [];
  search.totalCount = 0;
  search.mixes = [];
  search.mixCount = 0;
  search.hasMore = false;
  search.loadMore.mockClear();
  search.loadMoreMixes.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('PlaylistSearchScreen', () => {
  it('browses before typing, and a tile opens the community list with its filter', () => {
    const { container, getByText } = render(createElement(PlaylistSearchScreen));
    expect(getByText('library.search.browseTitle')).toBeTruthy();
    expect(container.querySelector('[data-chips]')).toBeNull();
    expect(rowTexts(container, 'tile')).toEqual([
      'Kilter Original',
      'V0–V2',
      'V3–V5',
      'V6–V8',
      'V9+',
      'library.smart.crowdFavorites.title',
      'library.smart.hiddenGems.title',
      'library.smart.freshMix.title',
      'library.search.shortSessions',
    ]);
    expect(search.calls.every((call) => call.enabled === false)).toBe(true);

    fireEvent.click(getByText('V3–V5'));
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/(tabs)/discover/community',
      params: { title: 'V3–V5', boardType: 'kilter', layoutId: '1', minGrade: '16', maxGrade: '21' },
    });
    expect(analytics.track).toHaveBeenCalledWith('Playlist Search Refined', { via: 'tile', value: 'v3-v5' });
  });

  it('shows recents with the field focused, and a query searches again on tap', () => {
    rememberPlaylistSearch('crimps');
    const { getByText, queryByText } = render(createElement(PlaylistSearchScreen));
    expect(queryByText('library.search.recentTitle')).toBeNull();
    fireEvent.focus(field());
    expect(getByText('library.search.recentTitle')).toBeTruthy();

    fireEvent.click(getByText('query:crimps'));
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(lastInputs()).toEqual([
      { query: 'crimps', preferBoardType: 'kilter', preferLayoutId: 1, generatedRecommendation: false },
      { query: 'crimps', preferBoardType: 'kilter', preferLayoutId: 1, generatedRecommendation: true },
    ]);
  });

  it('waits for typing to pause, then asks both searches for the same query', () => {
    render(createElement(PlaylistSearchScreen));
    fireEvent.change(field(), { target: { value: 'war' } });
    act(() => {
      vi.advanceTimersByTime(100);
    });
    fireEvent.change(field(), { target: { value: 'warm' } });
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(search.calls.some((call) => call.enabled && call.input.query.startsWith('war'))).toBe(false);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    // Climbers' lists and Boardsesh mixes are keyed by the same query, so neither can show another's answer.
    expect(
      search.calls.slice(-2).map((call) => [call.enabled, call.input.query, call.input.generatedRecommendation]),
    ).toEqual([
      [true, 'warm', false],
      [true, 'warm', true],
    ]);
  });

  it('forgets one recent with its ✕ and all of them with Clear', () => {
    rememberPlaylistSearch('crimps');
    rememberPlaylistSearch('slopers');
    const { getByText } = render(createElement(PlaylistSearchScreen));
    fireEvent.focus(field());
    fireEvent.click(getByText('remove:query:slopers'));
    expect(readRecentPlaylistSearches().map(recentKey)).toEqual(['query:crimps']);
    fireEvent.click(getByText('library.search.clearRecents'));
    expect(readRecentPlaylistSearches()).toEqual([]);
  });

  it('leads with the top result, splits the climber layout from other boards and folds the mixes', () => {
    search.playlists = [
      playlist('crimpy', 'kilter', 1, 'Crimpy Warmups'),
      playlist('mine', 'kilter', 1),
      playlist('tb2', 'tension', 10),
    ];
    search.creators = [{ userId: 'u1', displayName: 'CrimpLord', avatarUrl: null, playlistCount: 1 }];
    search.totalCount = 3;
    search.mixes = [
      { ...playlist('m1', 'kilter', 1, 'Fresh · Kilter'), isGeneratedRecommendation: true, generatedKind: 'fresh' },
    ];
    search.mixCount = 20;
    const { container, getByText } = render(createElement(PlaylistSearchScreen));
    type('crimp');

    expect(container.querySelector('[data-chips]')?.getAttribute('data-chips')).toBe('all,playlists,climbers,mixes');
    expect(rowTexts(container, 'top-playlist')).toEqual(['Crimpy Warmups']);
    expect(rowTexts(container, 'playlist')).toEqual(['Warmups mine|yours|V3–V5', 'Warmups tb2|Tension 2 Mirror|V3–V5']);
    expect(getByText(/library\.search\.onLayoutTitle/).textContent).toContain('Kilter Original');
    expect(rowTexts(container, 'circle')).toEqual(['CrimpLord']);
    expect(rowTexts(container, 'fold')).toEqual(['mixes:20']);

    // The folded row opens the mixes, under their boards.
    fireEvent.click(getByText('mixes:20'));
    expect(getByText('chip:mixes:on')).toBeTruthy();
    expect(rowTexts(container, 'mix')).toEqual(['Fresh · Kilter|Kilter']);
    fireEvent.click(getByText('end-reached'));
    expect(search.loadMoreMixes).toHaveBeenCalledTimes(1);
    expect(search.loadMore).not.toHaveBeenCalled();
  });

  it('makes a board the query names the top result, and opens that brand', () => {
    const { container, getByText } = render(createElement(PlaylistSearchScreen));
    type('moon');
    expect(rowTexts(container, 'top-board')).toEqual(['MoonBoard']);
    // A board match alone has nothing to narrow.
    expect(container.querySelector('[data-chips]')).toBeNull();
    fireEvent.click(getByText('MoonBoard'));
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/(tabs)/discover/community',
      params: { title: 'MoonBoard', boardType: 'moonboard' },
    });
  });

  it('narrows to one kind with a chip, and goes back to All for a new query', () => {
    search.playlists = [playlist('a', 'kilter', 1)];
    search.creators = [{ userId: 'u1', displayName: 'Sam', avatarUrl: null, playlistCount: 3 }];
    const { container, getByText } = render(createElement(PlaylistSearchScreen));
    type('sam');
    fireEvent.click(getByText('chip:climbers'));
    expect(rowTexts(container, 'climber')).toEqual(['Sam']);
    expect(rowTexts(container, 'top-climber')).toEqual([]);
    expect(analytics.track).toHaveBeenCalledWith('Playlist Search Refined', { via: 'chip', value: 'climbers' });
    type('samuel');
    expect(getByText('chip:all:on')).toBeTruthy();
  });

  it('shows the empty state when nothing matches', () => {
    const { getByText } = render(createElement(PlaylistSearchScreen));
    type('zzz');
    expect(getByText(/library\.search\.noPlaylistsTitle/)).toBeTruthy();
  });

  it('reports a search once, without its text, and remembers what was opened', () => {
    search.playlists = [playlist('mine', 'kilter', 1)];
    search.totalCount = 7;
    search.mixCount = 0;
    const { container } = render(createElement(PlaylistSearchScreen));
    type('Sam Smith');
    fireEvent.keyDown(field(), { key: 'Enter' });
    fireEvent.click(container.querySelectorAll('[data-row="top-playlist"]')[0]);

    const submissions = analytics.track.mock.calls.filter(([event]) => event === 'Playlist Search Submitted');
    expect(submissions).toEqual([
      [
        'Playlist Search Submitted',
        { queryLength: 9, scope: 'all', resultCount: 7, creatorCount: 0, mixCount: 0, topResult: 'playlist' },
      ],
    ]);
    expect(JSON.stringify(analytics.track.mock.calls)).not.toContain('Sam');
    expect(router.push).toHaveBeenCalledWith('/(tabs)/discover/mine');
    expect(readRecentPlaylistSearches().map(recentKey)).toEqual(['playlist:mine', 'query:sam smith']);
  });

  it('opens a climber from the strip and remembers them', () => {
    search.playlists = [playlist('a', 'kilter', 1)];
    search.creators = [{ userId: 'u1', displayName: 'FlashQueen', avatarUrl: null, playlistCount: 4 }];
    const { getByText } = render(createElement(PlaylistSearchScreen));
    type('flash');
    fireEvent.click(getByText('FlashQueen'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/users/[userId]', params: { userId: 'u1' } });
    expect(readRecentPlaylistSearches()[0]).toEqual({
      kind: 'climber',
      userId: 'u1',
      displayName: 'FlashQueen',
      avatarUrl: null,
    });
  });

  it('asks for the next page of playlists when the list ends', () => {
    search.playlists = [playlist('mine', 'kilter', 1)];
    search.hasMore = true;
    const { getByText } = render(createElement(PlaylistSearchScreen));
    type('warm');
    fireEvent.click(getByText('end-reached'));
    expect(search.loadMore).toHaveBeenCalledTimes(1);
  });
});
