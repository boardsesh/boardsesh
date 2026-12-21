// @vitest-environment jsdom
//
// The gym finder's search hook on its own, over a stand-in data hook that
// holds the view centre: gym names before towns ("Euston" from London is
// EustonWall, not New South Wales), what a pick and Enter do, and when the
// "Showing X" label goes.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useState } from 'react';
import type { PlaceSuggestion } from '@boardsesh/shared-schema';
import type { GymFinderGym } from '@boardsesh/graphql/operations';
import type { Coords } from '../../../lib/use-device-location';
import type { WallFinderFilter } from '../../../lib/wall-finder-filter';

const platform = vi.hoisted(() => ({ OS: 'ios' }));
const geocodeMock = vi.hoisted(() => vi.fn<(text: string) => Promise<Coords | null>>());
const trackMock = vi.hoisted(() => vi.fn());
const serverMatches = vi.hoisted(() => ({ gyms: [] as GymFinderGym[] }));

vi.mock('react-native', () => ({ Platform: platform }));
vi.mock('../../../lib/use-place-search', () => ({
  useGeocodePlace: () => ({ geocode: geocodeMock, isGeocoding: false }),
}));
vi.mock('../../../lib/graphql/hooks/gym-finder', () => ({
  useGymFinderNameMatches: (_text: string, enabled: boolean) => ({ data: enabled ? serverMatches.gyms : undefined }),
}));
vi.mock('../../../lib/analytics', () => ({ track: trackMock }));
// The search hook only takes the analytics surface from the selection module.
vi.mock('../use-gym-finder-selection', () => ({ GYM_FINDER_SURFACE: 'gyms_map' }));

const { useGymFinderSearch } = await import('../use-gym-finder-search');

const LONDON = { latitude: 51.5074, longitude: -0.1278 };
const SW1 = { latitude: 51.501, longitude: -0.1416 };
const ATLANTA: PlaceSuggestion = {
  id: 4180439,
  name: 'Atlanta',
  region: 'Georgia',
  country: 'United States',
  countryCode: 'US',
  latitude: 33.749,
  longitude: -84.388,
};

function makeGym(
  uuid: string,
  name: string,
  address: string | null,
  latitude: number | null,
  longitude: number | null,
) {
  return { uuid, slug: uuid, name, address, latitude, longitude, boardSummaries: [] } as unknown as GymFinderGym;
}

const EUSTON_WALL = makeGym('euston-wall', 'EustonWall Climbing Centre', 'Regents Place, London', 51.5265, -0.1387);
const THE_FONT = makeGym('font', 'The Font Climbing Borough', 'Southwark, London', 51.5003, -0.0937);
const EUSTON_NSW = makeGym('euston-nsw', 'Euston Boulder Barn', 'Euston, NSW', -34.58, 142.75);
const PINLESS = makeGym('pinless', 'Garage Board', null, null, null);
const LOADED_AROUND_LONDON = [THE_FONT, EUSTON_WALL];

const kmLabel = (meters: number) => `${(meters / 1000).toFixed(1)} km`;

const data = {
  lookAt: vi.fn(),
  filterByName: vi.fn(),
  resetFilter: vi.fn(),
  leaveView: vi.fn(),
};
const selection = {
  clearSelection: vi.fn(),
  openGym: vi.fn(),
  moveCameraTo: vi.fn(),
  showWorld: vi.fn(),
  openGymPage: vi.fn(),
};

/** The search over a data stand-in whose `lookAt` and `leaveView` move the view, as the real one does. */
function renderSearch(deviceCoords: Coords | null = LONDON) {
  return renderHook(() => {
    const [viewCenter, setViewCenter] = useState<Coords | null>(null);
    const search = useGymFinderSearch({
      deviceCoords,
      distanceLabel: kmLabel,
      data: {
        center: viewCenter ?? deviceCoords,
        viewCenter,
        loadedGyms: LOADED_AROUND_LONDON,
        lookAt: (coords: Coords, fitFilter?: (filter: WallFinderFilter) => WallFinderFilter) => {
          data.lookAt(coords, fitFilter);
          setViewCenter(coords);
        },
        filterByName: data.filterByName,
        resetFilter: data.resetFilter,
        leaveView: (options: { clearFilters: boolean }) => {
          data.leaveView(options);
          setViewCenter(null);
          return deviceCoords;
        },
      },
      selection,
    });
    // A pan: the data hook settles on a new view of its own.
    return { search, pan: setViewCenter };
  });
}

const searchEvents = () =>
  trackMock.mock.calls.filter(([name]) => name === 'Gym Finder Search Used').map(([, properties]) => properties);

beforeEach(() => {
  vi.clearAllMocks();
  platform.OS = 'ios';
  serverMatches.gyms = [EUSTON_NSW];
});

describe('useGymFinderSearch', () => {
  it('lists EustonWall first for "Euston" typed in London, the Australian namesake after it', () => {
    const { result } = renderSearch();
    act(() => result.current.search.onChangeSearchText('Euston'));
    const suggestions = result.current.search.gymSuggestions;
    expect(suggestions.map(({ gym }) => gym.uuid)).toEqual(['euston-wall', 'euston-nsw']);
    expect(suggestions[0].detail).toBe('Regents Place, London · 2.3 km');
  });

  it('opens a picked gym (Enter on row 1) on the map, labelled, rows measured from the climber', () => {
    const { result } = renderSearch();
    act(() => result.current.search.onChangeSearchText('Euston'));
    act(() => result.current.search.onSelectGym(result.current.search.gymSuggestions[0].gym));

    const coords = { latitude: 51.5265, longitude: -0.1387 };
    expect(selection.openGym).toHaveBeenCalledWith('euston-wall');
    expect(data.lookAt).toHaveBeenCalledWith(coords, expect.any(Function));
    expect(selection.moveCameraTo).toHaveBeenCalledWith(coords);
    expect(result.current.search.inputText).toBe('EustonWall Climbing Centre');
    expect(result.current.search.searchLabel).toBe('EustonWall Climbing Centre');
    expect(result.current.search.distanceOrigin).toBe(LONDON);
    // A label in the field is not a query.
    expect(result.current.search.gymSuggestions).toEqual([]);
    expect(searchEvents()).toEqual([{ surface: 'gyms_map', kind: 'name' }]);
  });

  it('drops the chips that would hide a picked gym, and keeps the ones it matches', () => {
    const { result } = renderSearch();
    const tensionGym = { ...EUSTON_WALL, boardSummaries: [{ boardType: 'tension' }] } as GymFinderGym;
    act(() => result.current.search.onSelectGym(tensionGym));
    const fitFilter = data.lookAt.mock.lastCall?.[1] as (filter: WallFinderFilter) => WallFinderFilter;
    expect(fitFilter({ boardTypes: ['kilter'] }).boardTypes).toBeUndefined();
    expect(fitFilter({ boardTypes: ['tension'] }).boardTypes).toEqual(['tension']);
    expect(fitFilter({ multiBoardTypeOnly: true }).multiBoardTypeOnly).toBeUndefined();
  });

  it('opens the page of a gym with no pin instead of the map', () => {
    const { result } = renderSearch();
    act(() => result.current.search.onSelectGym(PINLESS));
    expect(selection.openGymPage).toHaveBeenCalledWith('pinless');
    expect(data.lookAt).not.toHaveBeenCalled();
    expect(result.current.search.searchLabel).toBeNull();
  });

  it('filters by name on Enter with no suggestion, never geocoding a gym name', async () => {
    const { result } = renderSearch();
    act(() => result.current.search.onChangeSearchText('Euston'));
    await act(() => result.current.search.onSubmitSearch());
    expect(geocodeMock).not.toHaveBeenCalled();
    expect(data.filterByName).toHaveBeenCalledWith('Euston');
    expect(selection.clearSelection).toHaveBeenCalled();
    expect(result.current.search.searchLabel).toBeNull();
  });

  it('sends a postcode to the OS geocoder and looks there, measuring rows from it', async () => {
    geocodeMock.mockResolvedValue(SW1);
    const { result } = renderSearch();
    act(() => result.current.search.onChangeSearchText('SW1A 1AA'));
    await act(() => result.current.search.onSubmitSearch());
    expect(geocodeMock).toHaveBeenCalledWith('SW1A 1AA');
    expect(data.lookAt).toHaveBeenCalledWith(SW1, undefined);
    expect(selection.moveCameraTo).toHaveBeenCalledWith(SW1);
    expect(result.current.search.searchLabel).toBe('SW1A 1AA');
    expect(result.current.search.distanceOrigin).toBe(SW1);
    expect(searchEvents()).toEqual([{ surface: 'gyms_map', kind: 'town' }]);
  });

  it('filters a postcode by name in a browser, which has no geocoder', async () => {
    platform.OS = 'web';
    const { result } = renderSearch();
    act(() => result.current.search.onChangeSearchText('SW1A 1AA'));
    await act(() => result.current.search.onSubmitSearch());
    expect(geocodeMock).not.toHaveBeenCalled();
    expect(data.filterByName).toHaveBeenCalledWith('SW1A 1AA');
  });

  it('drops a geocode answered after newer typing', async () => {
    let answer: (coords: Coords | null) => void = () => undefined;
    geocodeMock.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    const { result } = renderSearch();
    act(() => result.current.search.onChangeSearchText('SW1A 1AA'));
    let submitted: Promise<void> = Promise.resolve();
    act(() => {
      submitted = result.current.search.onSubmitSearch();
    });
    act(() => result.current.search.onChangeSearchText('SW1A'));
    await act(async () => {
      answer(SW1);
      await submitted;
    });
    expect(data.lookAt).not.toHaveBeenCalled();
    expect(data.filterByName).not.toHaveBeenCalled();
  });

  it('labels a picked town until a pan moves the view, then measures from the climber again', () => {
    const { result } = renderSearch();
    act(() => result.current.search.onSelectPlace(ATLANTA));
    expect(selection.clearSelection).toHaveBeenCalled();
    expect(result.current.search.inputText).toBe('Atlanta, Georgia, United States');
    expect(result.current.search.searchLabel).toBe('Atlanta, Georgia, United States');
    expect(result.current.search.distanceOrigin).toEqual({ latitude: 33.749, longitude: -84.388 });

    act(() => result.current.pan({ latitude: 34.1, longitude: -84.2 }));
    expect(result.current.search.searchLabel).toBeNull();
    expect(result.current.search.distanceOrigin).toBe(LONDON);
  });

  it('drops a picked town when its label is edited: back to the fix, or the world without one', () => {
    const withFix = renderSearch();
    act(() => withFix.result.current.search.onSelectPlace(ATLANTA));
    act(() => withFix.result.current.search.onChangeSearchText('Atlant'));
    expect(data.leaveView).toHaveBeenCalledWith({ clearFilters: false });
    expect(selection.moveCameraTo).toHaveBeenLastCalledWith(LONDON);
    expect(withFix.result.current.search.searchLabel).toBeNull();
    withFix.unmount();

    const withoutFix = renderSearch(null);
    act(() => withoutFix.result.current.search.onSelectPlace(ATLANTA));
    act(() => withoutFix.result.current.search.onChangeSearchText('Atlant'));
    expect(selection.showWorld).toHaveBeenCalledTimes(1);
  });

  it('keeps a picked town when its own label is submitted', async () => {
    const { result } = renderSearch();
    act(() => result.current.search.onSelectPlace(ATLANTA));
    await act(() => result.current.search.onSubmitSearch());
    expect(data.filterByName).not.toHaveBeenCalled();
    expect(result.current.search.searchLabel).toBe('Atlanta, Georgia, United States');
  });

  it('clears the field and every filter, back to the fix', () => {
    const { result } = renderSearch();
    act(() => result.current.search.onSelectPlace(ATLANTA));
    act(() => result.current.search.clearSearch());
    expect(data.leaveView).toHaveBeenCalledWith({ clearFilters: true });
    expect(selection.moveCameraTo).toHaveBeenLastCalledWith(LONDON);
    expect(result.current.search.inputText).toBe('');
    expect(result.current.search.searchLabel).toBeNull();
  });

  it('turns every filter off on Enter in an empty field', async () => {
    const { result } = renderSearch();
    await act(() => result.current.search.onSubmitSearch());
    expect(data.resetFilter).toHaveBeenCalledTimes(1);
    expect(data.filterByName).not.toHaveBeenCalled();
  });

  it('counts each kind of search once per visit', async () => {
    const { result } = renderSearch();
    act(() => result.current.search.onSelectPlace(ATLANTA));
    act(() => result.current.search.onSelectPlace(ATLANTA));
    act(() => result.current.search.onChangeSearchText('Depot'));
    await act(() => result.current.search.onSubmitSearch());
    act(() => result.current.search.onSelectGym(EUSTON_WALL));
    expect(searchEvents()).toEqual([
      { surface: 'gyms_map', kind: 'town' },
      { surface: 'gyms_map', kind: 'name' },
    ]);
  });
});
