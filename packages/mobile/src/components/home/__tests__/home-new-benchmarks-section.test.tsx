// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { getProductSize } from '@boardsesh/board-constants';
import type { NewBenchmarkShelf } from '@boardsesh/graphql/operations';

const router = vi.hoisted(() => ({ push: vi.fn() }));
const drawer = vi.hoisted(() => ({ openPlayDrawer: vi.fn(), openClimb: vi.fn() }));
const analytics = vi.hoisted(() => ({ track: vi.fn() }));
const state = vi.hoisted(() => ({
  shelves: undefined as unknown[] | undefined,
  viewerId: 'user-1' as string | undefined,
  hookArgs: [] as Array<{ boardUuid: string | null; enabled: boolean; perBoard: number }>,
  stored: new Map<string, string>(),
}));

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  PlatformColor: (name: string) => name,
  View: ({ children, testID }: { children?: ReactNode; testID?: string }) =>
    createElement('div', { 'data-testid': testID }, children),
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
}));
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({
    getString: (key: string) => state.stored.get(key),
    set: (key: string, value: string) => {
      state.stored.set(key, value);
    },
  }),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => (options ? `${key} ${JSON.stringify(options)}` : key),
    i18n: { language: 'en-GB' },
  }),
}));
vi.mock('../use-new-benchmark-shelves', () => ({
  useNewBenchmarkShelves: (boardUuid: string | null, enabled: boolean, perBoard: number) => {
    state.hookArgs.push({ boardUuid, enabled, perBoard });
    return { shelves: state.shelves, viewerId: state.viewerId };
  },
}));
vi.mock('../../../hooks/use-grade-format', () => ({
  useGradeFormat: () => ({ formatGrade: (difficulty: string) => difficulty.split('/')[1] ?? difficulty }),
}));
vi.mock('../../../lib/analytics', () => ({ track: analytics.track }));
vi.mock('../../../lib/haptics', () => ({ hapticLight: vi.fn() }));
vi.mock('../../../lib/open-climb-in-play-drawer', () => ({ openClimbInPlayDrawer: drawer.openClimb }));
vi.mock('../../../lib/routing/scoped-navigation', () => ({ useScopedRouter: () => router }));
vi.mock('../../../providers/drawer-host-provider', () => ({
  useDrawerHost: () => ({ openPlayDrawer: drawer.openPlayDrawer }),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, chartColors: {}, brandColors: {} }),
}));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('p', null, children),
}));
vi.mock('../../ClimbListThumbnail', () => ({ ClimbListThumbnail: () => null }));
vi.mock('../../InsetGroupedList', () => ({
  InsetGroupedList: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  insetGroupedRowStyles: { row: {}, text: {} },
}));
vi.mock('../HomeSectionFrame', () => ({
  HomeSectionFrame: ({
    title,
    caption,
    trailing,
    testID,
    children,
  }: {
    title: string;
    caption?: string;
    trailing?: ReactNode;
    testID: string;
    children?: ReactNode;
  }) =>
    createElement(
      'section',
      { 'data-testid': testID, 'aria-label': title },
      createElement('h2', { 'data-testid': `${testID}-caption` }, caption),
      trailing,
      children,
    ),
}));
vi.mock('../../TextAction', () => ({
  TextAction: ({
    label,
    accessibilityLabel,
    onPress,
    testID,
  }: {
    label: string;
    accessibilityLabel?: string;
    onPress: () => void;
    testID?: string;
  }) => createElement('button', { onClick: onPress, 'aria-label': accessibilityLabel, 'data-testid': testID }, label),
}));
vi.mock('../../ArtRow', () => ({
  ArtRow: ({
    title,
    eyebrow,
    subtitle,
    onPress,
    testID,
  }: {
    title: string;
    eyebrow?: string;
    subtitle?: string;
    onPress?: () => void;
    testID?: string;
  }) =>
    createElement(
      'button',
      { onClick: onPress, 'data-testid': testID },
      createElement('span', { 'data-testid': `${testID}-eyebrow` }, eyebrow),
      createElement('span', { 'data-testid': `${testID}-title` }, title),
      createElement('span', { 'data-testid': `${testID}-subtitle` }, subtitle),
    ),
}));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({
    children,
    onPress,
    accessibilityLabel,
    testID,
  }: {
    children?: ReactNode;
    onPress: () => void;
    accessibilityLabel?: string;
    testID?: string;
  }) =>
    createElement('button', { onClick: onPress, 'aria-label': accessibilityLabel, 'data-testid': testID }, children),
}));

import { resetNewBenchmarksSeenForTests } from '../../../lib/new-benchmarks-seen';
import { HomeNewBenchmarksSection } from '../HomeNewBenchmarksSection';

const SECTION = 'home-section-new-benchmarks';

function shelf(
  fitKey: string,
  overrides: Partial<NewBenchmarkShelf> = {},
  climbUuids: string[] = ['a', 'b', 'c', 'd'],
): NewBenchmarkShelf {
  return {
    fitKey,
    boards: [
      {
        uuid: `${fitKey}-board`,
        name: 'Garage',
        slug: 'garage',
        boardType: 'kilter',
        layoutId: 1,
        sizeId: 10,
        setIds: [1, 20],
        angle: 40,
        isAngleAdjustable: true,
      },
    ],
    benchmarkTerm: 'verified',
    totalNew: climbUuids.length,
    inGradeCount: 2,
    newestMarkedAt: '2026-11-28T06:00:00.000Z',
    climbs: climbUuids.map((uuid) => ({
      angle: 45,
      markedAt: '2026-11-28T06:00:00.000Z',
      inGradeRange: true,
      climb: {
        uuid,
        name: `Name ${uuid}`,
        setter_username: 'setter',
        description: '',
        frames: '',
        angle: 45,
        ascensionist_count: 3,
        difficulty: '6c/V5',
        quality_average: '3',
        stars: 3,
        difficulty_error: '0',
        benchmark_difficulty: '20',
      },
    })),
    ...overrides,
  };
}

function renderSection(boardUuid: string | null = null) {
  return render(createElement(HomeNewBenchmarksSection, { boardUuid, enabled: true }));
}

beforeEach(() => {
  state.shelves = undefined;
  state.viewerId = 'user-1';
  state.hookArgs = [];
  state.stored.clear();
  resetNewBenchmarksSeenForTests();
  router.push.mockClear();
  drawer.openClimb.mockClear();
  analytics.track.mockClear();
});

afterEach(() => {
  cleanup();
});

describe('HomeNewBenchmarksSection', () => {
  it('draws nothing before an answer, signed out, or with no new climb', () => {
    expect(renderSection().container.innerHTML).toBe('');
    cleanup();
    state.shelves = [shelf('k')];
    state.viewerId = undefined;
    expect(renderSection().container.innerHTML).toBe('');
    cleanup();
    state.viewerId = 'user-1';
    state.shelves = [];
    expect(renderSection().container.innerHTML).toBe('');
  });

  it('passes Home scope through: a selected board in gym mode, every board in crew mode', () => {
    renderSection('gym-board');
    expect(state.hookArgs.at(-1)).toEqual({ boardUuid: 'gym-board', enabled: true, perBoard: 3 });
  });

  it("shows three Kilter rows under Kilter's word, with date, grade, angle and setter", () => {
    state.shelves = [shelf('k')];
    renderSection();
    expect(screen.getByTestId(SECTION).getAttribute('aria-label')).toBe(
      'mobile.home.sections.newBenchmarks.titleVerified',
    );
    expect(screen.getByTestId(`${SECTION}-caption`).textContent).toBe(
      `mobile.home.sections.newBenchmarks.caption ${JSON.stringify({ count: 4, size: getProductSize('kilter', 10)?.name })}`,
    );
    const rowIds = screen
      .getAllByTestId(/^home-new-benchmark-[a-z]$/)
      .map((element) => element.getAttribute('data-testid'));
    expect(rowIds).toEqual(['home-new-benchmark-a', 'home-new-benchmark-b', 'home-new-benchmark-c']);
    expect(screen.getByTestId('home-new-benchmark-a-eyebrow').textContent).toBe(
      'mobile.home.sections.newBenchmarks.eyebrowVerified {"date":"28 Nov"}',
    );
    expect(screen.getByTestId('home-new-benchmark-a-subtitle').textContent).toBe('V5 · 45° · setter');
    expect(screen.getByTestId('home-new-benchmarks-all').getAttribute('aria-label')).toBe(
      'mobile.home.sections.newBenchmarks.seeAll {"count":4}',
    );
  });

  it('says "benchmarks" on other boards and "on your boards" across a mix', () => {
    state.shelves = [shelf('t', { benchmarkTerm: 'benchmark' })];
    renderSection();
    expect(screen.getByTestId(SECTION).getAttribute('aria-label')).toBe(
      'mobile.home.sections.newBenchmarks.titleBenchmarks',
    );
    expect(screen.getByTestId('home-new-benchmark-a-eyebrow').textContent).toContain('eyebrowBenchmark');
    cleanup();
    state.shelves = [shelf('k', {}, ['a']), shelf('m', { benchmarkTerm: 'benchmark' }, ['x'])];
    renderSection();
    expect(screen.getByTestId(SECTION).getAttribute('aria-label')).toBe(
      'mobile.home.sections.newBenchmarks.titleMixed',
    );
    expect(screen.getByTestId(`${SECTION}-caption`).textContent).toBe(
      'mobile.home.sections.newBenchmarks.captionBoards {"count":2}',
    );
  });

  it('opens a climb in the play drawer at its marked angle, on the board size and sets', () => {
    state.shelves = [shelf('k')];
    renderSection();
    fireEvent.click(screen.getByTestId('home-new-benchmark-b'));
    expect(drawer.openClimb).toHaveBeenCalledWith(
      {
        kind: 'ref',
        climbUuid: 'b',
        boardType: 'kilter',
        layoutId: 1,
        angle: 45,
        sizeId: 10,
        setIds: '1,20',
      },
      { openPlayDrawer: drawer.openPlayDrawer, router },
    );
    expect(analytics.track).toHaveBeenCalledWith(SHARED_EVENTS.HomeSectionTapped, {
      section: 'newBenchmarks',
      target: 'climb',
    });
  });

  it('See all opens the full list for the same scope; the list, not the tap, marks it seen', () => {
    state.shelves = [shelf('k')];
    renderSection('gym-board');
    fireEvent.click(screen.getByTestId('home-new-benchmarks-all'));
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/(tabs)/home/new-benchmarks',
      params: { boardUuid: 'gym-board' },
    });
    expect(analytics.track).toHaveBeenCalledWith(SHARED_EVENTS.HomeSectionTapped, {
      section: 'newBenchmarks',
      target: 'all',
    });
    expect(state.stored.size).toBe(0);
    expect(screen.queryByTestId('home-new-benchmarks-mark-seen')).toBeNull();

    cleanup();
    router.push.mockClear();
    renderSection(null);
    fireEvent.click(screen.getByTestId('home-new-benchmarks-all'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/(tabs)/home/new-benchmarks' });
  });

  it('offers See all for two shelves even when each fits in the rows', () => {
    state.shelves = [shelf('k', {}, ['a']), shelf('m', { benchmarkTerm: 'benchmark' }, ['x'])];
    renderSection();
    expect(screen.getByTestId('home-new-benchmarks-all')).toBeTruthy();
    expect(screen.queryByTestId('home-new-benchmarks-mark-seen')).toBeNull();
  });

  it('offers Mark as seen when all three rows show everything, which hides the shelf until something newer lands', () => {
    state.shelves = [shelf('k', {}, ['a', 'b', 'c'])];
    renderSection();
    expect(screen.queryByTestId('home-new-benchmarks-all')).toBeNull();
    act(() => {
      fireEvent.click(screen.getByTestId('home-new-benchmarks-mark-seen'));
    });
    expect(analytics.track).toHaveBeenCalledWith(SHARED_EVENTS.HomeSectionTapped, {
      section: 'newBenchmarks',
      target: 'seen',
    });
    expect(state.stored.has('newBenchmarksSeen:user-1:k')).toBe(true);
    expect(screen.queryByTestId(SECTION)).toBeNull();

    cleanup();
    state.shelves = [shelf('k', { newestMarkedAt: '2999-01-01T00:00:00.000Z' }, ['a', 'b', 'c'])];
    renderSection();
    expect(screen.getByTestId(SECTION)).toBeTruthy();
  });

  it("keeps one account's seen mark from hiding another's shelf", () => {
    state.stored.set('newBenchmarksSeen:user-2:k', '2999-01-01T00:00:00.000Z');
    state.shelves = [shelf('k')];
    renderSection();
    expect(screen.getByTestId(SECTION)).toBeTruthy();
  });
});
