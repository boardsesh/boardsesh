// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClimbVideoCount } from '../../../../lib/video-post/climb-video-requests';

const BOARD_CONFIG = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: [1, 20] };

const phone = vi.hoisted(() => ({
  isAuthenticated: true,
  canWatch: true,
  isFocused: true,
  focusListeners: new Set<() => void>(),
  isHistoryOff: false,
  hasBoard: true,
  projects: [] as unknown[],
  asked: [] as unknown[],
  answers: [] as unknown[],
  sent: new Set<(videoIds: readonly string[]) => void>(),
  openClimb: vi.fn(),
}));
const disk = vi.hoisted(() => new Map<string, string>());

vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  Platform: { OS: 'android', select: () => undefined },
  StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {} },
  useWindowDimensions: () => ({ fontScale: 1 }),
}));
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({
    getString: (key: string) => disk.get(key),
    set: (key: string, saved: string) => void disk.set(key, saved),
    remove: (key: string) => disk.delete(key),
  }),
}));
vi.mock('expo-router', async () => {
  const { useSyncExternalStore } = await import('react');
  const subscribe = (listener: () => void) => {
    phone.focusListeners.add(listener);
    return () => void phone.focusListeners.delete(listener);
  };
  return { useIsFocused: () => useSyncExternalStore(subscribe, () => phone.isFocused) };
});
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../../../providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: phone.isAuthenticated, isLoading: false }),
}));
vi.mock('../../../../providers/drawer-host-provider', () => ({ useDrawerHost: () => ({ openPlayDrawer: vi.fn() }) }));
vi.mock('../../../../lib/routing/scoped-navigation', () => ({ useScopedRouter: () => ({ push: vi.fn() }) }));
vi.mock('../../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => 1 }));
vi.mock('../../../../hooks/use-current-user-id', () => ({
  useStoredUserId: () => ({ userId: 'me', isLoading: false }),
}));
vi.mock('../../../../hooks/use-is-offline', () => ({ useIsOffline: () => false }));
vi.mock('../../../../hooks/use-grade-format', () => ({
  useGradeFormat: () => ({ formatGradeByDifficultyId: () => 'V5' }),
}));
vi.mock('../../../../hooks/use-climb-later-saves', () => ({
  useClimbLaterCount: () => 0,
  useClimbLaterStatus: () => 'ready',
}));
vi.mock('../../../../lib/attempts/use-archive', () => ({ useArchive: () => null }));
vi.mock('../../../../lib/video-compare/can-compare', () => ({ canCompareVideos: true }));
vi.mock('../../../../lib/analytics', () => ({ track: vi.fn() }));
vi.mock('../../../../lib/video-post/climb-video-requests', () => ({
  climbVideoAccess: async () => ({ canWatch: phone.canWatch }),
  climbVideoCounts: async (climbs: unknown) => {
    phone.asked.push(climbs);
    return phone.answers;
  },
}));
vi.mock('../../../../lib/video-watches/video-watches', () => ({
  onWatchesSent: (listener: (videoIds: readonly string[]) => void) => {
    phone.sent.add(listener);
    return () => phone.sent.delete(listener);
  },
  videoWatches: {
    flush: vi.fn(),
    get thinksItIsOff() {
      return phone.isHistoryOff;
    },
  },
}));
vi.mock('../../../attempts/open-attempts', () => ({ openAllVideos: vi.fn() }));
vi.mock('../../open-project-climb', () => ({ openProjectClimb: phone.openClimb }));
vi.mock('../../use-home-list-board', () => ({ useHomeListBoard: () => ({ boardFor: () => undefined }) }));
vi.mock('../../use-shown-projects', () => ({
  NO_PROJECTS: [],
  useShownProjects: () => phone.projects,
  useLatestProjects: (enabled: boolean) => (enabled ? phone.projects : []),
}));
vi.mock('../../use-project-climbs', () => ({
  projectKey: (boardType: string, climbUuid: string) => `${boardType}:${climbUuid}`,
  useProjectClimbs: () => {
    const view = { name: 'Jawbreaker', frames: 'p1', boardConfig: phone.hasBoard ? BOARD_CONFIG : null };
    return new Map([['kilter:one', view]]);
  },
}));
vi.mock('../../../ClimbListThumbnail', () => ({ ClimbListThumbnail: () => null }));
vi.mock('../../../playlist/PlaylistCoverArt', () => ({ PlaylistCoverArt: () => null }));
vi.mock('../../../Icon', () => ({ Icon: () => null }));
vi.mock('../../../StatusPill', () => ({
  StatusPill: ({ testID }: { testID: string }) => createElement('em', { 'data-testid': testID }),
}));
vi.mock('../../../QuickTile', () => ({
  QUICK_TILE_HEIGHT: 56,
  QuickTile: ({ mark, onPress, testID }: { mark?: ReactNode; onPress: () => void; testID: string }) =>
    createElement('button', { onClick: onPress, 'data-testid': testID }, mark),
  QuickTileGrid: ({ tiles }: { tiles: { key: string; element: ReactNode }[] }) =>
    createElement(
      'div',
      null,
      tiles.map(({ key, element }) => createElement('div', { key }, element)),
    ),
  QuickTilePlaceholder: () => null,
}));

// What only the drawing of New beta for your projects needs.
vi.mock('../../HomeSectionFrame', () => ({
  HomeSectionFrame: ({ testID }: { testID: string }) => createElement('section', { 'data-testid': testID }),
}));
vi.mock('../../../../lib/haptics', () => ({ hapticLight: vi.fn() }));
vi.mock('../../../../lib/open-climb-in-play-drawer', () => ({ openClimbInPlayDrawer: vi.fn() }));
vi.mock('../../../../theme/ios-colors', () => ({ iosSystemColors: {} }));
vi.mock('../../../video-player/open-video', () => ({ openVideo: vi.fn() }));
vi.mock('../../../climb-videos/HostedVideoCard', () => ({ HostedVideoCard: () => null }));
vi.mock('../../../climb-videos/VideoCardFace', () => ({ VideoCardFace: () => null }));
vi.mock('../../../ArtRow', () => ({ ArtRow: () => null }));
vi.mock('../../../art-slot', () => ({ ART_SLOTS: { regular: { width: 44 } } }));
vi.mock('../../../Button', () => ({ Button: () => null }));
vi.mock('../../../Card', () => ({ Card: () => null }));
vi.mock('../../../InsetGroupedList', () => ({ InsetGroupedList: () => null }));
vi.mock('../../../PressableSurface', () => ({ PressableSurface: () => null }));
vi.mock('../../../Text', () => ({ Text: () => null }));
vi.mock('../../../profile/ProfileGradePill', () => ({ ProfileGradePill: () => null }));

const { HomeProjectBetaSection } = await import('../../HomeProjectBetaSection');
const { HomeQuickTiles } = await import('../HomeQuickTiles');
const { forgetQuickTiles } = await import('../../../../lib/home-quick-tiles-memory');
const { forgetProjectBetaSeen } = await import('../../../../lib/project-beta-seen');
const { answer, project, video } = await import('../../__tests__/project-beta-fixture');

const POSTED = '2026-12-20T10:00:00.000Z';
let client: QueryClient;
const serve = (...answers: ClimbVideoCount[]) => {
  phone.answers = answers;
};
const tile = () => createElement(HomeQuickTiles, { key: 'tile', projectsShow: true });
const home = (...children: ReactNode[]) =>
  render(createElement(QueryClientProvider, { client }, ...(children.length > 0 ? children : [tile()])));
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
const mark = () => screen.queryByTestId('home-tile-new-beta');
const marked = () => waitFor(() => expect(mark()).not.toBeNull());
const openTile = () => fireEvent.click(screen.getByTestId('home-tile-top-project'));
const leaveAndComeBack = () => {
  for (const isFocused of [false, true]) {
    act(() => {
      phone.isFocused = isFocused;
      phone.focusListeners.forEach((listener) => listener());
    });
  }
};
const serverTookLook = (id = 'a') => act(() => phone.sent.forEach((listener) => listener([id])));

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  forgetQuickTiles();
  forgetProjectBetaSeen();
  // Also what the server said last time about this climber's videos.
  disk.clear();
  Object.assign(phone, {
    isAuthenticated: true,
    canWatch: true,
    isFocused: true,
    isHistoryOff: false,
    hasBoard: true,
    asked: [],
  });
  phone.projects = [project('one')];
  serve(answer('one', [video('a', POSTED)]));
  vi.clearAllMocks();
});
afterEach(cleanup);

describe('New beta on the project tile', () => {
  it('shows while the top project has a video they did not watch', async () => {
    home();
    await marked();
    expect(phone.asked).toHaveLength(1);
  });

  it('is off when they watched them all, and for beta on another project only', async () => {
    phone.projects = [project('one'), project('two')];
    serve(answer('one', [video('a', POSTED)], { unwatchedCount: 0 }), answer('two', [video('b', POSTED)]));
    home();
    await waitFor(() => expect(phone.asked).toHaveLength(1));
    await settle();
    expect(mark()).toBeNull();
  });

  it.each([
    ['there is no project', () => (phone.projects = [])],
    ['there is no project tile', () => (phone.hasBoard = false)],
  ])('asks nothing when %s', async (_case, arrange) => {
    arrange();
    home();
    await settle();
    expect(phone.asked).toEqual([]);
  });

  it.each([
    ['signed out', () => (phone.isAuthenticated = false)],
    ['they cannot watch videos', () => (phone.canWatch = false)],
  ])('has the tile without a mark, and asks nothing, when %s', async (_case, arrange) => {
    arrange();
    home();
    await settle();
    await settle();
    expect(screen.getByTestId('home-tile-top-project')).toBeTruthy();
    expect(mark()).toBeNull();
    expect(phone.asked).toEqual([]);
  });

  it('makes one request with New beta for your projects on Home too', async () => {
    home(createElement(HomeProjectBetaSection, { key: 'section' }), tile());
    await marked();
    await waitFor(() => expect(screen.queryByTestId('home-section-project-beta')).not.toBeNull());
    await settle();
    expect(phone.asked).toHaveLength(1);
  });

  it('stays until they watched every unwatched video', async () => {
    const videos = [video('a', POSTED), video('b', POSTED)];
    serve(answer('one', videos));
    home();
    await marked();
    openTile();
    serve(answer('one', videos, { unwatchedCount: 1 }));
    serverTookLook('a');
    await waitFor(() => expect(phone.asked).toHaveLength(2));
    await settle();
    expect(mark()).not.toBeNull();
    serve(answer('one', videos, { unwatchedCount: 0 }));
    serverTookLook('b');
    await waitFor(() => expect(mark()).toBeNull());
  });

  it('goes once the server has their watch of it', async () => {
    home();
    await marked();
    openTile();
    expect(phone.openClimb).toHaveBeenCalled();
    leaveAndComeBack();
    await settle();
    // Opening the climb is not watching.
    expect(mark()).not.toBeNull();
    serve(answer('one', [video('a', POSTED)], { unwatchedCount: 0 }));
    serverTookLook();
    await waitFor(() => expect(mark()).toBeNull());
    expect(disk.has('seen')).toBe(false);
  });

  it('goes by a mark on this phone without a watch history, once they opened the project', async () => {
    phone.isHistoryOff = true;
    home();
    await marked();
    openTile();
    leaveAndComeBack();
    await waitFor(() => expect(mark()).toBeNull());
  });
});
