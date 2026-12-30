// @vitest-environment jsdom
import { createElement, useSyncExternalStore, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GestureResponderEvent } from 'react-native';
import type { HomeQuickTilesViewProps } from '../HomeQuickTilesView';

const BOARD_CONFIG = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: [1, 20] };
const PROJECT = {
  latest: { climbUuid: 'climb-1', boardType: 'kilter', angle: 40, difficulty: 20 },
  tries: 12,
};

const phone = vi.hoisted(() => ({
  projects: [] as object[],
  hasBoard: true,
  isAuthenticated: true,
  savedCount: 7,
  savedStatus: 'ready',
  archive: null as { owner: string; current: () => boolean } | null,
  isProjectsLoading: false,
  isBoardResolving: false,
  isFocused: true,
  fontScale: 1,
  projectRefs: 0,
  listBoard: undefined as object | undefined,
}));
const taps = vi.hoisted(() => ({ push: vi.fn(), track: vi.fn(), openClimb: vi.fn(), openVideos: vi.fn() }));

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
  View: (props: { children?: ReactNode; testID?: string }) =>
    createElement('div', { 'data-testid': props.testID }, props.children),
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ fontScale: phone.fontScale, width: 402, height: 874 }),
}));
vi.mock('../../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, textStyles: { footnote: { fontSize: 13 } } }),
}));
vi.mock('../../../../providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: phone.isAuthenticated, isLoading: false }),
}));
vi.mock('../../../../hooks/use-current-user-id', () => ({
  useStoredUserId: () => ({ userId: 'me', isLoading: false }),
}));
vi.mock('../../../../lib/video-compare/can-compare', () => ({ canCompareVideos: true }));
vi.mock('../../../../providers/drawer-host-provider', () => ({ useDrawerHost: () => ({ openPlayDrawer: vi.fn() }) }));
vi.mock('../../../../lib/routing/scoped-navigation', () => ({ useScopedRouter: () => ({ push: taps.push }) }));
vi.mock('../../../../hooks/use-climb-later-saves', () => ({
  useClimbLaterCount: () => phone.savedCount,
  useClimbLaterStatus: () => phone.savedStatus,
}));
vi.mock('../../../../hooks/use-grade-format', () => ({
  useGradeFormat: () => ({ formatGradeByDifficultyId: (difficulty: number) => (difficulty === 24 ? 'V8' : 'V5') }),
}));
vi.mock('../../../../lib/attempts/use-archive', () => ({ useArchive: () => phone.archive }));
vi.mock('../../../../lib/analytics', () => ({ track: taps.track }));
vi.mock('../../../../lib/haptics', () => ({ hapticLight: () => undefined }));
vi.mock('../../../attempts/open-attempts', () => ({ openAllVideos: taps.openVideos }));
vi.mock('../../open-project-climb', () => ({ openProjectClimb: taps.openClimb }));
// The mark's own reads and clearing are in `home-quick-tiles-new-beta.test.tsx`.
vi.mock('../../use-project-beta', () => ({
  useProjectNewBeta: () => null,
  useBetaWatched: () => () => undefined,
}));
vi.mock('../../use-shown-projects', () => ({
  NO_PROJECTS: [],
  useShownProjects: () => (phone.isProjectsLoading ? undefined : phone.projects),
}));
vi.mock('react-native-mmkv', () => ({ createMMKV: () => new Map() }));
vi.mock('../../use-home-list-board', () => ({ useHomeListBoard: () => ({ boardFor: () => phone.listBoard }) }));
vi.mock('../../use-project-climbs', () => ({
  projectKey: (boardType: string, climbUuid: string) => `${boardType}:${climbUuid}`,
  useProjectClimbs: (projects: readonly object[]) => {
    phone.projectRefs = projects.length;
    const boardConfig = phone.hasBoard && !phone.isBoardResolving ? BOARD_CONFIG : null;
    const view = { name: 'Jawbreaker', difficulty: 24, frames: 'p1', boardConfig, isResolving: phone.isBoardResolving };
    return new Map([['kilter:climb-1', view]]);
  },
}));
vi.mock('../../../ClimbListThumbnail', () => ({ ClimbListThumbnail: () => null }));
vi.mock('../../../playlist/PlaylistCoverArt', () => ({ PlaylistCoverArt: () => null }));
vi.mock('../../../Icon', () => ({ Icon: () => null }));
vi.mock('../../../StatusPill', () => ({
  StatusPill: ({ label, testID }: { label: string; testID: string }) =>
    createElement('em', { 'data-testid': testID }, label),
}));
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
const { HomeQuickTilesView } = await import('../HomeQuickTilesView');
const { forgetQuickTiles } = await import('../../../../lib/home-quick-tiles-memory');
const { homeTouchHandlers } = await import('../../home-touch');

const tiles = () => screen.getAllByRole('button').map((tile) => tile.getAttribute('data-testid'));
const label = (testId: string) => screen.getByTestId(testId).getAttribute('aria-label');
const places = () =>
  [...screen.getByTestId('home-quick-tiles').querySelectorAll('[data-testid^="home-tile-"]')]
    .map((place) => place.getAttribute('data-testid'))
    .filter((testId) => testId !== 'home-tile-new-beta');
const home = (projectsShow = true) => createElement(HomeQuickTiles, { projectsShow });
const update = () =>
  act(() => {
    changes.version += 1;
    changes.listeners.forEach((listener) => listener());
  });
const tap = (testId: string) => fireEvent.click(screen.getByTestId(testId));
const tracked = (target: string) => [['Home Section Tapped', { section: 'jumpBackIn', target }]];

beforeEach(() => {
  phone.projects = [PROJECT];
  phone.hasBoard = true;
  phone.isAuthenticated = true;
  phone.savedCount = 7;
  phone.savedStatus = 'ready';
  phone.archive = { owner: 'me', current: () => true };
  phone.isProjectsLoading = false;
  phone.isBoardResolving = false;
  phone.isFocused = true;
  phone.fontScale = 1;
  forgetQuickTiles();
  phone.listBoard = undefined;
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Home quick tiles', () => {
  it('draws all four, each labelled with what it holds', () => {
    render(home());
    expect(tiles()).toEqual([
      'home-tile-top-project',
      'home-tile-climb-later',
      'home-tile-at-level',
      'home-tile-your-videos',
    ]);
    expect(label('home-tile-top-project')).toBe(
      'mobile.home.tiles.topProject, Jawbreaker, V5, mobile.home.sections.projects.tries:12',
    );
    expect(label('home-tile-climb-later')).toBe('climbLater.title, detail.climbCount:7');
    expect(screen.queryByTestId('home-tile-new-beta')).toBeNull();
  });

  it("has the climb's own grade when the climber gave none", () => {
    phone.projects = [{ ...PROJECT, latest: { ...PROJECT.latest, difficulty: null } }];
    render(home());
    expect(screen.getByText('V8')).toBeTruthy();
  });

  it('opens At your level on the board of the card', () => {
    phone.listBoard = { boardUuid: 'board-1', sizeId: 10, angle: 40 };
    render(home());
    tap('home-tile-at-level');
    const params = { type: 'RECOMMENDED_AT_LEVEL', source: 'home', boardUuid: 'board-1', sizeId: 10, angle: 40 };
    expect(taps.push.mock.calls[0]?.[0]).toMatchObject({ params });
  });

  it('opens the top project on its own board', () => {
    render(home());
    tap('home-tile-top-project');
    expect(taps.openClimb).toHaveBeenCalledWith(PROJECT, BOARD_CONFIG, expect.anything());
    expect(taps.track.mock.calls).toEqual(tracked('topProject'));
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

  it.each([
    ['there is no project', () => (phone.projects = [])],
    ["the climb's board is unknown", () => (phone.hasBoard = false)],
  ])('leaves the project tile out when %s', (_case, arrange) => {
    arrange();
    render(home());
    expect(screen.queryByTestId('home-tile-top-project')).toBeNull();
    expect(tiles()).toHaveLength(3);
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
    expect(tiles()).toEqual(['home-tile-top-project', 'home-tile-at-level', 'home-tile-your-videos']);
  });

  it('looks up only the top project while Back to your projects is hidden', () => {
    phone.projects = [PROJECT, PROJECT, PROJECT];
    const view = render(home(true));
    expect(phone.projectRefs).toBe(3);
    view.unmount();
    render(home(false));
    expect(phone.projectRefs).toBe(1);
  });

  it('keeps the grade on its own line, never cut, at large text', () => {
    phone.fontScale = 3.5;
    render(home());
    expect(screen.getByText('Jawbreaker').getAttribute('data-lines')).toBe('2');
    expect(screen.getByText('V5').getAttribute('data-lines')).toBeNull();
  });

  it('draws nothing signed out with no project and no videos', () => {
    phone.isAuthenticated = false;
    phone.projects = [];
    phone.archive = null;
    render(home());
    expect(screen.queryByTestId('home-quick-tiles')).toBeNull();
  });
});

describe('where the tiles sit', () => {
  const ALL = ['home-tile-top-project', 'home-tile-climb-later', 'home-tile-at-level', 'home-tile-your-videos'];
  const refocus = () => {
    phone.isFocused = false;
    update();
    phone.isFocused = true;
    update();
  };

  it.each([
    ['the logbook', (isLoading: boolean) => (phone.isProjectsLoading = isLoading)],
    ["the project's board", (isLoading: boolean) => (phone.isBoardResolving = isLoading)],
  ])('holds the project its place while %s loads', (_case, setLoading) => {
    setLoading(true);
    render(home());
    expect(places()).toEqual(['home-tile-placeholder-topProject', ...ALL.slice(1)]);
    expect(tiles()).toEqual(ALL.slice(1));
    setLoading(false);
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

  it('closes up at once when the project never comes: no hole', () => {
    phone.isProjectsLoading = true;
    render(home());
    phone.isProjectsLoading = false;
    phone.projects = [];
    update();
    expect(places()).toEqual(ALL.slice(1));
  });

  it('closes up only once the finger is off Home', () => {
    render(home());
    homeTouchHandlers.onTouchStart();
    phone.projects = [];
    update();
    expect(places()).toEqual(['home-tile-placeholder-topProject', ...ALL.slice(1)]);
    act(() => homeTouchHandlers.onTouchEnd({ nativeEvent: { touches: [] } } as unknown as GestureResponderEvent));
    expect(places()).toEqual(ALL.slice(1));
  });

  it('has no hole and no box from the first frame of a launch when there was no project last time', () => {
    phone.projects = [];
    render(home()).unmount();
    phone.isProjectsLoading = true;
    render(home());
    expect(places()).toEqual(ALL.slice(1));
    phone.isProjectsLoading = false;
    update();
    expect(places()).toEqual(ALL.slice(1));
  });

  it('lets a project that turns up later wait for the next time Home comes to the front', () => {
    phone.projects = [];
    render(home());
    phone.projects = [PROJECT];
    update();
    expect(places()).toEqual(ALL.slice(1));
    refocus();
    expect(places()).toEqual(ALL);
  });

  it('gives a tile alone in the last row the whole row', () => {
    phone.projects = [];
    render(home());
    const rows = screen.getAllByTestId('home-quick-tiles-row');
    expect(rows.map((row) => row.children.length)).toEqual([2, 1]);
  });
});

describe('the New beta mark', () => {
  const props: HomeQuickTilesViewProps = {
    project: { name: 'Jawbreaker', grade: 'V5', tries: 2 },
    hasNewBeta: true,
    slots: { topProject: 'tile' },
    climbLaterCount: null,
    onOpenProject: () => undefined,
    onOpenClimbLater: () => undefined,
    onOpenAtLevel: () => undefined,
    onOpenVideos: () => undefined,
  };

  it('is written out on the tile and read in its label', () => {
    render(createElement(HomeQuickTilesView, props));
    expect(screen.getByTestId('home-tile-new-beta').textContent).toBe('mobile.home.tiles.newBetaPill');
    expect(label('home-tile-top-project')).toContain('mobile.home.tiles.newBeta');
    expect(screen.getByText('V5')).toBeTruthy();
  });
});
