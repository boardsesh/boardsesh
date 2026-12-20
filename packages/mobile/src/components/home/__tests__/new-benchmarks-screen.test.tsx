// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { NewBenchmarkShelf } from '@boardsesh/graphql/operations';

const router = vi.hoisted(() => ({ push: vi.fn() }));
const navigation = vi.hoisted(() => ({ setOptions: vi.fn() }));
const drawer = vi.hoisted(() => ({ openPlayDrawer: vi.fn(), openClimb: vi.fn() }));
const analytics = vi.hoisted(() => ({ track: vi.fn() }));
const state = vi.hoisted(() => ({
  shelves: undefined as unknown[] | undefined,
  status: 'success' as 'pending' | 'error' | 'success',
  params: {} as { boardUuid?: string },
  hookArgs: [] as Array<{ boardUuid: string | null; perBoard: number }>,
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
vi.mock('@shopify/flash-list', () => ({
  FlashList: <Item,>({
    data,
    renderItem,
    keyExtractor,
    ListEmptyComponent,
  }: {
    data: Item[];
    renderItem: (info: { item: Item }) => ReactNode;
    keyExtractor: (item: Item) => string;
    ListEmptyComponent?: ReactNode;
  }) =>
    createElement(
      'div',
      { 'data-testid': 'list' },
      data.length === 0
        ? ListEmptyComponent
        : data.map((item) => createElement('div', { key: keyExtractor(item) }, renderItem({ item }))),
    ),
}));
vi.mock('expo-router', () => ({
  useLocalSearchParams: () => state.params,
  useNavigation: () => navigation,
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
  useNewBenchmarkShelves: (boardUuid: string | null, _enabled: boolean, perBoard: number) => {
    state.hookArgs.push({ boardUuid, perBoard });
    return {
      shelves: state.shelves,
      viewerId: 'user-1',
      status: state.status,
      fetchStatus: 'idle',
      refetch: vi.fn(),
    };
  },
}));
vi.mock('../../../hooks/use-offline-query-state', () => ({
  useOfflineQueryState: () => ({ isBlocked: false, reason: null }),
}));
vi.mock('../../../hooks/use-bottom-chrome-metrics', () => ({
  useBottomChromeMetrics: () => ({ scrollBottomPadding: 0 }),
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
vi.mock('../../ClimbListThumbnail', () => ({ ClimbListThumbnail: () => null }));
vi.mock('../../ActivityIndicator', () => ({
  ActivityIndicator: () => createElement('div', { 'data-testid': 'spinner' }),
}));
vi.mock('../../OfflineState', () => ({ OfflineState: () => null }));
vi.mock('../../TextAction', () => ({ TextAction: () => null }));
vi.mock('../../EmptyState', () => ({
  EmptyState: ({ title }: { title: string }) => createElement('p', { 'data-testid': 'empty' }, title),
}));
vi.mock('../../ShelfHeader', () => ({
  SHELF_HEADER_CONTENT_GAP: 8,
  ShelfHeader: ({ title, caption }: { title: string; caption?: string }) =>
    createElement('h2', { 'data-testid': 'section-header' }, `${title} | ${caption}`),
}));
vi.mock('../../ArtRow', () => ({
  ArtRow: ({ title, onPress, testID }: { title: string; onPress?: () => void; testID?: string }) =>
    createElement('button', { onClick: onPress, 'data-testid': testID }, title),
}));

import { resetNewBenchmarksSeenForTests } from '../../../lib/new-benchmarks-seen';
import NewBenchmarksScreen from '../NewBenchmarksScreen';

function shelf(
  fitKey: string,
  overrides: Partial<NewBenchmarkShelf> = {},
  climbUuids: string[] = ['a', 'b'],
): NewBenchmarkShelf {
  return {
    fitKey,
    boards: [
      {
        uuid: `${fitKey}-board`,
        name: `${fitKey} wall`,
        slug: fitKey,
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
    inGradeCount: 1,
    newestMarkedAt: '2026-11-28T06:00:00.000Z',
    climbs: climbUuids.map((uuid) => ({
      angle: 45,
      markedAt: '2026-11-28T06:00:00.000Z',
      inGradeRange: true,
      climb: {
        uuid: `${fitKey}-${uuid}`,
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

beforeEach(() => {
  state.shelves = undefined;
  state.status = 'success';
  state.params = {};
  state.hookArgs = [];
  state.stored.clear();
  resetNewBenchmarksSeenForTests();
  navigation.setOptions.mockClear();
  drawer.openClimb.mockClear();
  analytics.track.mockClear();
});

afterEach(() => {
  cleanup();
});

describe('NewBenchmarksScreen', () => {
  it('asks for 50 climbs a shelf on the board Home passed, or every board without one', () => {
    state.params = { boardUuid: 'gym-board' };
    render(createElement(NewBenchmarksScreen));
    expect(state.hookArgs.at(-1)).toEqual({ boardUuid: 'gym-board', perBoard: 50 });
    cleanup();
    state.params = {};
    render(createElement(NewBenchmarksScreen));
    expect(state.hookArgs.at(-1)).toEqual({ boardUuid: null, perBoard: 50 });
  });

  it('lists every shelf under its boards and count, and titles the screen with the boards’ word', () => {
    state.shelves = [shelf('k', { totalNew: 2 }), shelf('t', { benchmarkTerm: 'benchmark', totalNew: 1 }, ['x'])];
    render(createElement(NewBenchmarksScreen));
    expect(screen.getAllByTestId('section-header').map((header) => header.textContent)).toEqual([
      'k wall | mobile.home.sections.newBenchmarks.listCaptionVerified {"count":2}',
      't wall | mobile.home.sections.newBenchmarks.listCaptionBenchmark {"count":1}',
    ]);
    expect(screen.getAllByTestId(/^new-benchmarks-list-/).map((row) => row.textContent)).toEqual([
      'Name a',
      'Name b',
      'Name x',
    ]);
    expect(navigation.setOptions).toHaveBeenLastCalledWith({ title: 'mobile.home.sections.newBenchmarks.titleMixed' });
  });

  it('opens a climb in the play drawer the way the Home shelf does, without counting a Home tap', () => {
    state.shelves = [shelf('k')];
    render(createElement(NewBenchmarksScreen));
    fireEvent.click(screen.getByTestId('new-benchmarks-list-k-b-45'));
    expect(drawer.openClimb).toHaveBeenCalledWith(
      { kind: 'ref', climbUuid: 'k-b', boardType: 'kilter', layoutId: 1, angle: 45, sizeId: 10, setIds: '1,20' },
      { openPlayDrawer: drawer.openPlayDrawer, router },
    );
    expect(analytics.track).not.toHaveBeenCalled();
  });

  it('marks as seen only the shelves it shows, once they are on screen', () => {
    state.shelves = undefined;
    state.status = 'pending';
    render(createElement(NewBenchmarksScreen));
    expect(screen.getByTestId('spinner')).toBeTruthy();
    expect(state.stored.size).toBe(0);
    cleanup();

    state.status = 'success';
    state.shelves = [shelf('k'), shelf('empty', {}, [])];
    render(createElement(NewBenchmarksScreen));
    expect([...state.stored.keys()]).toEqual(['newBenchmarksSeen:user-1:k']);
  });

  it('says nothing is new when no shelf comes back', () => {
    state.shelves = [];
    render(createElement(NewBenchmarksScreen));
    expect(screen.getByTestId('empty').textContent).toBe('mobile.home.sections.newBenchmarks.listEmpty');
    expect(state.stored.size).toBe(0);
  });
});
