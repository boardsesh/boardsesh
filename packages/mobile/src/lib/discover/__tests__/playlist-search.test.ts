// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DiscoverablePlaylist, PlaylistCreator } from '@boardsesh/graphql/operations/playlists';

const mockStorage = new Map<string, string>();
const analytics = vi.hoisted(() => ({ track: vi.fn() }));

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
vi.mock('../../analytics', () => ({ track: analytics.track }));

import { resetAllSettings } from '../../../settings';
import { resolveDiscoverScope, type DiscoverScopeBoard } from '../discover-scope';
import {
  MAX_RECENT_PLAYLIST_SEARCHES,
  buildPlaylistSearchRows,
  clearRecentPlaylistSearches,
  isOnClimbersLayout,
  playlistSearchInput,
  readRecentPlaylistSearches,
  rememberPlaylistSearch,
  searchResultBoardLabel,
  trackPlaylistSearchSubmitted,
  useRecentPlaylistSearches,
  widerScopeWidth,
} from '../playlist-search';

const KILTER_ORIGINAL: DiscoverScopeBoard = { boardType: 'kilter', layoutId: 1 };

function playlist(uuid: string, boardType: string, layoutId: number | null): DiscoverablePlaylist {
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

function creator(userId: string): PlaylistCreator {
  return { userId, displayName: `Climber ${userId}`, avatarUrl: null, playlistCount: 3 };
}

beforeEach(() => {
  mockStorage.clear();
  resetAllSettings();
  analytics.track.mockClear();
});

describe('playlistSearchInput', () => {
  it('filters to the layout at the narrowest width', () => {
    const scope = resolveDiscoverScope(KILTER_ORIGINAL, 'layout');
    expect(playlistSearchInput(' warm ', scope, KILTER_ORIGINAL)).toEqual({
      query: 'warm',
      boardType: 'kilter',
      layoutId: 1,
    });
  });

  it('filters to the board type and still ranks the layout first at the brand width', () => {
    const scope = resolveDiscoverScope(KILTER_ORIGINAL, 'brand');
    expect(playlistSearchInput('warm', scope, KILTER_ORIGINAL)).toEqual({
      query: 'warm',
      boardType: 'kilter',
      preferBoardType: 'kilter',
      preferLayoutId: 1,
    });
  });

  it('searches every board but ranks the climber’s own layout first at the widest', () => {
    const scope = resolveDiscoverScope(KILTER_ORIGINAL, 'all');
    expect(playlistSearchInput('warm', scope, KILTER_ORIGINAL)).toEqual({
      query: 'warm',
      preferBoardType: 'kilter',
      preferLayoutId: 1,
    });
  });

  it('searches every board unranked without a board', () => {
    expect(playlistSearchInput('warm', resolveDiscoverScope(null, 'layout'), null)).toEqual({ query: 'warm' });
  });
});

describe('widerScopeWidth', () => {
  it('steps out one width, and stops at the widest', () => {
    const widths = ['layout', 'brand', 'all'] as const;
    expect(widerScopeWidth('layout', widths)).toBe('brand');
    expect(widerScopeWidth('brand', widths)).toBe('all');
    expect(widerScopeWidth('all', widths)).toBeNull();
  });

  it('goes straight to every board on a spray wall', () => {
    expect(widerScopeWidth('layout', ['layout', 'all'])).toBe('all');
  });
});

describe('searchResultBoardLabel', () => {
  it('names the layout, the brand when there is none, and never a spray wall’s name', () => {
    expect(searchResultBoardLabel(playlist('a', 'kilter', 1))).toBe('Kilter Original');
    expect(searchResultBoardLabel(playlist('b', 'moonboard', 2))).toBe('MoonBoard 2016');
    expect(searchResultBoardLabel(playlist('c', 'tension', null))).toBe('Tension');
    expect(searchResultBoardLabel(playlist('d', 'spray', 501))).toBe('Spray wall');
  });

  it('prefers the layout the climbs are on over a missing layout id', () => {
    expect(searchResultBoardLabel({ boardType: 'kilter', layoutId: null, primaryLayoutId: 1 })).toBe('Kilter Original');
  });
});

describe('buildPlaylistSearchRows', () => {
  it('keeps the server’s ranking and names every row’s board', () => {
    const rows = buildPlaylistSearchRows(
      [playlist('mine', 'kilter', 1), playlist('brand', 'kilter', 8), playlist('other', 'tension', 10)],
      [],
    );
    expect(rows.map((row) => row.key)).toEqual([
      'header:playlists',
      'playlist:mine',
      'playlist:brand',
      'playlist:other',
    ]);
    expect(rows.flatMap((row) => (row.kind === 'playlist' ? [row.boardLabel] : []))).toEqual([
      'Kilter Original',
      'Kilter Homewall',
      'Tension 2 Mirror',
    ]);
    const first = rows[1];
    expect(first.kind === 'playlist' && isOnClimbersLayout(first.playlist, KILTER_ORIGINAL)).toBe(true);
  });

  it('puts Climbers after the first page and continues later pages under More playlists', () => {
    const rows = buildPlaylistSearchRows(
      [playlist('p1', 'kilter', 1), playlist('p2', 'kilter', 1), playlist('p3', 'kilter', 1)],
      [creator('sam')],
      2,
    );
    expect(rows.map((row) => row.key)).toEqual([
      'header:playlists',
      'playlist:p1',
      'playlist:p2',
      'header:climbers',
      'creator:sam',
      'header:morePlaylists',
      'playlist:p3',
    ]);
  });

  it('says there are no playlists when only climbers match', () => {
    expect(buildPlaylistSearchRows([], [creator('sam')]).map((row) => row.kind)).toEqual([
      'header',
      'noPlaylists',
      'header',
      'creator',
    ]);
  });

  it('is empty when nothing matches, so the screen shows its own empty state', () => {
    expect(buildPlaylistSearchRows([], [])).toEqual([]);
  });
});

describe('recent searches', () => {
  it('keeps the newest first and drops the oldest past the cap', () => {
    for (let index = 1; index <= MAX_RECENT_PLAYLIST_SEARCHES + 2; index += 1) rememberPlaylistSearch(`query ${index}`);
    const recents = readRecentPlaylistSearches();
    expect(recents).toHaveLength(MAX_RECENT_PLAYLIST_SEARCHES);
    expect(recents[0]).toBe(`query ${MAX_RECENT_PLAYLIST_SEARCHES + 2}`);
    expect(recents).not.toContain('query 1');
    expect(recents).not.toContain('query 2');
  });

  it('moves a repeat to the top once, in any letter case, and skips text too short to search', () => {
    rememberPlaylistSearch('Warmups');
    rememberPlaylistSearch('crimps');
    rememberPlaylistSearch('  warmups ');
    rememberPlaylistSearch('w');
    expect(readRecentPlaylistSearches()).toEqual(['warmups', 'crimps']);
  });

  it('reads malformed storage as none, and clears', () => {
    mockStorage.set('playlistSearchRecentsV1', JSON.stringify([3, '', 'crimps']));
    expect(readRecentPlaylistSearches()).toEqual(['crimps']);
    clearRecentPlaylistSearches();
    expect(readRecentPlaylistSearches()).toEqual([]);
  });

  it('updates a mounted screen when a search is remembered', () => {
    const { result } = renderHook(() => useRecentPlaylistSearches());
    expect(result.current).toEqual([]);
    act(() => rememberPlaylistSearch('crimps'));
    expect(result.current).toEqual(['crimps']);
  });
});

describe('trackPlaylistSearchSubmitted', () => {
  it('sends the query length, never the query', () => {
    trackPlaylistSearchSubmitted({ query: ' Sam Smith ', width: 'all', resultCount: 4, creatorCount: 1 });
    expect(analytics.track).toHaveBeenCalledWith('Playlist Search Submitted', {
      queryLength: 9,
      scope: 'all',
      resultCount: 4,
      creatorCount: 1,
    });
    expect(JSON.stringify(analytics.track.mock.calls)).not.toContain('Sam');
  });
});
