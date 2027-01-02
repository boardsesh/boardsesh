// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { invalidateTickDependents } from '@boardsesh/board-react';
import { weekList, weekRow } from './board-week-fixture';

const mocks = vi.hoisted(() => ({
  isAuthenticated: true,
  isFocused: true,
  viewerId: 'viewer',
  // The hooks subscribe, so a test can change what they answer under a mounted section.
  listeners: new Set<() => void>(),
  version: 0,
  home: { board: null as Record<string, unknown> | null, isResolving: false },
  activeBoard: { data: null as unknown, isError: false },
  request: vi.fn(),
  openClimb: vi.fn(),
  push: vi.fn(),
  track: vi.fn(),
}));

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  PlatformColor: (name: string) => name,
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { board?: string; angle?: number }) => {
      const value = options?.board ?? options?.angle;
      return value === undefined ? key : `${key}(${value})`;
    },
  }),
}));
vi.mock('expo-router', async () => {
  const { useSyncExternalStore } = await import('react');
  const subscribe = (listener: () => void) => {
    mocks.listeners.add(listener);
    return () => mocks.listeners.delete(listener);
  };
  return { useIsFocused: () => useSyncExternalStore(subscribe, () => mocks.isFocused) };
});
vi.mock('../../../lib/app-visibility', () => ({ useIsAppBackgrounded: () => false }));
vi.mock('../../../providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: mocks.isAuthenticated }),
}));
vi.mock('../../../hooks/use-current-user-id', () => ({
  useStoredUserId: (enabled: boolean) => ({ userId: enabled ? mocks.viewerId : undefined, isLoading: false }),
}));
vi.mock('../../../lib/graphql/hooks/use-home-board', async () => {
  const { useSyncExternalStore } = await import('react');
  const subscribe = (listener: () => void) => {
    mocks.listeners.add(listener);
    return () => mocks.listeners.delete(listener);
  };
  return {
    useHomeBoard: () => {
      useSyncExternalStore(subscribe, () => mocks.version);
      return mocks.home;
    },
  };
});
vi.mock('../../../lib/graphql/use-active-board', () => ({ useActiveBoard: () => mocks.activeBoard }));
vi.mock('../../../lib/graphql/client', () => ({ getHttpClient: () => ({ request: mocks.request }) }));
vi.mock('../../../hooks/use-display-grade', () => ({
  useDisplayGrade: () => ({ resolveGrade: () => ({ label: 'V5' }) }),
}));
vi.mock('../../../lib/analytics', () => ({ track: mocks.track }));
vi.mock('../../../lib/haptics', () => ({ hapticLight: vi.fn() }));
vi.mock('../../../lib/open-climb-in-play-drawer', () => ({ openClimbInPlayDrawer: mocks.openClimb }));
vi.mock('../../../lib/routing/scoped-navigation', () => ({ useScopedRouter: () => ({ push: mocks.push }) }));
vi.mock('../../../providers/drawer-host-provider', () => ({ useDrawerHost: () => ({ openPlayDrawer: vi.fn() }) }));
vi.mock('../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('h3', null, children),
}));
vi.mock('../../ShelfHeader', () => ({
  SHELF_HEADER_CONTENT_GAP: 8,
  ShelfSection: ({ title, testID, children }: { title: string; testID: string; children?: ReactNode }) =>
    createElement('section', { 'data-testid': testID, 'aria-label': title }, children),
}));
vi.mock('../../TextAction', () => ({
  TextAction: ({ onPress, testID }: { onPress: () => void; testID: string }) =>
    createElement('button', { onClick: onPress, 'data-testid': testID }),
}));
vi.mock('../cards/HomeCardShelf', () => import('./home-card-stubs'));
vi.mock('../cards/ClimbTile', () => import('./home-card-stubs'));
vi.mock('../cards/GradeCoverCard', () => import('./home-card-stubs'));

import { HomeBoardWeekSection } from '../board-week/HomeBoardWeekSection';

const KILTER = { uuid: 'board-1', boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20', angle: 40 };
const TENSION = { uuid: 'board-2', boardType: 'tension', layoutId: 9, sizeId: 6, setIds: '8', angle: 30 };

function answer(trending = [weekRow('t1')], fresh = [weekRow('n1', { isNew: true })]) {
  mocks.request.mockResolvedValue({ weekOnBoard: { level: null, trending: weekList(trending), new: weekList(fresh) } });
}

let client: QueryClient;
const section = () => createElement(QueryClientProvider, { client }, createElement(HomeBoardWeekSection));
const shown = () => screen.queryByTestId('home-section-board-week');
/** Change what the hooks answer and tell the mounted section, as a board or account change does. */
const change = (next: () => void) =>
  act(() => {
    next();
    mocks.version += 1;
    mocks.listeners.forEach((listener) => listener());
  });

beforeEach(() => {
  client = new QueryClient();
  mocks.isAuthenticated = true;
  mocks.isFocused = true;
  mocks.viewerId = 'viewer';
  mocks.home = { board: KILTER, isResolving: false };
  mocks.activeBoard = { data: KILTER, isError: false };
  answer();
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('This week on your board', () => {
  it('asks once for the home board and shows both lists', async () => {
    render(section());
    await screen.findByTestId('home-section-board-week');
    expect(shown()?.getAttribute('aria-label')).toBe('mobile.home.sections.boardWeek.title(Kilter)');
    expect(screen.getByTestId('home-board-week-climb-t1')).toBeTruthy();
    expect(screen.getByTestId('home-board-week-climb-n1')).toBeTruthy();
    expect(mocks.request).toHaveBeenCalledTimes(1);
    expect(mocks.request.mock.calls[0][1]).toEqual({
      input: { boardUuid: 'board-1', sizeId: 10, angle: 40, limit: 10 },
    });
  });

  it('draws Trending as covers in one row and New as tiles in two', async () => {
    answer([weekRow('t1', { topAngle: 30 })], [weekRow('n1', { isNew: true }), weekRow('n2', { isNew: true })]);
    render(section());
    const cover = await screen.findByTestId('home-board-week-climb-t1');
    expect(cover.getAttribute('data-card')).toBe('grade-cover');
    expect(cover.parentElement?.getAttribute('data-rows')).toBe('1');
    const tile = screen.getByTestId('home-board-week-climb-n1');
    expect(tile.getAttribute('data-card')).toBe('tile');
    expect(tile.parentElement?.getAttribute('data-rows')).toBe('2');
  });

  it('shows New alone while Trending is empty', async () => {
    answer([], [weekRow('n1', { isNew: true })]);
    render(section());
    await screen.findByTestId('home-board-week-new-all');
    expect(screen.queryByTestId('home-board-week-trending-all')).toBeNull();
    expect(screen.queryByText('mobile.home.sections.boardWeek.trending')).toBeNull();
  });

  it('draws nothing when both lists are empty', async () => {
    answer([], []);
    const { container } = render(section());
    await waitFor(() => expect(mocks.request).toHaveBeenCalled());
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(container.innerHTML).toBe('');
  });

  it('draws nothing when the server refuses the query, and does not ask again', async () => {
    mocks.request.mockRejectedValue(new Error('Cannot query field "weekOnBoard" on type "Query".'));
    const { container } = render(section());
    await waitFor(() => expect(mocks.request).toHaveBeenCalled());
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(container.innerHTML).toBe('');
    expect(mocks.request).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['signed out', () => (mocks.isAuthenticated = false)],
    ['with no board', () => (mocks.home = { board: null, isResolving: false })],
    ['while the board is worked out', () => (mocks.home = { board: KILTER, isResolving: true })],
    ['when the stored board cannot be read', () => (mocks.activeBoard = { data: undefined, isError: true })],
    ['on a spray wall', () => (mocks.home = { board: { ...KILTER, boardType: 'spray' }, isResolving: false })],
  ])('asks for nothing %s', async (_name, arrange) => {
    arrange();
    const { container } = render(section());
    await Promise.resolve();
    expect(mocks.request).not.toHaveBeenCalled();
    expect(container.innerHTML).toBe('');
  });

  it('follows a board switch with a new title and another request', async () => {
    render(section());
    await screen.findByTestId('home-section-board-week');
    answer([weekRow('t2')], []);
    change(() => (mocks.home = { board: TENSION, isResolving: false }));
    await screen.findByTestId('home-board-week-climb-t2');
    expect(shown()?.getAttribute('aria-label')).toBe('mobile.home.sections.boardWeek.title(Tension)');
    expect(mocks.request.mock.calls[1][1].input.boardUuid).toBe('board-2');
    expect(
      client
        .getQueryCache()
        .getAll()
        .map((query) => query.queryKey),
    ).toEqual([
      ['weekOnBoard', 'viewer', 'board-1', 10, 40],
      ['weekOnBoard', 'viewer', 'board-2', 6, 30],
    ]);
  });

  it('waits for the next visit to Home to ask again after ticks logged elsewhere', async () => {
    render(section());
    await screen.findByTestId('home-board-week-climb-t1');
    const visit = (isFocused: boolean) => change(() => (mocks.isFocused = isFocused));
    const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));

    visit(false);
    answer([weekRow('t2')], []);
    invalidateTickDependents(client);
    await settle();
    invalidateTickDependents(client);
    await settle();
    expect(mocks.request).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('home-board-week-climb-t1')).toBeTruthy();

    visit(true);
    await screen.findByTestId('home-board-week-climb-t2');
    expect(mocks.request).toHaveBeenCalledTimes(2);

    // Nothing logged since: another visit asks for nothing.
    visit(false);
    visit(true);
    await settle();
    expect(mocks.request).toHaveBeenCalledTimes(2);
  });

  it('keeps the rows up while another angle of the same board loads', async () => {
    render(section());
    await screen.findByTestId('home-section-board-week');
    mocks.request.mockReturnValue(new Promise(() => {}));
    change(() => (mocks.home = { board: { ...KILTER, angle: 45 }, isResolving: false }));
    await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId('home-board-week-climb-t1')).toBeTruthy();
    // What it opens is already at the new angle.
    fireEvent.click(screen.getByTestId('home-board-week-climb-t1'));
    expect(mocks.openClimb.mock.calls[0][0].boardConfig.angle).toBe(45);
  });

  it.each([
    ['board', () => (mocks.home = { board: TENSION, isResolving: false })],
    ['board of the same type', () => (mocks.home = { board: { ...KILTER, uuid: 'board-3' }, isResolving: false })],
    ['size', () => (mocks.home = { board: { ...KILTER, sizeId: 14 }, isResolving: false })],
    ['account', () => (mocks.viewerId = 'someone-else')],
  ])('never carries rows over to another %s', async (_name, arrange) => {
    render(section());
    await screen.findByTestId('home-section-board-week');
    mocks.request.mockReturnValue(new Promise(() => {}));
    change(() => {
      arrange();
      // The account is read by the hook the same render as the board.
      mocks.home = { ...mocks.home };
    });
    await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(2));
    expect(shown()).toBeNull();
  });

  it.each([
    ['the stats are from another angle than the board', 20, 30, 'V5, mobile.climbRow.setAngleMarker(20)'],
    ['the stats are at the angle of the board', 40, 30, 'V5'],
  ])('marks the grade with its own angle when %s', async (_name, statsAngle, topAngle, grade) => {
    const row = weekRow('t1', { topAngle });
    answer([{ ...row, climb: { ...row.climb, statsAngle } }], []);
    render(section());
    const card = await screen.findByTestId('home-board-week-climb-t1');
    // A cover always says the angle its grade is from.
    expect(card.textContent).toContain(`| V5 | ${statsAngle}° |`);
    const text = card.getAttribute('aria-label');
    expect(text).toContain(`${grade}, mobile.home.sections.boardWeek.`);
    if (grade === 'V5') {
      expect(text).not.toContain('setAngleMarker');
    }
  });

  it('opens a climb on the home board, at its angle, with the grade angle kept', async () => {
    render(section());
    fireEvent.click(await screen.findByTestId('home-board-week-climb-n1'));
    const [args] = mocks.openClimb.mock.calls[0];
    expect(args.boardConfig).toEqual({ boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20', angle: 40 });
    expect(args.climb).toMatchObject({ uuid: 'n1', angle: 40, statsAngle: 30 });
    expect(mocks.track).toHaveBeenCalledWith(SHARED_EVENTS.HomeSectionTapped, {
      section: 'boardWeek',
      target: 'newClimb',
    });
  });

  it.each([
    ['trending', 'RECOMMENDED_TRENDING', 'trendingAll'],
    ['new', 'RECOMMENDED_FRESH', 'newAll'],
  ])('See all opens the whole %s list for this board', async (list, type, target) => {
    render(section());
    fireEvent.click(await screen.findByTestId(`home-board-week-${list}-all`));
    expect(mocks.push).toHaveBeenCalledWith(
      {
        pathname: '/(tabs)/discover/smart/[type]',
        params: { type, source: 'home', boardUuid: 'board-1', sizeId: 10, angle: 40 },
      },
      { withAnchor: true },
    );
    expect(mocks.track).toHaveBeenCalledWith(SHARED_EVENTS.HomeSectionTapped, { section: 'boardWeek', target });
  });
});
