// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
}));
const taps = vi.hoisted(() => ({ push: vi.fn(), track: vi.fn(), openClimb: vi.fn(), openVideos: vi.fn() }));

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
  useWindowDimensions: () => ({ fontScale: 1, width: 402, height: 874 }),
}));
vi.mock('../../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, textStyles: { footnote: { fontSize: 13 } } }),
}));
vi.mock('../../../../providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: phone.isAuthenticated }),
}));
vi.mock('../../../../providers/drawer-host-provider', () => ({ useDrawerHost: () => ({ openPlayDrawer: vi.fn() }) }));
vi.mock('../../../../lib/routing/scoped-navigation', () => ({ useScopedRouter: () => ({ push: taps.push }) }));
vi.mock('../../../../hooks/use-climb-later-saves', () => ({
  useClimbLaterCount: () => phone.savedCount,
  useClimbLaterStatus: () => phone.savedStatus,
}));
vi.mock('../../../../hooks/use-grade-format', () => ({
  useGradeFormat: () => ({ formatGradeByDifficultyId: () => 'V5' }),
}));
vi.mock('../../../../lib/attempts/use-archive', () => ({ useArchive: () => phone.archive }));
vi.mock('../../../../lib/analytics', () => ({ track: taps.track }));
vi.mock('../../../../lib/haptics', () => ({ hapticLight: () => undefined }));
vi.mock('../../../attempts/open-attempts', () => ({ openAllVideos: taps.openVideos }));
vi.mock('../../open-project-climb', () => ({ openProjectClimb: taps.openClimb }));
vi.mock('../../use-shown-projects', () => ({ NO_PROJECTS: [], useShownProjects: () => phone.projects }));
vi.mock('../../use-project-climbs', () => ({
  projectKey: (boardType: string, climbUuid: string) => `${boardType}:${climbUuid}`,
  useProjectClimbs: () =>
    new Map([
      ['kilter:climb-1', { name: 'Jawbreaker', frames: 'p1', boardConfig: phone.hasBoard ? BOARD_CONFIG : null }],
    ]),
}));
vi.mock('../../../ClimbListThumbnail', () => ({ ClimbListThumbnail: () => null }));
vi.mock('../../../playlist/PlaylistCoverArt', () => ({ PlaylistCoverArt: () => null }));
vi.mock('../../../Icon', () => ({ Icon: () => null }));
vi.mock('../../../StatusPill', () => ({
  StatusPill: ({ label, testID }: { label: string; testID: string }) =>
    createElement('em', { 'data-testid': testID }, label),
}));
vi.mock('../../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('p', null, children),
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

const tiles = () => screen.getAllByRole('button').map((tile) => tile.getAttribute('data-testid'));
const label = (testId: string) => screen.getByTestId(testId).getAttribute('aria-label');
const tap = (testId: string) => fireEvent.click(screen.getByTestId(testId));
const tracked = (target: string) => [['Home Section Tapped', { section: 'jumpBackIn', target }]];

beforeEach(() => {
  phone.projects = [PROJECT];
  phone.hasBoard = true;
  phone.isAuthenticated = true;
  phone.savedCount = 7;
  phone.savedStatus = 'ready';
  phone.archive = { owner: 'me', current: () => true };
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Home quick tiles', () => {
  it('draws all four, each labelled with what it holds', () => {
    render(createElement(HomeQuickTiles));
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

  it('opens the top project on its own board', () => {
    render(createElement(HomeQuickTiles));
    tap('home-tile-top-project');
    expect(taps.openClimb).toHaveBeenCalledWith(PROJECT, BOARD_CONFIG, expect.anything());
    expect(taps.track.mock.calls).toEqual(tracked('topProject'));
  });

  it.each([
    ['home-tile-climb-later', 'CLIMB_LATER', 'climbLater'],
    ['home-tile-at-level', 'RECOMMENDED_AT_LEVEL', 'atLevel'],
  ])('%s pushes its list with the anchor', (testId, type, target) => {
    render(createElement(HomeQuickTiles));
    tap(testId);
    expect(taps.push.mock.calls).toEqual([
      [{ pathname: '/(tabs)/discover/smart/[type]', params: { type, source: 'home' } }, { withAnchor: true }],
    ]);
    expect(taps.track.mock.calls).toEqual(tracked(target));
  });

  it('opens Your videos', () => {
    render(createElement(HomeQuickTiles));
    tap('home-tile-your-videos');
    expect(taps.openVideos).toHaveBeenCalledWith('me');
    expect(taps.track.mock.calls).toEqual(tracked('yourVideos'));
  });

  it.each([
    ['there is no project', () => (phone.projects = [])],
    ["the climb's board is unknown", () => (phone.hasBoard = false)],
  ])('leaves the project tile out when %s', (_case, arrange) => {
    arrange();
    render(createElement(HomeQuickTiles));
    expect(screen.queryByTestId('home-tile-top-project')).toBeNull();
    expect(tiles()).toHaveLength(3);
  });

  it('says no count before the saves are known', () => {
    phone.savedStatus = 'loading';
    render(createElement(HomeQuickTiles));
    expect(label('home-tile-climb-later')).toBe('climbLater.title');
  });

  it('draws nothing signed out with no project and no videos', () => {
    phone.isAuthenticated = false;
    phone.projects = [];
    phone.archive = null;
    render(createElement(HomeQuickTiles));
    expect(screen.queryByTestId('home-quick-tiles')).toBeNull();
  });
});

describe('the New beta mark', () => {
  const props: HomeQuickTilesViewProps = {
    project: { name: 'Jawbreaker', grade: 'V5', tries: 2 },
    hasNewBeta: true,
    showLists: false,
    showVideos: false,
    climbLaterCount: null,
    onOpenProject: () => undefined,
    onOpenClimbLater: () => undefined,
    onOpenAtLevel: () => undefined,
    onOpenVideos: () => undefined,
  };

  it('is written out on the tile and read in its label', () => {
    render(createElement(HomeQuickTilesView, props));
    expect(screen.getByTestId('home-tile-new-beta').textContent).toBe('mobile.home.tiles.newBeta');
    expect(label('home-tile-top-project')).toContain('mobile.home.tiles.newBeta');
    expect(screen.getByText('V5')).toBeTruthy();
  });
});
