// @vitest-environment jsdom
//
// The gym finder's data hook on its own: where it looks, what it loaded, and
// the states the rows are built from (a failed lookup is never "no gyms").
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { BoardName } from '@boardsesh/shared-schema';
import type { GymFinderGym } from '@boardsesh/graphql/operations';
import type { Coords } from '../../../lib/use-device-location';
import type { GymFinderGymsFilter } from '../../../lib/graphql/hooks/gym-finder';

type GymsQuery = {
  data: { gyms: GymFinderGym[]; totalCount: number } | undefined;
  isLoading: boolean;
  isFetching: boolean;
  isError: boolean;
  isSuccess: boolean;
  isPlaceholderData: boolean;
};

const state = vi.hoisted(() => ({
  query: null as GymsQuery | null,
  reads: [] as { center: Coords | null; filter: GymFinderGymsFilter }[],
  refetch: vi.fn(),
}));

vi.mock('../../../hooks/use-board-visibility', () => {
  const isBoardTypeVisible = (boardType: string) => boardType !== 'quantum';
  return { useIsBoardTypeVisible: () => isBoardTypeVisible };
});
vi.mock('../../../lib/graphql/hooks/gym-finder', () => ({
  useGymFinderGyms: (center: Coords | null, filter: GymFinderGymsFilter) => {
    state.reads.push({ center, filter });
    return { ...state.query, refetch: state.refetch };
  },
}));

const { useGymFinderData } = await import('../use-gym-finder-data');

const LONDON = { latitude: 51.5074, longitude: -0.1278 };
const PARIS = { latitude: 48.8566, longitude: 2.3522 };
const BERLIN = { latitude: 52.52, longitude: 13.405 };

function makeGym(uuid: string, boardTypes: BoardName[]): GymFinderGym {
  return {
    uuid,
    slug: uuid,
    name: uuid,
    address: null,
    latitude: 51.5,
    longitude: -0.1,
    boardSummaries: boardTypes.map((boardType) => ({ boardType })),
  } as unknown as GymFinderGym;
}

function query(overrides: Partial<GymsQuery> = {}): GymsQuery {
  return {
    data: undefined,
    isLoading: false,
    isFetching: false,
    isError: false,
    isSuccess: false,
    isPlaceholderData: false,
    ...overrides,
  };
}

function loaded(gyms: GymFinderGym[], totalCount = gyms.length): GymsQuery {
  return query({ data: { gyms, totalCount }, isSuccess: true });
}

const lastRead = () => state.reads[state.reads.length - 1];
/** Past the 500 ms debounce that batches camera moves and filter changes into one read. */
function flushDebounce() {
  act(() => {
    vi.advanceTimersByTime(500);
  });
}

function renderData(deviceCoords: Coords | null = LONDON, initialBoardType?: string) {
  return renderHook(() => useGymFinderData({ deviceCoords, initialBoardType }));
}

beforeEach(() => {
  state.query = query();
  state.reads = [];
  state.refetch.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useGymFinderData', () => {
  it('reads around the device fix, opened on the board type it was given', () => {
    const { result } = renderData(LONDON, 'kilter');
    expect(result.current.center).toEqual(LONDON);
    expect(result.current.viewCenter).toBeNull();
    expect(lastRead()).toEqual({ center: LONDON, filter: { boardTypes: ['kilter'] } });
  });

  it('drops a board type the climber may not see from the filter', () => {
    const { result } = renderData(LONDON, 'quantum');
    expect(result.current.appliedFilter.boardTypes).toEqual([]);
  });

  it('calls a failed read with nothing loaded a failed lookup, and an empty answer empty', () => {
    state.query = query({ isError: true });
    const { result, rerender } = renderData();
    expect(result.current.lookupFailed).toBe(true);
    expect(result.current.gyms).toEqual([]);

    // Retrying: updating, not failed.
    state.query = query({ isError: true, isFetching: true });
    rerender();
    expect(result.current.lookupFailed).toBe(false);
    expect(result.current.isUpdating).toBe(true);

    state.query = loaded([]);
    rerender();
    expect(result.current.lookupFailed).toBe(false);
    expect(result.current.gyms).toEqual([]);
  });

  it('keeps the last gyms on screen through a failed refresh', () => {
    state.query = loaded([makeGym('crux', ['kilter'])]);
    const { result, rerender } = renderData();
    state.query = query({ isError: true });
    rerender();
    expect(result.current.gyms.map((gym) => gym.uuid)).toEqual(['crux']);
    expect(result.current.lookupFailed).toBe(true);
  });

  it('gives each gym its visible board types, and keeps multi-type gyms when asked', () => {
    vi.useFakeTimers();
    state.query = loaded([makeGym('one', ['kilter']), makeGym('two', ['kilter', 'tension', 'quantum'])]);
    const { result } = renderData();
    expect(result.current.gyms.map((gym) => gym.boardTypes)).toEqual([['kilter'], ['kilter', 'tension']]);
    expect(result.current.markers.map((marker) => marker.id)).toEqual(['one', 'two']);

    act(() => result.current.onToggleMultiBoardType());
    flushDebounce();
    expect(lastRead().filter.multiBoardTypeOnly).toBe(true);
    expect(result.current.gyms.map((gym) => gym.uuid)).toEqual(['two']);
  });

  it('says how many matched past the closest page, but only around a centre', () => {
    state.query = loaded([makeGym('a', ['kilter']), makeGym('b', ['kilter'])], 112);
    const around = renderData(LONDON);
    expect(around.result.current.truncatedTotal).toBe(112);
    around.unmount();

    // No fix: a name search reads the whole directory, not "the closest".
    const byName = renderData(null);
    act(() => byName.result.current.filterByName('Depot'));
    expect(lastRead()).toEqual({ center: null, filter: { name: 'Depot' } });
    expect(byName.result.current.truncatedTotal).toBeNull();
  });

  it('moves the view on a settled pan, never on a flight it was told about or a world-view pan', () => {
    vi.useFakeTimers();
    const { result } = renderData();
    const settle = (coords: Coords, zoom: number) => {
      act(() => result.current.handleRegionChange(coords, zoom));
      flushDebounce();
    };

    act(() => result.current.expectCameraSettle(PARIS));
    settle({ latitude: 48.857, longitude: 2.353 }, 12);
    expect(result.current.viewCenter).toBeNull();

    settle(BERLIN, 3);
    expect(result.current.viewCenter).toBeNull();

    settle(BERLIN, 12);
    expect(result.current.viewCenter).toEqual(BERLIN);
    expect(result.current.center).toEqual(BERLIN);
    expect(lastRead().center).toEqual(BERLIN);
  });

  it('looks at a chosen point without the name filter, then filters by name there', () => {
    vi.useFakeTimers();
    const { result } = renderData();
    act(() => result.current.onToggleBoardType('tension'));
    act(() => result.current.filterByName('Depot'));
    flushDebounce();
    expect(lastRead()).toEqual({ center: LONDON, filter: { boardTypes: ['tension'], name: 'Depot' } });

    act(() => result.current.lookAt(PARIS));
    flushDebounce();
    expect(result.current.viewCenter).toBe(PARIS);
    expect(result.current.appliedFilter).toEqual({ boardTypes: ['tension'], name: undefined });
    expect(lastRead().center).toEqual(PARIS);

    act(() => result.current.filterByName('Arch'));
    flushDebounce();
    expect(lastRead()).toEqual({ center: PARIS, filter: { boardTypes: ['tension'], name: 'Arch' } });

    // A picked gym may drop the chips that would hide it.
    act(() => result.current.lookAt(BERLIN, (filter) => ({ ...filter, boardTypes: undefined })));
    flushDebounce();
    expect(result.current.appliedFilter).toEqual({ boardTypes: undefined, name: undefined });
    expect(lastRead()).toEqual({ center: BERLIN, filter: { boardTypes: undefined, name: undefined } });
  });

  it('leaves a chosen view for the fix, keeping or clearing the filters', () => {
    vi.useFakeTimers();
    const { result } = renderData();
    act(() => result.current.onToggleBoardType('tension'));
    act(() => result.current.lookAt(PARIS));

    let fix: Coords | null = null;
    act(() => {
      fix = result.current.leaveView({ clearFilters: false });
    });
    expect(fix).toEqual(LONDON);
    expect(result.current.viewCenter).toBeNull();
    expect(result.current.appliedFilter.boardTypes).toEqual(['tension']);

    act(() => {
      result.current.leaveView({ clearFilters: true });
    });
    expect(result.current.appliedFilter).toEqual({});
    act(() => result.current.lookAt(PARIS));
    act(() => result.current.onToggleBoardType('kilter'));
    act(() => result.current.resetFilter());
    expect(result.current.appliedFilter).toEqual({});
    expect(result.current.viewCenter).toBe(PARIS);
  });

  it('retries only when there is something to search', () => {
    const nowhere = renderData(null);
    act(() => nowhere.result.current.retrySearch());
    expect(state.refetch).not.toHaveBeenCalled();
    nowhere.unmount();

    const { result } = renderData(LONDON);
    act(() => result.current.retrySearch());
    expect(state.refetch).toHaveBeenCalledTimes(1);
  });

  it('returns the same object while nothing it holds has changed', () => {
    state.query = loaded([makeGym('crux', ['kilter'])]);
    const { result, rerender } = renderData();
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
  });
});
