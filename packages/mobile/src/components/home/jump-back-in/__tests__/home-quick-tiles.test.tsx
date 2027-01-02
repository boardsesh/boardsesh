// @vitest-environment jsdom
import { createElement, useSyncExternalStore, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GestureResponderEvent } from 'react-native';

const PLAYLIST = { uuid: 'list-1', name: 'Purple people eaters', color: '#7855FF', cover: {} };

const phone = vi.hoisted(() => ({
  isAuthenticated: true,
  savedCount: 7,
  savedStatus: 'ready',
  archive: null as { owner: string; current: () => boolean } | null,
  isFocused: true,
  fontScale: 1,
  isBackgrounded: false,
  isUserLoading: false,
}));
const taps = vi.hoisted(() => ({ push: vi.fn(), track: vi.fn(), openVideos: vi.fn() }));

// The tiles are memoised, so a change on the phone has to reach them the way a store's does.
const changes = vi.hoisted(() => ({ version: 0, listeners: new Set<() => void>() }));
vi.mock('expo-router', () => ({
  useIsFocused: () => {
    useSyncExternalStore(
      (listener) => {
        changes.listeners.add(listener);
        return () => changes.listeners.delete(listener);
      },
      () => changes.version,
    );
    return phone.isFocused;
  },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key}:${Object.values(options).join(',')}` : key,
  }),
}));
vi.mock('react-native', () => ({
  Platform: { OS: 'android', select: () => undefined },
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  View: (props: { children?: ReactNode; testID?: string }) =>
    createElement('div', { 'data-testid': props.testID }, props.children),
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ fontScale: phone.fontScale, width: 402, height: 874 }),
}));
vi.mock('../../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: {}, textStyles: { footnote: { fontSize: 13 } } }),
}));
vi.mock('../../../../providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: phone.isAuthenticated, isLoading: false }),
}));
vi.mock('../../../../hooks/use-current-user-id', () => ({
  useStoredUserId: () => ({ userId: phone.isUserLoading ? null : 'me', isLoading: phone.isUserLoading }),
}));
vi.mock('../../../../lib/video-compare/can-compare', () => ({ canCompareVideos: true }));
vi.mock('../../../../lib/routing/scoped-navigation', () => ({ useScopedRouter: () => ({ push: taps.push }) }));
vi.mock('../../../../hooks/use-climb-later-saves', () => ({
  useClimbLaterCount: () => phone.savedCount,
  useClimbLaterStatus: () => phone.savedStatus,
}));
vi.mock('../../../../lib/playlists/playlist-cover-grade', () => ({
  usePlaylistCoverGrade: (cover: { coverGradeLow?: number }) =>
    cover.coverGradeLow ? { low: 'V2', high: 'V4' } : null,
}));
vi.mock('../../../../lib/attempts/use-archive', () => ({ useArchive: () => phone.archive }));
vi.mock('../../../../lib/analytics', () => ({ track: taps.track }));
vi.mock('../../../../lib/haptics', () => ({ hapticLight: () => undefined }));
vi.mock('../../../attempts/open-attempts', () => ({ openAllVideos: taps.openVideos }));
vi.mock('react-native-mmkv', () => ({ createMMKV: () => new Map() }));
vi.mock('../../../../lib/app-visibility', () => ({ useIsAppBackgrounded: () => phone.isBackgrounded }));
vi.mock('../../../playlist/PlaylistCoverArt', () => ({
  PlaylistCoverArt: () => null,
  gradeCoverAccessibilityLabel: ({ low, high }: { low: string; high: string }) => `${low} to ${high}`,
}));
vi.mock('../../../Icon', () => ({ Icon: () => null }));
vi.mock('../../../Text', () => ({
  Text: ({ children, numberOfLines }: { children?: ReactNode; numberOfLines?: number }) =>
    createElement('p', { 'data-lines': numberOfLines }, children),
}));
vi.mock('../../../PressableSurface', () => ({
  PressableSurface: (props: {
    children?: ReactNode;
    onPress: () => void;
    accessibilityLabel: string;
    testID: string;
  }) =>
    createElement(
      'button',
      { onClick: props.onPress, 'aria-label': props.accessibilityLabel, 'data-testid': props.testID },
      props.children,
    ),
}));

const { HomeQuickTiles } = await import('../HomeQuickTiles');
const { forgetQuickTiles, rememberQuickTiles } = await import('../../../../lib/home-quick-tiles-memory');
const { forgetLastPlaylist, rememberLastPlaylist } = await import('../../../../lib/playlists/last-playlist-memory');
const { homeTouchHandlers } = await import('../../home-touch');

const tiles = () => screen.getAllByRole('button').map((tile) => tile.getAttribute('data-testid'));
const label = (testId: string) => screen.getByTestId(testId).getAttribute('aria-label');
const places = () =>
  [...screen.getByTestId('home-quick-tiles').querySelectorAll('[data-testid^="home-tile-"]')].map((place) =>
    place.getAttribute('data-testid'),
  );
const home = () => createElement(HomeQuickTiles);
const update = () =>
  act(() => {
    changes.version += 1;
    changes.listeners.forEach((listener) => listener());
  });
const tap = (testId: string) => fireEvent.click(screen.getByTestId(testId));
const tracked = (target: string) => [['Home Section Tapped', { section: 'jumpBackIn', target }]];

beforeEach(() => {
  phone.isAuthenticated = true;
  phone.savedCount = 7;
  phone.savedStatus = 'ready';
  phone.archive = { owner: 'me', current: () => true };
  phone.isFocused = true;
  phone.fontScale = 1;
  phone.isUserLoading = false;
  forgetQuickTiles();
  forgetLastPlaylist();
  rememberLastPlaylist('me', PLAYLIST);
  phone.isBackgrounded = false;
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Home quick tiles', () => {
  it('draws all four, each labelled with what it holds', () => {
    render(home());
    expect(tiles()).toEqual([
      'home-tile-last-playlist',
      'home-tile-climb-later',
      'home-tile-at-level',
      'home-tile-your-videos',
    ]);
    expect(label('home-tile-last-playlist')).toBe('Purple people eaters, mobile.home.tiles.lastOpened');
    expect(screen.getByText('mobile.home.tiles.lastOpened')).toBeTruthy();
    expect(label('home-tile-climb-later')).toBe('climbLater.title, detail.climbCount:7');
  });

  it("reads the grades on the playlist's cover", () => {
    rememberLastPlaylist('me', { ...PLAYLIST, cover: { coverBoardType: 'kilter', coverGradeLow: 15 } });
    render(home());
    expect(label('home-tile-last-playlist')).toBe('Purple people eaters, V2 to V4, mobile.home.tiles.lastOpened');
  });

  it('opens the playlist with the anchor', () => {
    render(home());
    tap('home-tile-last-playlist');
    expect(taps.push.mock.calls).toEqual([
      [{ pathname: '/(tabs)/discover/[playlist_uuid]', params: { playlist_uuid: 'list-1' } }, { withAnchor: true }],
    ]);
    expect(taps.track.mock.calls).toEqual(tracked('lastPlaylist'));
  });

  it('has the logbook there before they opened a playlist', () => {
    forgetLastPlaylist();
    render(home());
    expect(tiles()).toHaveLength(4);
    expect(label('home-tile-logbook')).toBe('tabs.logbook');
    tap('home-tile-logbook');
    expect(taps.push.mock.calls).toEqual([
      [{ pathname: '/users/[userId]/logbook', params: { userId: 'me', source: 'home_tile' } }],
    ]);
    expect(taps.track.mock.calls).toEqual(tracked('logbook'));
  });

  it("never shows another account's playlist", () => {
    rememberLastPlaylist('somebody-else', PLAYLIST);
    render(home());
    expect(tiles()[0]).toBe('home-tile-logbook');
  });

  it('follows the playlist they open and delete, in the same place', () => {
    render(home());
    act(() => rememberLastPlaylist('me', { ...PLAYLIST, uuid: 'list-2', name: 'Slopers' }));
    expect(screen.getByText('Slopers')).toBeTruthy();
    act(() => forgetLastPlaylist('list-2'));
    expect(tiles()[0]).toBe('home-tile-logbook');
  });

  it.each([
    ['home-tile-climb-later', 'CLIMB_LATER', 'climbLater'],
    ['home-tile-at-level', 'RECOMMENDED_AT_LEVEL', 'atLevel'],
  ])('%s pushes its list with the anchor', (testId, type, target) => {
    render(home());
    tap(testId);
    expect(taps.push.mock.calls).toEqual([
      [{ pathname: '/(tabs)/discover/smart/[type]', params: { type, source: 'home' } }, { withAnchor: true }],
    ]);
    expect(taps.track.mock.calls).toEqual(tracked(target));
  });

  it('opens Your videos', () => {
    render(home());
    tap('home-tile-your-videos');
    expect(taps.openVideos).toHaveBeenCalledWith('me');
    expect(taps.track.mock.calls).toEqual(tracked('yourVideos'));
  });

  it('says no count before the saves are known, or when there are none', () => {
    phone.savedStatus = 'loading';
    render(home());
    expect(label('home-tile-climb-later')).toBe('climbLater.title');
    phone.savedStatus = 'ready';
    phone.savedCount = 0;
    update();
    expect(label('home-tile-climb-later')).toBe('climbLater.title');
  });

  it('leaves Climb later out on a server without it', () => {
    phone.savedStatus = 'unsupported';
    render(home());
    expect(tiles()).toEqual(['home-tile-last-playlist', 'home-tile-at-level', 'home-tile-your-videos']);
  });

  it('draws nothing signed out without videos', () => {
    phone.isAuthenticated = false;
    phone.archive = null;
    render(home());
    expect(screen.queryByTestId('home-quick-tiles')).toBeNull();
  });
});

describe('where the tiles sit', () => {
  const ALL = ['home-tile-last-playlist', 'home-tile-climb-later', 'home-tile-at-level', 'home-tile-your-videos'];
  const WITHOUT_LATER = [ALL[0], ...ALL.slice(2)];
  const refocus = () => {
    phone.isFocused = false;
    update();
    phone.isFocused = true;
    update();
  };

  it('has a box in every place until it is known whose tiles they are', () => {
    phone.isUserLoading = true;
    render(home());
    expect(screen.queryAllByRole('button')).toEqual([]);
    expect(places()).toHaveLength(4);
    phone.isUserLoading = false;
    update();
    expect(places()).toEqual(ALL);
  });

  it('holds Your videos its place while the library opens', () => {
    phone.archive = null;
    render(home());
    expect(places()).toEqual([...ALL.slice(0, 3), 'home-tile-placeholder-yourVideos']);
    phone.archive = { owner: 'me', current: () => true };
    update();
    expect(places()).toEqual(ALL);
  });

  // Climb later goes when the server turns out to have none: the one tile that can leave an open Home.
  it('closes up at once: no hole', () => {
    render(home());
    phone.savedStatus = 'unsupported';
    update();
    expect(places()).toEqual(WITHOUT_LATER);
  });

  it('closes up only once the finger is off Home', () => {
    render(home());
    homeTouchHandlers.onTouchStart();
    phone.savedStatus = 'unsupported';
    update();
    expect(places()).toEqual([ALL[0], 'home-tile-placeholder-climbLater', ...ALL.slice(2)]);
    act(() => homeTouchHandlers.onTouchEnd({ nativeEvent: { touches: [] } } as unknown as GestureResponderEvent));
    expect(places()).toEqual(WITHOUT_LATER);
  });

  it('lets a tile that turns up later wait for the next time Home comes to the front', () => {
    phone.savedStatus = 'unsupported';
    render(home());
    phone.savedStatus = 'ready';
    update();
    expect(places()).toEqual(WITHOUT_LATER);
    refocus();
    expect(places()).toEqual(ALL);
  });

  it('takes the app coming back as such a time too', () => {
    phone.savedStatus = 'unsupported';
    render(home());
    phone.isBackgrounded = true;
    update();
    phone.savedStatus = 'ready';
    phone.isBackgrounded = false;
    update();
    expect(places()).toEqual(ALL);
  });

  it('gives a tile alone in the last row the whole row', () => {
    phone.savedStatus = 'unsupported';
    render(home());
    const rows = screen.getAllByTestId('home-quick-tiles-row');
    expect(rows.map((row) => row.children.length)).toEqual([2, 1]);
  });

  it('has no box from the first frame of a launch for a tile that was not there last time', () => {
    phone.archive = null;
    rememberQuickTiles('me', { yourVideos: false });
    render(home());
    expect(places()).toEqual(ALL.slice(0, 3));
  });
});
