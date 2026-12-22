// @vitest-environment jsdom
//
// The gym map's search through its hook (verdict §2.3): gyms from the device's
// name index and towns from `searchPlaces`, ranked together, and what Enter
// does with them. The four worked examples run end to end here.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { DecodedGymSnapshot, FinderGym, LatLng } from '@boardsesh/gym-finder';
import type { PlaceSuggestion } from '@boardsesh/shared-schema';
import type { Coords } from '../../../lib/use-device-location';

const platform = vi.hoisted(() => ({ OS: 'ios' }));
const geocodeMock = vi.hoisted(() => vi.fn<(text: string) => Promise<Coords | null>>());
const trackMock = vi.hoisted(() => vi.fn());
const recordMock = vi.hoisted(() => vi.fn(async (_recent: unknown) => undefined));
/** What the town search has answered, by query; a query missing here is still loading. */
const towns = vi.hoisted(() => ({ answers: new Map<string, 'error' | readonly unknown[]>() }));

vi.mock('react-native', () => ({ Platform: platform }));
vi.mock('../../../lib/use-place-search', () => ({
  useGeocodePlace: () => ({ geocode: geocodeMock, isGeocoding: false }),
}));
vi.mock('../../../lib/use-place-suggestions', () => ({
  usePlaceSuggestions: (text: string, hasSelectedPlace: boolean) => {
    const query = text.trim();
    const canSearch = !hasSelectedPlace && query.length >= 3;
    const answer = canSearch ? towns.answers.get(query) : undefined;
    const lookup =
      answer === undefined
        ? null
        : { query, status: answer === 'error' ? 'error' : 'ready', suggestions: answer === 'error' ? [] : answer };
    return { canSearch, lookup, suggestions: lookup?.suggestions ?? [], retry: vi.fn() };
  },
}));
vi.mock('../../../lib/analytics', () => ({ track: trackMock }));
vi.mock('../../../lib/gym-map/gym-search-recents', () => ({ recordGymSearchRecent: recordMock }));
vi.mock('../../gym-directory/use-gym-name-suggestions', () => ({ GYM_SUGGESTION_LIMIT: 3, PLACE_SUGGESTION_LIMIT: 3 }));

const { ENTER_WAIT_MS, useGymMapSearch } = await import('../use-gym-map-search');

const LONDON = { lat: 51.5074, lng: -0.1278 };

function gym(slug: string, name: string, locality: string, lat: number, lng: number, homeWall = false): FinderGym {
  return {
    slug,
    name,
    lat,
    lng,
    countryCode: 'GB',
    locality,
    runByGym: false,
    homeWall,
    approximate: false,
    hasWebsite: false,
    logoPath: null,
    boards: [],
    boardTypes: [],
    origin: 'snapshot',
  };
}

const GYMS: FinderGym[] = [
  gym('eustonwall', 'EustonWall Climbing Centre', 'Regents Place, London', 51.5265, -0.1387),
  gym('bristol-cc', 'Bristol Climbing Centre', 'St Werburghs, Bristol', 51.4685, -2.5739),
  gym('depot-manchester', 'The Depot Climbing Centre', 'Pudding Lane, Manchester', 53.4808, -2.2426),
  gym('awesome-sheffield', 'Awesome Walls Sheffield', 'Sheffield', 53.3811, -1.4701),
  gym('sheffield-boulder', 'Sheffield Boulder Co', 'Kelham Island, Sheffield', 53.39, -1.48),
  gym('garage', 'Euston Garage Board', 'London', 51.53, -0.13, true),
  { ...gym('summit-shed', 'Summit Shed', 'London', 51.51, -0.12, true), origin: 'mine' },
];

let nextPlaceId = 1;
function place(
  name: string,
  region: string,
  countryCode: string,
  latitude: number,
  longitude: number,
): PlaceSuggestion {
  nextPlaceId += 1;
  return { id: nextPlaceId, name, region, country: countryCode, countryCode, latitude, longitude };
}

const PLACES: Record<string, PlaceSuggestion[]> = {
  Euston: [place('Euston', 'New South Wales', 'AU', -34.58, 142.75)],
  Bristol: [place('Bristol', 'England', 'GB', 51.4545, -2.5879), place('Bristol', 'Connecticut', 'US', 41.67, -72.95)],
  Depot: [place('Depot Town', 'Michigan', 'US', 42.25, -83.61)],
  Sheffield: [
    place('Sheffield', 'England', 'GB', 53.3811, -1.4701),
    place('Sheffield', 'Tasmania', 'AU', -41.38, 146.33),
  ],
};

const onOpenGym = vi.fn<(gym: FinderGym) => void>();
const onOpenPlace = vi.fn<(place: LatLng) => void>();
const onClearPlace = vi.fn();

function renderSearch({
  includeHomeWalls = false,
  online = true,
  snapshot = null as DecodedGymSnapshot | null,
  gyms = GYMS as readonly FinderGym[],
} = {}) {
  return renderHook(() =>
    useGymMapSearch({
      snapshot,
      gyms,
      origin: LONDON,
      online,
      includeHomeWalls,
      onOpenGym,
      onOpenPlace,
      onClearPlace,
    }),
  );
}

function type(result: ReturnType<typeof renderSearch>['result'], text: string) {
  act(() => {
    result.current.setFocused(true);
    result.current.onChangeText(text);
  });
}

beforeEach(() => {
  towns.answers = new Map(Object.entries(PLACES));
  onOpenGym.mockReset();
  onOpenPlace.mockReset();
  geocodeMock.mockReset();
  trackMock.mockReset();
  recordMock.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Enter opens row 1 (the worked examples)', () => {
  it.each([
    ['Euston', { gym: 'eustonwall' }],
    ['Bristol', { place: { lat: 51.4545, lng: -2.5879 } }],
    ['Depot', { gym: 'depot-manchester' }],
    ['Sheffield', { place: { lat: 53.3811, lng: -1.4701 } }],
  ])('"%s" from London', (query, expected) => {
    const { result } = renderSearch();
    type(result, query);
    expect(result.current.listOpen).toBe(true);
    act(() => result.current.onSubmit());
    if ('gym' in expected) {
      expect(onOpenGym.mock.calls.map(([picked]) => picked.slug)).toEqual([expected.gym]);
      expect(onOpenPlace).not.toHaveBeenCalled();
    } else {
      expect(onOpenPlace.mock.calls).toEqual([[expected.place]]);
      expect(onOpenGym).not.toHaveBeenCalled();
    }
    // The pick stands in the field and the list closes.
    expect(result.current.picked).toBe(true);
    expect(result.current.listOpen).toBe(false);
  });

  it('caps the list at three gyms and three towns', () => {
    towns.answers.set(
      'Climbing',
      [1, 2, 3, 4].map((index) => place(`Climbing ${index}`, 'Nowhere', 'GB', 51, 0)),
    );
    const { result } = renderSearch();
    type(result, 'Climbing');
    const kinds = result.current.suggestions.map((suggestion) => suggestion.kind);
    expect(kinds.filter((kind) => kind === 'gym')).toHaveLength(3);
    expect(kinds.filter((kind) => kind === 'place')).toHaveLength(3);
  });
});

describe('Enter while towns are on their way', () => {
  it('waits for them, then opens the town that came first', () => {
    towns.answers.delete('Bristol');
    const { result, rerender } = renderSearch();
    type(result, 'Bristol');
    expect(result.current.placesStatus).toBe('loading');
    act(() => result.current.onSubmit());
    expect(onOpenGym).not.toHaveBeenCalled();
    towns.answers.set('Bristol', PLACES.Bristol);
    rerender();
    expect(onOpenPlace.mock.calls).toEqual([[{ lat: 51.4545, lng: -2.5879 }]]);
  });

  it(`opens row 1 as it stands after ${ENTER_WAIT_MS} ms`, () => {
    vi.useFakeTimers();
    towns.answers.delete('Bristol');
    const { result } = renderSearch();
    type(result, 'Bristol');
    act(() => result.current.onSubmit());
    act(() => {
      vi.advanceTimersByTime(ENTER_WAIT_MS);
    });
    expect(onOpenGym.mock.calls.map(([picked]) => picked.slug)).toEqual(['bristol-cc']);
  });

  it(`still hands a postcode to the geocoder when towns take over ${ENTER_WAIT_MS} ms`, async () => {
    vi.useFakeTimers();
    geocodeMock.mockResolvedValue({ latitude: 51.52, longitude: -0.13 });
    const { result } = renderSearch();
    type(result, 'NW1 2DB');
    act(() => result.current.onSubmit());
    expect(geocodeMock).not.toHaveBeenCalled();
    await act(async () => {
      vi.advanceTimersByTime(ENTER_WAIT_MS);
    });
    expect(geocodeMock).toHaveBeenCalledWith('NW1 2DB');
    expect(onOpenPlace.mock.calls).toEqual([[{ lat: 51.52, lng: -0.13 }]]);
  });

  it('hands a postcode to the OS geocoder', async () => {
    geocodeMock.mockResolvedValue({ latitude: 51.52, longitude: -0.13 });
    towns.answers.set('NW1 2DB', []);
    const { result } = renderSearch();
    type(result, 'NW1 2DB');
    await act(async () => result.current.onSubmit());
    expect(geocodeMock).toHaveBeenCalledWith('NW1 2DB');
    expect(onOpenPlace.mock.calls).toEqual([[{ lat: 51.52, lng: -0.13 }]]);
    expect(recordMock).toHaveBeenCalledWith({ kind: 'place', label: 'NW1 2DB', lat: 51.52, lng: -0.13 });
  });
});

describe('the snapshot', () => {
  const SNAPSHOT_GYMS = [gym('summit-boulder', 'Summit Boulder', 'Camden, London', 51.54, -0.14)];
  const snapshot: DecodedGymSnapshot = {
    generatedAt: '2026-12-22T10:00:00Z',
    gyms: SNAPSHOT_GYMS,
    bySlug: new Map(SNAPSHOT_GYMS.map((entry) => [entry.slug, entry])),
    dropped: { rows: 0, boards: 0 },
  };

  it("matches names from the snapshot's index, not the gyms on the map", () => {
    // The map shows only what is in view; search covers the whole snapshot.
    towns.answers.set('Summit', []);
    const { result } = renderSearch({ snapshot, gyms: [] });
    type(result, 'Summit');
    expect(result.current.suggestions.map((suggestion) => suggestion.key)).toEqual(['gym:summit-boulder']);
    act(() => result.current.onSubmit());
    expect(onOpenGym.mock.calls.map(([picked]) => picked.slug)).toEqual(['summit-boulder']);
  });

  it('reopens a recent gym from the snapshot', () => {
    const { result } = renderSearch({ snapshot, gyms: [] });
    act(() => result.current.openRecent({ kind: 'gym', slug: 'summit-boulder', name: 'Summit Boulder' }));
    expect(onOpenGym.mock.calls.map(([picked]) => picked.slug)).toEqual(['summit-boulder']);
  });
});

describe('picks', () => {
  it('keeps home walls out unless they are shown', () => {
    const hidden = renderSearch();
    type(hidden.result, 'Euston');
    expect(hidden.result.current.suggestions.map((suggestion) => suggestion.key)).not.toContain('gym:garage');
    const shown = renderSearch({ includeHomeWalls: true });
    type(shown.result, 'Euston');
    expect(shown.result.current.suggestions.some((suggestion) => suggestion.key.includes('garage'))).toBe(true);
  });

  it('still finds your own home wall', () => {
    const { result } = renderSearch();
    type(result, 'Summit');
    expect(result.current.suggestions.map((suggestion) => suggestion.key)).toContain('gym:summit-shed');
  });

  it('records a recent and reports each kind of search once a visit', () => {
    const { result } = renderSearch();
    type(result, 'Euston');
    act(() => result.current.onSubmit());
    type(result, 'Sheffield');
    act(() => result.current.onSubmit());
    type(result, 'Depot');
    act(() => result.current.onSubmit());
    expect(recordMock.mock.calls.map(([recent]) => recent)).toEqual([
      { kind: 'gym', slug: 'eustonwall', name: 'EustonWall Climbing Centre' },
      { kind: 'place', label: 'Sheffield, England, GB', lat: 53.3811, lng: -1.4701 },
      { kind: 'gym', slug: 'depot-manchester', name: 'The Depot Climbing Centre' },
    ]);
    expect(trackMock.mock.calls.map(([, properties]) => properties.kind)).toEqual(['name', 'town']);
  });

  it('opens a recent gym from the gyms it has, and a recent town at its point', () => {
    const { result } = renderSearch();
    act(() => result.current.openRecent({ kind: 'gym', slug: 'bristol-cc', name: 'Bristol Climbing Centre' }));
    act(() => result.current.openRecent({ kind: 'place', label: 'Sheffield', lat: 53.38, lng: -1.47 }));
    act(() => result.current.openRecent({ kind: 'gym', slug: 'gone', name: 'Closed gym' }));
    expect(onOpenGym.mock.calls.map(([picked]) => picked.slug)).toEqual(['bristol-cc']);
    expect(onOpenPlace.mock.calls).toEqual([[{ lat: 53.38, lng: -1.47 }]]);
  });
});
