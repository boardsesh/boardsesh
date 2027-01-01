// @vitest-environment jsdom
//
// Where the gym finder starts, and who keeps the map once the fix lands: the
// origin, data and selection hooks run together, over a mocked phone position.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { Coords, LocationPermission } from '../../../lib/use-device-location';
import type { FinderGym } from '../gym-list-rows';

type Position = { coords: Coords } | null;
const phone = vi.hoisted(() => ({
  permission: 'granted',
  readLastPosition: vi.fn<() => Promise<Position>>(),
}));
const gyms = vi.hoisted(() => ({ page: undefined as { gyms: unknown[]; totalCount: number } | undefined }));
const reads = vi.hoisted(() => [] as (Coords | null)[]);

vi.mock('expo-location', () => ({
  getForegroundPermissionsAsync: async () => ({ status: phone.permission }),
  getLastKnownPositionAsync: phone.readLastPosition,
}));
vi.mock('../../../hooks/use-board-visibility', () => {
  const isVisible = () => true;
  return { useIsBoardTypeVisible: () => isVisible };
});
vi.mock('../../../lib/graphql/hooks/gym-finder', () => ({
  useGymFinderGyms: (center: Coords | null) => {
    reads.push(center);
    return { data: gyms.page, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() };
  },
}));
vi.mock('../../../lib/graphql/hooks', () => ({ useGym: () => ({ data: undefined }) }));
vi.mock('../../../lib/graphql/hooks/use-gym-boards', () => ({
  useGymBoards: () => ({ data: undefined, isPending: true }),
}));
vi.mock('../use-gym-finder-picks', () => {
  const picks = {};
  return { useGymFinderPicks: () => picks };
});
vi.mock('../../../lib/analytics', () => ({ track: vi.fn() }));

const { useGymFinderOrigin } = await import('../use-gym-finder-origin');
const { useGymFinderData } = await import('../use-gym-finder-data');
const { useGymFinderSelection } = await import('../use-gym-finder-selection');

const LONDON = { latitude: 51.5074, longitude: -0.1278 };
const NEAR_LONDON = { latitude: 51.51, longitude: -0.12 };
const BRIGHTON = { latitude: 50.8225, longitude: -0.1372 };
const WORLD = { latitude: 25, longitude: 0 };
const SPAIN = { latitude: 40, longitude: -4 };
const CRUX = { uuid: 'crux', latitude: 51.52, longitude: -0.13 } as unknown as FinderGym;
const camera = { setCenter: vi.fn(), showWorld: vi.fn() };
const ROUTE = {};

type Props = { coords?: Coords | null; permission?: LocationPermission };

async function openFinder(lastPosition: Coords | null, initialProps: Props = {}) {
  phone.readLastPosition.mockResolvedValue(lastPosition && { coords: lastPosition });
  const hook = renderHook(
    ({ coords = null, permission = 'granted' }: Props) => {
      const origin = useGymFinderOrigin({ coords, permission });
      const data = useGymFinderData({ deviceCoords: origin.area });
      const selection = useGymFinderSelection({
        revealRow: vi.fn(),
        mapAvailableOnOpen: true,
        route: ROUTE,
        location: { coords: origin.area, status: coords ? 'granted' : 'loading' },
        openWithoutFix: origin.openWithoutFix,
        data,
      });
      return { origin, data, selection };
    },
    { initialProps },
  );
  hook.result.current.selection.mapRef.current = camera;
  await flush();
  return hook;
}

const flush = () => act(() => vi.advanceTimersByTimeAsync(0));
type Finder = Awaited<ReturnType<typeof openFinder>>;
/** The map reports its camera; `after` ms pass first. */
const report = (finder: Finder, center: Coords, zoom: number, after = 0) =>
  act(() => {
    vi.advanceTimersByTime(after);
    finder.result.current.data.handleRegionChange(center, zoom);
  });
/** Past the 500 ms that batch camera moves into one read. */
const passDebounce = () =>
  act(() => {
    vi.advanceTimersByTime(500);
  });
const lastRead = () => reads[reads.length - 1];

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  phone.permission = 'granted';
  reads.length = 0;
  gyms.page = undefined;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('opening the gym finder', () => {
  it('opens the map and the list on the last position, and follows a far fix', async () => {
    const finder = await openFinder(LONDON);
    expect(finder.result.current.selection.showMap).toBe(true);
    expect(lastRead()).toEqual(LONDON);
    camera.setCenter.mockClear();

    finder.rerender({ coords: BRIGHTON });
    passDebounce();
    expect(camera.setCenter).toHaveBeenCalledExactlyOnceWith(BRIGHTON);
    expect(lastRead()).toEqual(BRIGHTON);
  });

  it('measures from a nearby fix without searching again', async () => {
    const finder = await openFinder(LONDON);
    camera.setCenter.mockClear();
    finder.rerender({ coords: NEAR_LONDON });
    passDebounce();
    expect(finder.result.current.origin.position).toEqual(NEAR_LONDON);
    expect(lastRead()).toEqual(LONDON);
    expect(camera.setCenter).not.toHaveBeenCalled();
  });

  it('opens on the world with no recent position, then flies to the fix', async () => {
    const finder = await openFinder(null);
    expect(finder.result.current.selection.showMap).toBe(true);
    expect(finder.result.current.data.center).toBeNull();
    report(finder, WORLD, 2);
    finder.rerender({ coords: LONDON });
    expect(camera.setCenter).toHaveBeenCalledExactlyOnceWith(LONDON);
  });

  it('opens on the world when the phone does not answer', async () => {
    phone.readLastPosition.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useGymFinderOrigin({ coords: null, permission: 'granted' }));
    expect(result.current.openWithoutFix).toBe(false);
    await act(() => vi.advanceTimersByTimeAsync(400));
    expect(result.current.openWithoutFix).toBe(true);
  });

  it('reads the last position once location is turned on, and drops it when turned off', async () => {
    phone.permission = 'undetermined';
    const finder = await openFinder(LONDON, { permission: 'ask' });
    expect(finder.result.current.selection.showMap).toBe(false);

    phone.permission = 'granted';
    finder.rerender({ permission: 'granted' });
    expect(finder.result.current.origin.openWithoutFix).toBe(false);
    await flush();
    expect(finder.result.current.origin.area).toEqual(LONDON);

    finder.rerender({ permission: 'blocked' });
    expect(finder.result.current.origin).toEqual({ position: null, area: null, openWithoutFix: false });
  });
});

describe('a fix that lands after the climber took over the map', () => {
  it('leaves a zoomed-out pan where it is', async () => {
    const finder = await openFinder(null);
    report(finder, WORLD, 2);
    report(finder, SPAIN, 6, 2000);
    finder.rerender({ coords: LONDON });
    expect(camera.setCenter).not.toHaveBeenCalled();
  });

  it('keeps searching where a pan in progress is heading', async () => {
    const finder = await openFinder(LONDON);
    camera.setCenter.mockClear();
    report(finder, LONDON, 10);
    report(finder, { latitude: 51.7, longitude: -0.1 }, 10, 2000);
    finder.rerender({ coords: BRIGHTON });
    passDebounce();
    expect(camera.setCenter).not.toHaveBeenCalled();
    expect(lastRead()).toEqual({ latitude: 51.7, longitude: -0.1 });
  });

  it('keeps a name searched everywhere, and its map, as they are', async () => {
    const finder = await openFinder(null);
    act(() => finder.result.current.data.filterByName('crux'));
    passDebounce();
    finder.rerender({ coords: LONDON });
    passDebounce();
    expect(lastRead()).toBeNull();
    expect(camera.setCenter).not.toHaveBeenCalled();

    act(() => finder.result.current.data.resetFilter());
    expect(finder.result.current.data.center).toEqual(LONDON);
  });

  it.each(['row', 'pin'])(
    'keeps every match of a name searched everywhere when one is picked from its %s',
    async (from) => {
      gyms.page = { gyms: [{ ...CRUX, boardSummaries: [] }], totalCount: 1 };
      const finder = await openFinder(null);
      act(() => finder.result.current.data.filterByName('crux'));
      act(() => {
        if (from === 'row') {
          finder.result.current.selection.onPressGym(CRUX);
        } else {
          finder.result.current.selection.onMarkerPress('crux');
        }
      });
      camera.setCenter.mockClear();
      finder.rerender({ coords: BRIGHTON });
      passDebounce();
      expect(lastRead()).toBeNull();
      expect(camera.setCenter).not.toHaveBeenCalled();
    },
  );

  it.each(['row', 'pin'])('keeps the list around a gym picked from its %s', async (from) => {
    const finder = await openFinder(LONDON);
    act(() => {
      if (from === 'row') {
        finder.result.current.selection.onPressGym(CRUX);
      } else {
        finder.result.current.selection.onMarkerPress('crux');
      }
    });
    camera.setCenter.mockClear();
    finder.rerender({ coords: BRIGHTON });
    passDebounce();
    expect(camera.setCenter).not.toHaveBeenCalled();
    expect(lastRead()).toEqual(LONDON);
  });
});
