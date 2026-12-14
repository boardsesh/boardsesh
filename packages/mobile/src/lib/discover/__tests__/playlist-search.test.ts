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
import type { DiscoverScopeBoard } from '../discover-scope';
import {
  MAX_RECENT_PLAYLIST_SEARCHES,
  SEARCH_CLIMBER_CIRCLES,
  availableSearchFilters,
  buildBrowseRows,
  buildRecentRows,
  buildResultRows,
  clearRecentPlaylistSearches,
  forgetPlaylistSearchRecent,
  isOnClimbersLayout,
  matchBoardBrand,
  pickTopResult,
  playlistSearchInput,
  readRecentPlaylistSearches,
  recentKey,
  rememberPlaylistSearch,
  rememberPlaylistSearchRecent,
  searchMixDetail,
  searchMixKind,
  searchResultBoardLabel,
  trackPlaylistSearchRefined,
  trackPlaylistSearchSubmitted,
  useRecentPlaylistSearches,
  type PlaylistSearchResults,
  type PlaylistSearchRow,
} from '../playlist-search';
import { buildBrowseTiles } from '../playlist-browse';

const KILTER_ORIGINAL: DiscoverScopeBoard = { boardType: 'kilter', layoutId: 1 };
const KILTER_BOARD = { boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20' };

function playlist(
  uuid: string,
  boardType: string,
  layoutId: number | null,
  overrides: Partial<DiscoverablePlaylist> = {},
): DiscoverablePlaylist {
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
    ...overrides,
  };
}

function mix(
  uuid: string,
  boardType: string,
  layoutId: number,
  name: string,
  generatedKind: string | null = 'fresh',
): DiscoverablePlaylist {
  return playlist(uuid, boardType, layoutId, {
    name,
    isGeneratedRecommendation: true,
    creatorName: 'Boardsesh',
    generatedKind,
  });
}

function creator(userId: string, displayName = `Climber ${userId}`): PlaylistCreator {
  return { userId, displayName, avatarUrl: null, playlistCount: 3 };
}

function results(overrides: Partial<PlaylistSearchResults> = {}): PlaylistSearchResults {
  return { playlists: [], creators: [], mixes: [], mixCount: 0, boardMatch: null, ...overrides };
}

function kinds(rows: readonly PlaylistSearchRow[]): string[] {
  return rows.map((row) => (row.kind === 'header' ? `header:${row.header.type}` : row.kind));
}

beforeEach(() => {
  mockStorage.clear();
  resetAllSettings();
  analytics.track.mockClear();
});

describe('playlistSearchInput', () => {
  it('searches every board, ranks the climber layout first, and asks for one kind of list', () => {
    expect(playlistSearchInput(' crimp ', KILTER_ORIGINAL, 'playlists')).toEqual({
      query: 'crimp',
      preferBoardType: 'kilter',
      preferLayoutId: 1,
      generatedRecommendation: false,
    });
    expect(playlistSearchInput('crimp', null, 'mixes')).toEqual({ query: 'crimp', generatedRecommendation: true });
  });
});

describe('board labels', () => {
  it('names the layout, the brand without one, and never a spray wall', () => {
    expect(searchResultBoardLabel(playlist('a', 'kilter', 1))).toBe('Kilter Original');
    expect(searchResultBoardLabel(playlist('b', 'moonboard', null))).toBe('MoonBoard');
    expect(searchResultBoardLabel(playlist('c', 'spray', 900))).toBe('Spray wall');
  });

  it('knows a playlist on the climber layout', () => {
    expect(isOnClimbersLayout(playlist('a', 'kilter', 1), KILTER_ORIGINAL)).toBe(true);
    expect(isOnClimbersLayout(playlist('b', 'kilter', 8), KILTER_ORIGINAL)).toBe(false);
    expect(isOnClimbersLayout(playlist('c', 'kilter', 1), null)).toBe(false);
  });
});

describe('matchBoardBrand', () => {
  it('finds a brand from the start of its name, spaces ignored, from three letters', () => {
    const match = matchBoardBrand('moon', ['kilter', 'tension', 'moonboard'], null);
    expect(match?.boardType).toBe('moonboard');
    expect(match?.label).toBe('MoonBoard');
    expect(match?.layoutCount).toBeGreaterThan(1);
    expect(match?.preview).not.toBeNull();
    expect(matchBoardBrand('mo', ['moonboard'], null)).toBeNull();
    expect(matchBoardBrand('crimp', ['kilter', 'tension', 'moonboard'], null)).toBeNull();
    expect(matchBoardBrand('moon board', ['moonboard'], null)?.boardType).toBe('moonboard');
  });

  it('only matches boards this build offers, and draws the climber layout on their own brand', () => {
    expect(matchBoardBrand('moon', ['kilter'], null)).toBeNull();
    expect(matchBoardBrand('kilt', ['kilter'], KILTER_BOARD)?.preview).toBe(KILTER_BOARD);
  });
});

describe('Boardsesh mixes', () => {
  it('reads the kind from the server, never the name, and keeps the rest of the name as detail', () => {
    const crowd = mix('m1', 'kilter', 1, 'Crowd Favorites · Kilter Board Original 12 x 12 @ 40°', 'crowd-favorites');
    expect(searchMixKind(crowd)).toBe('crowd-favorites');
    expect(searchMixDetail(crowd)).toBe('Kilter Board Original 12 x 12 @ 40°');
    expect(searchMixKind({ name: 'Anything', generatedKind: 'hidden-gems' })).toBe('hidden-gems');
    // A mix-shaped name without a kind from the server (a key it could not read) is a plain list.
    expect(searchMixKind({ name: 'Crowd Favorites · x', generatedKind: null })).toBeNull();
    expect(searchMixKind({ name: 'Fresh', generatedKind: 'not-a-kind' })).toBeNull();
    expect(searchMixDetail({ name: 'Freshly set' })).toBeNull();
  });
});

describe('pickTopResult', () => {
  it('puts a board the query names first', () => {
    const boardMatch = matchBoardBrand('moon', ['moonboard'], null);
    expect(pickTopResult('moon', results({ boardMatch, playlists: [playlist('a', 'moonboard', 2)] })).type).toBe(
      'board',
    );
  });

  it('puts a climber called exactly the query above playlists, unless a playlist is called that too', () => {
    const crimpLord = creator('u1', 'CrimpLord');
    expect(
      pickTopResult('crimplord', results({ playlists: [playlist('a', 'kilter', 1)], creators: [crimpLord] })),
    ).toEqual({ type: 'climber', creator: crimpLord });
    const named = playlist('b', 'kilter', 1, { name: 'CrimpLord' });
    expect(pickTopResult('crimplord', results({ playlists: [named], creators: [crimpLord] })).type).toBe('playlist');
  });

  it('falls back to the best playlist, then a climber, then a Boardsesh list, then nothing', () => {
    expect(
      pickTopResult('crimp', results({ playlists: [playlist('a', 'kilter', 1)], creators: [creator('u1')] })).type,
    ).toBe('playlist');
    expect(pickTopResult('crimp', results({ creators: [creator('u1')] })).type).toBe('climber');
    expect(pickTopResult('crimp', results({ mixes: [mix('m', 'kilter', 1, 'Fresh · x')], mixCount: 1 })).type).toBe(
      'mix',
    );
    expect(pickTopResult('crimp', results()).type).toBe('none');
  });
});

describe('buildResultRows', () => {
  const onLayout = playlist('a', 'kilter', 1, { name: 'Crimpy Warmups' });
  const onLayoutToo = playlist('b', 'kilter', 1);
  const tension = playlist('c', 'tension', 10);
  const mixes = [
    mix('m1', 'moonboard', 2, 'Fresh · MoonBoard 2016 @ 40°'),
    mix('m2', 'kilter', 1, 'Hidden Gems · x', 'hidden-gems'),
  ];

  it('leads All with the top result and never repeats it below', () => {
    const rows = buildResultRows(
      'all',
      'crimp',
      results({ playlists: [onLayout, onLayoutToo, tension], creators: [creator('u1')], mixes, mixCount: 20 }),
      KILTER_ORIGINAL,
    );
    expect(kinds(rows)).toEqual([
      'header:top',
      'topPlaylist',
      'header:onLayout',
      'playlist',
      'header:climbers',
      'climberStrip',
      'header:otherBoards',
      'playlist',
      'mixesFold',
    ]);
    expect(rows.filter((row) => row.kind === 'playlist' && row.playlist.uuid === 'a')).toHaveLength(0);
    const fold = rows.find((row) => row.kind === 'mixesFold');
    expect(fold?.kind === 'mixesFold' && fold.count).toBe(20);
    const other = rows.find((row) => row.kind === 'playlist' && row.playlist.uuid === 'c');
    expect(other?.kind === 'playlist' && other.boardLabel).toBe('Tension 2 Mirror');
  });

  it('shows at most six climbers in the strip, without the climber already on top', () => {
    const climbers = Array.from({ length: 9 }, (_, index) => creator(`u${index}`));
    const rows = buildResultRows('all', 'climber u0', results({ creators: climbers }), KILTER_ORIGINAL);
    expect(kinds(rows)).toEqual(['header:top', 'topClimber', 'header:climbers', 'climberStrip']);
    const strip = rows.find((row) => row.kind === 'climberStrip');
    const stripIds = strip?.kind === 'climberStrip' ? strip.creators.map((entry) => entry.userId) : [];
    expect(stripIds).toHaveLength(SEARCH_CLIMBER_CIRCLES);
    expect(stripIds).not.toContain('u0');
  });

  it('calls everything Playlists when the climber has no board', () => {
    expect(kinds(buildResultRows('all', 'x', results({ playlists: [onLayout, tension] }), null))).toEqual([
      'header:top',
      'topPlaylist',
      'header:playlists',
      'playlist',
    ]);
  });

  it('folds nothing when the only Boardsesh list is the top result', () => {
    expect(kinds(buildResultRows('all', 'x', results({ mixes: [mixes[0]], mixCount: 1 }), KILTER_ORIGINAL))).toEqual([
      'header:top',
      'topPlaylist',
    ]);
  });

  it('counts every Boardsesh list in the fold but draws no cover for the one on top', () => {
    const rows = buildResultRows('all', 'x', results({ mixes, mixCount: 7 }), KILTER_ORIGINAL);
    expect(kinds(rows)).toEqual(['header:top', 'topPlaylist', 'mixesFold']);
    const fold = rows.find((row) => row.kind === 'mixesFold');
    expect(fold?.kind === 'mixesFold' && fold.count).toBe(7);
    expect(fold?.kind === 'mixesFold' && fold.covers.map((cover) => cover.key)).toEqual(['m2']);
  });

  it('lists one kind under each chip, Boardsesh mixes grouped by board', () => {
    const all = results({ playlists: [onLayout, tension], creators: [creator('u1')], mixes, mixCount: 2 });
    expect(kinds(buildResultRows('playlists', 'x', all, KILTER_ORIGINAL))).toEqual(['playlist', 'playlist']);
    expect(kinds(buildResultRows('climbers', 'x', all, KILTER_ORIGINAL))).toEqual(['climber']);
    const mixRows = buildResultRows('mixes', 'x', all, KILTER_ORIGINAL);
    expect(
      mixRows.map((row) => (row.kind === 'header' && row.header.type === 'board' ? row.header.label : row.kind)),
    ).toEqual(['MoonBoard 2016', 'mix', 'Kilter Original', 'mix']);
  });

  it('is empty when nothing matches, so the screen shows its own empty state', () => {
    expect(buildResultRows('all', 'x', results(), KILTER_ORIGINAL)).toEqual([]);
  });
});

describe('availableSearchFilters', () => {
  it('offers All plus each kind that has results, and nothing without results', () => {
    expect(availableSearchFilters(results())).toEqual([]);
    expect(availableSearchFilters(results({ boardMatch: matchBoardBrand('moon', ['moonboard'], null) }))).toEqual([]);
    expect(
      availableSearchFilters(results({ playlists: [playlist('a', 'kilter', 1)], creators: [creator('u1')] })),
    ).toEqual(['all', 'playlists', 'climbers']);
    expect(availableSearchFilters(results({ mixes: [mix('m', 'kilter', 1, 'Fresh · x')], mixCount: 1 }))).toEqual([
      'all',
      'mixes',
    ]);
  });
});

describe('buildBrowseRows', () => {
  it('lays the tiles out two to a row under Browse', () => {
    const tiles = buildBrowseTiles({
      activeBoard: KILTER_BOARD,
      myBoards: [],
      labels: { 'crowd-favorites': 'CF', 'hidden-gems': 'HG', fresh: 'F', shortSessions: 'S' },
    });
    const rows = buildBrowseRows(tiles);
    expect(rows[0]).toEqual({ kind: 'header', key: 'header:browse', header: { type: 'browse' } });
    expect(rows.slice(1).every((row) => row.kind === 'tiles' && row.tiles.length <= 2)).toBe(true);
    expect(rows.slice(1).flatMap((row) => (row.kind === 'tiles' ? row.tiles : []))).toEqual(tiles);
  });
});

describe('recents', () => {
  it('keeps the newest first and drops the oldest past the cap', () => {
    for (let index = 1; index <= MAX_RECENT_PLAYLIST_SEARCHES + 2; index += 1) {
      rememberPlaylistSearch(`query ${index}`);
    }
    const recents = readRecentPlaylistSearches();
    expect(recents).toHaveLength(MAX_RECENT_PLAYLIST_SEARCHES);
    expect(recents[0]).toEqual({ kind: 'query', query: `query ${MAX_RECENT_PLAYLIST_SEARCHES + 2}` });
  });

  it('moves a repeat to the top once, in any letter case, and skips text too short to search', () => {
    rememberPlaylistSearch('Warmups');
    rememberPlaylistSearch('crimps');
    rememberPlaylistSearch('  warmups ');
    rememberPlaylistSearch('w');
    expect(readRecentPlaylistSearches()).toEqual([
      { kind: 'query', query: 'warmups' },
      { kind: 'query', query: 'crimps' },
    ]);
  });

  it('keeps playlists and climbers opened from search, one entry each', () => {
    const opened = {
      kind: 'playlist' as const,
      uuid: 'p1',
      name: 'Crimpy',
      creatorName: 'Sam',
      color: null,
      icon: null,
    };
    rememberPlaylistSearchRecent(opened);
    rememberPlaylistSearchRecent({ kind: 'climber', userId: 'u1', displayName: 'FlashQueen', avatarUrl: null });
    rememberPlaylistSearchRecent(opened);
    expect(readRecentPlaylistSearches().map(recentKey)).toEqual(['playlist:p1', 'climber:u1']);
    forgetPlaylistSearchRecent('playlist:p1');
    expect(readRecentPlaylistSearches().map(recentKey)).toEqual(['climber:u1']);
    forgetPlaylistSearchRecent('climber:u1');
    expect(readRecentPlaylistSearches()).toEqual([]);
  });

  it('reads early bare strings as queries and malformed entries as none, and clears', () => {
    mockStorage.set(
      'playlistSearchRecentsV1',
      JSON.stringify([
        3,
        '',
        'crimps',
        { kind: 'playlist', uuid: '' },
        { kind: 'climber', userId: 'u', displayName: 'Jo' },
      ]),
    );
    expect(readRecentPlaylistSearches().map(recentKey)).toEqual(['query:crimps', 'climber:u']);
    clearRecentPlaylistSearches();
    expect(readRecentPlaylistSearches()).toEqual([]);
  });

  it('updates a mounted screen when a search is remembered, with a recent header', () => {
    const { result } = renderHook(() => useRecentPlaylistSearches());
    expect(buildRecentRows(result.current)).toEqual([]);
    act(() => rememberPlaylistSearch('crimps'));
    expect(kinds(buildRecentRows(result.current))).toEqual(['header:recent', 'recent']);
  });
});

describe('analytics', () => {
  it('sends the query length, never the query', () => {
    trackPlaylistSearchSubmitted({
      query: ' Sam Smith ',
      resultCount: 4,
      creatorCount: 1,
      mixCount: 2,
      topResult: 'climber',
    });
    expect(analytics.track).toHaveBeenCalledWith('Playlist Search Submitted', {
      queryLength: 9,
      scope: 'all',
      resultCount: 4,
      creatorCount: 1,
      mixCount: 2,
      topResult: 'climber',
    });
    expect(JSON.stringify(analytics.track.mock.calls)).not.toContain('Sam');
  });

  it('reports a tile or chip as a fixed word', () => {
    trackPlaylistSearchRefined('tile', 'v3-v5');
    expect(analytics.track).toHaveBeenCalledWith('Playlist Search Refined', { via: 'tile', value: 'v3-v5' });
  });
});
