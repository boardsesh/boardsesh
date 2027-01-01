// @vitest-environment jsdom
//
// ⌖ on the picker's map card (Codex on #8996): the flight to the fix is one
// the data hook was told about, so its settle never reads as a pan. ⌖ moves
// the search itself, so the read, the rows and the caption follow the camera
// after a town search, after a pan, and when the fix only arrives later.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { PlaceSuggestion } from '@boardsesh/shared-schema';
import type { Coords, LocationPermission } from '../../../lib/use-device-location';
import type { GymFinderGymsFilter } from '../../../lib/graphql/hooks/gym-finder';

const reads = vi.hoisted(() => [] as { center: Coords | null; filter: GymFinderGymsFilter }[]);

vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('../../../hooks/use-board-visibility', () => ({ useIsBoardTypeVisible: () => () => true }));
vi.mock('../../../lib/use-place-search', () => ({
  useGeocodePlace: () => ({ geocode: vi.fn(), isGeocoding: false }),
}));
vi.mock('../../../lib/graphql/hooks/gym-finder', () => ({
  useGymFinderGyms: (center: Coords | null, filter: GymFinderGymsFilter) => {
    reads.push({ center, filter });
    return { data: undefined, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() };
  },
  useGymFinderNameMatches: () => ({ data: undefined }),
}));
vi.mock('../../../lib/analytics', () => ({ track: vi.fn() }));
vi.mock('../use-gym-finder-selection', () => ({ GYM_FINDER_SURFACE: 'gyms_map' }));

const { useGymFinderData } = await import('../use-gym-finder-data');
const { useGymFinderSearch } = await import('../use-gym-finder-search');
const { useGymFinderLocate } = await import('../use-gym-finder-locate');

const LONDON = { latitude: 51.5074, longitude: -0.1278 };
const BERLIN = { latitude: 52.52, longitude: 13.405 };
const PARIS: PlaceSuggestion = {
  id: 2988507,
  name: 'Paris',
  region: 'Île-de-France',
  country: 'France',
  countryCode: 'FR',
  latitude: 48.8566,
  longitude: 2.3522,
};

const request = vi.fn(async (): Promise<LocationPermission> => 'granted');

/** The data, search and ⌖ hooks together, over a camera that flies as the real selection's does. */
function renderFinder(fix: Coords | null, lastKnown: Coords | null = null) {
  const hook = renderHook(
    ({ coords }: { coords: Coords | null }) => {
      const data = useGymFinderData({ deviceCoords: coords ?? lastKnown });
      const selection = {
        clearSelection: vi.fn(),
        openGym: vi.fn(),
        showWorld: vi.fn(),
        openGymPage: vi.fn(),
        moveCameraTo: (target: Coords) => data.expectCameraSettle(target),
      };
      const search = useGymFinderSearch({ deviceCoords: coords, distanceLabel: String, data, selection });
      const location = { coords, permission: (coords ? 'granted' : 'ask') as LocationPermission, request };
      const locate = useGymFinderLocate({
        location,
        hasLastKnown: (coords ?? lastKnown) !== null,
        followDevice: search.followDevice,
        showDeviceArea: search.showDeviceArea,
      });
      return { data, search, locate };
    },
    { initialProps: { coords: fix } },
  );
  /** The map reports where its camera settled, past the read's 500 ms debounce. */
  const settle = (coords: Coords) => {
    act(() => hook.result.current.data.handleRegionChange(coords, 12));
    act(() => {
      vi.advanceTimersByTime(500);
    });
  };
  return { ...hook, settle };
}

const lastRead = () => reads[reads.length - 1];

beforeEach(() => {
  vi.useFakeTimers();
  reads.length = 0;
  request.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('⌖ on the map card', () => {
  it('after a town search, reads around the fix and drops the town and its caption', () => {
    const { result, settle } = renderFinder(LONDON);
    act(() => result.current.search.onSelectPlace(PARIS));
    settle({ latitude: PARIS.latitude, longitude: PARIS.longitude });
    expect(result.current.search.searchLabel).not.toBeNull();

    act(() => result.current.locate());
    settle(LONDON);
    expect(result.current.data.center).toEqual(LONDON);
    expect(lastRead().center).toEqual(LONDON);
    expect(result.current.search.searchLabel).toBeNull();
    expect(result.current.search.inputText).toBe('');
  });

  it('after a pan, reads around the fix', () => {
    const { result, settle } = renderFinder(LONDON);
    settle(BERLIN);
    expect(lastRead().center).toEqual(BERLIN);

    act(() => result.current.locate());
    settle(LONDON);
    expect(result.current.data.center).toEqual(LONDON);
    expect(lastRead().center).toEqual(LONDON);
  });

  it('without a fix, asks, and reads around the fix once it arrives', () => {
    const { result, settle, rerender } = renderFinder(null);
    settle(BERLIN);
    expect(lastRead().center).toEqual(BERLIN);

    act(() => result.current.locate());
    expect(request).toHaveBeenCalledTimes(1);
    rerender({ coords: LONDON });
    settle(LONDON);
    expect(result.current.data.center).toEqual(LONDON);
    expect(lastRead().center).toEqual(LONDON);
  });

  it('goes to the last position at once, then to the fix', () => {
    const { result, settle, rerender } = renderFinder(null, BERLIN);
    act(() => result.current.locate());
    settle(BERLIN);
    expect(request).toHaveBeenCalledTimes(1);
    expect(result.current.data.center).toEqual(BERLIN);

    rerender({ coords: LONDON });
    settle(LONDON);
    expect(lastRead().center).toEqual(LONDON);
  });

  it('drops a town and a typed name on the way to the last position', () => {
    const { result } = renderFinder(null, BERLIN);
    act(() => result.current.search.onSelectPlace(PARIS));
    act(() => result.current.data.filterByName('crux'));
    act(() => result.current.locate());
    expect(result.current.data.center).toEqual(BERLIN);
    expect(result.current.data.viewCenter).toBeNull();
    expect(result.current.data.appliedFilter.name).toBeUndefined();
    expect(result.current.search.searchLabel).toBeNull();
  });

  it('leaves a town searched since alone when the fix lands', () => {
    const { result, settle, rerender } = renderFinder(null, BERLIN);
    act(() => result.current.locate());
    settle(BERLIN);
    act(() => result.current.search.onSelectPlace(PARIS));
    rerender({ coords: LONDON });
    expect(result.current.data.center).toEqual({ latitude: PARIS.latitude, longitude: PARIS.longitude });
  });
});
