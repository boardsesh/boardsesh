// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement, type ReactNode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  boundsMiddle,
  formatCachedAt,
  type ClusterMarker,
  type DecodedGymSnapshot,
  type FinderGym,
} from '@boardsesh/gym-finder';
import type { GymFinderGym } from '@boardsesh/graphql/operations';

const WINDOW = { width: 402, height: 874 };
const SAFE_TOP = 62;
const LONDON = { latitude: 51.5, longitude: -0.12 };

const env = vi.hoisted(() => ({
  offline: false,
  coords: null as { latitude: number; longitude: number } | null,
  snapshot: {
    snapshot: null as DecodedGymSnapshot | null,
    status: 'pending' as 'pending' | 'ready' | 'failed',
    waitingForNetwork: false,
    isRefreshing: false,
    refreshFailed: false,
    updatedAt: 0,
    retry: () => undefined,
  },
  fallback: { data: undefined, isError: false } as {
    data: { gyms: GymFinderGym[]; totalCount: number } | undefined;
    isError: boolean;
    /** The answer on screen is a pan's previous read while the next one loads. */
    placeholder?: boolean;
  },
  fallbackCoords: [] as ({ latitude: number; longitude: number } | null)[],
  lastKnown: { origin: null as { lat: number; lng: number } | null, settled: true },
  places: { canSearch: false, lookup: null as { status: 'error' } | null },
}));

vi.mock('react-native', () => ({ useWindowDimensions: () => WINDOW, Platform: { OS: 'ios' } }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: SAFE_TOP, bottom: 34 }) }));
vi.mock('expo-localization', () => ({ getLocales: () => [{ regionCode: 'GB' }] }));
vi.mock('expo-router', () => ({ useLocalSearchParams: () => ({}) }));
vi.mock('../../../lib/analytics', () => ({ track: vi.fn() }));
vi.mock('../../../lib/env', () => ({ BACKEND_URL: 'https://backend.test' }));
vi.mock('../../../lib/gym-finder-distance', () => ({ deviceDistanceUnits: () => 'metric' }));
vi.mock('../../../lib/use-device-location', () => ({
  useDeviceLocation: () => ({
    status: 'ready',
    permissionChecked: true,
    permission: env.coords ? 'granted' : 'undetermined',
    coords: env.coords,
    requestIfAllowed: async () => undefined,
    request: async () => undefined,
  }),
}));
vi.mock('../../../lib/connectivity/use-connectivity', () => ({
  selectEffectiveOffline: () => false,
  useConnectivityField: () => env.offline,
}));
vi.mock('../../../lib/graphql/hooks/gym-finder', () => ({
  GYM_FINDER_RADIUS_KM: 50,
  useGymFinderGyms: (coords: { latitude: number; longitude: number } | null) => {
    env.fallbackCoords.push(coords);
    return {
      data: coords ? env.fallback.data : undefined,
      isError: env.fallback.isError,
      isPlaceholderData: env.fallback.placeholder === true,
      refetch: vi.fn(),
    };
  },
}));
vi.mock('../../../lib/gym-map/use-gym-place-card', () => ({ prefetchGymCard: vi.fn() }));
vi.mock('../../../lib/gym-map/use-gym-finder-copy', () => ({
  useGymFinderCopy: () => ({ render: (ref: { key: string }) => ref.key, renderLine: () => '', locale: 'en-GB' }),
}));
vi.mock('../../../lib/gym-map/use-gym-snapshot', () => ({ useGymSnapshot: () => env.snapshot }));
vi.mock('../../gym-directory/use-gym-finder-picks', () => ({ useGymFinderPicks: () => ({}) }));
vi.mock('../../../lib/gym-map/use-last-known-origin', () => ({ useLastKnownOrigin: () => env.lastKnown }));
// The search's own I/O (use-gym-map-search.test.tsx covers it): no towns, no geocoder, no storage.
vi.mock('../../../lib/use-place-search', () => ({
  useGeocodePlace: () => ({ geocode: vi.fn(), isGeocoding: false }),
}));
vi.mock('../../../lib/use-place-suggestions', () => ({
  usePlaceSuggestions: () => ({ ...env.places, suggestions: [], retry: () => undefined }),
}));
vi.mock('../../../lib/gym-map/gym-search-recents', () => ({ recordGymSearchRecent: vi.fn() }));
vi.mock('../../gym-directory/use-gym-name-suggestions', () => ({ GYM_SUGGESTION_LIMIT: 3, PLACE_SUGGESTION_LIMIT: 3 }));

import { mapInsetsForPanel, NEAR_ZOOM } from '../use-gym-map-camera';
import { cameraCenterFor } from '../../../lib/gym-map/map-viewport';
import { useGymMapScreen, type GymMapScreenModel } from '../use-gym-map-screen';

function wrapper({ children }: { children: ReactNode }) {
  return createElement(QueryClientProvider, { client: new QueryClient() }, children);
}

function searchGym(index: number): GymFinderGym {
  return {
    uuid: `uuid-${index}`,
    slug: `wall-${index}`,
    name: `Wall ${index}`,
    address: 'London',
    latitude: LONDON.latitude + ((index % 10) - 5) * 0.002,
    longitude: LONDON.longitude + (Math.floor(index / 10) - 2) * 0.004,
    listingState: 'UNCLAIMED',
    boardSummaries: [{ boardType: 'kilter' } as GymFinderGym['boardSummaries'][number]],
  };
}

function finderGym(slug: string, lat: number, lng: number): FinderGym {
  return {
    slug,
    name: slug,
    lat,
    lng,
    countryCode: 'GB',
    locality: 'London',
    runByGym: false,
    homeWall: false,
    approximate: false,
    hasWebsite: false,
    logoPath: null,
    boards: [],
    boardTypes: ['kilter'],
    origin: 'snapshot',
  };
}

function readySnapshot(gyms: FinderGym[]): DecodedGymSnapshot {
  return {
    generatedAt: '2026-12-22T10:00:00Z',
    gyms,
    bySlug: new Map(gyms.map((gym) => [gym.slug, gym])),
    dropped: { rows: 0, boards: 0 },
  };
}

/** A settled view `halfLat`/`halfLng` degrees either side of its centre. */
function viewAt(lat: number, lng: number, zoom: number, halfLat: number, halfLng: number) {
  return {
    center: { lat, lng },
    zoom,
    bounds: { north: lat + halfLat, south: lat - halfLat, east: lng + halfLng, west: lng - halfLng },
  };
}

beforeEach(() => {
  env.offline = false;
  env.coords = LONDON;
  env.snapshot = { ...env.snapshot, snapshot: null, status: 'pending', refreshFailed: false };
  env.fallback = { data: undefined, isError: false };
  env.fallbackCoords = [];
  env.lastKnown = { origin: null, settled: true };
  env.places = { canSearch: false, lookup: null };
});

describe('useGymMapScreen without the snapshot', () => {
  it('falls back to searchGyms and says it shows the closest 50 of the total', () => {
    env.snapshot = { ...env.snapshot, status: 'failed' };
    env.fallback = {
      data: { gyms: Array.from({ length: 50 }, (_, index) => searchGym(index)), totalCount: 180 },
      isError: false,
    };
    const { result } = renderHook(() => useGymMapScreen(), { wrapper });
    expect(env.fallbackCoords.at(-1)).toEqual(LONDON);
    expect(result.current.state.key).toBe('truncated');
    expect(result.current.state.title).toEqual({ key: 'state.truncated', params: { shown: 50, total: 180 } });
    expect(result.current.rows).toHaveLength(50);
  });

  it('reads the fallback again only after a pan that moved far enough', () => {
    env.snapshot = { ...env.snapshot, status: 'failed' };
    env.fallback = { data: { gyms: [searchGym(0)], totalCount: 1 }, isError: false };
    const { result } = renderHook(() => useGymMapScreen(), { wrapper });
    const settleAt = (lat: number, lng: number) =>
      act(() =>
        result.current.camera.onSettle({
          center: { lat, lng },
          zoom: 12,
          bounds: { north: lat + 0.03, south: lat - 0.03, east: lng + 0.07, west: lng - 0.07 },
        }),
      );
    settleAt(LONDON.latitude + 0.01, LONDON.longitude);
    expect(env.fallbackCoords.at(-1)).toEqual(LONDON);
    settleAt(LONDON.latitude + 0.5, LONDON.longitude);
    expect(env.fallbackCoords.at(-1)).toEqual({ latitude: LONDON.latitude + 0.5, longitude: LONDON.longitude });
  });

  it('counts an uncapped read of 30 as the whole view, with no "of 30" (Codex on #8991)', () => {
    env.snapshot = { ...env.snapshot, status: 'failed' };
    env.fallback = {
      data: { gyms: Array.from({ length: 30 }, (_, index) => searchGym(index)), totalCount: 30 },
      isError: false,
    };
    const { result } = renderHook(() => useGymMapScreen(), { wrapper });
    // Zoomed in on one column of the grid: 5 of the 30 are in view.
    act(() => result.current.camera.onSettle(viewAt(LONDON.latitude, -0.124, 15, 0.005, 0.003)));
    expect(result.current.state.key).toBe('area');
    expect(result.current.state.title).toEqual({ key: 'state.area', params: { count: 5 } });
  });

  it('reads again after a short pan past a cut read, and never says no gyms meanwhile', () => {
    env.snapshot = { ...env.snapshot, status: 'failed' };
    // 50 of 180, the farthest about 1.2 km out: the read covers only that far.
    env.fallback = {
      data: { gyms: Array.from({ length: 50 }, (_, index) => searchGym(index)), totalCount: 180 },
      isError: false,
    };
    const { result, rerender } = renderHook(() => useGymMapScreen(), { wrapper });
    act(() => result.current.camera.onSettle(viewAt(LONDON.latitude, LONDON.longitude, 16, 0.002, 0.003)));
    expect(result.current.state.key).toBe('area');

    // 2 km east: inside the 50 km circle, past the read's farthest gym.
    env.fallback = { ...env.fallback, placeholder: true };
    act(() => result.current.camera.onSettle(viewAt(LONDON.latitude, -0.091, 16, 0.002, 0.003)));
    expect(env.fallbackCoords.at(-1)).toEqual({ latitude: LONDON.latitude, longitude: -0.091 });
    expect(result.current.state.key).toBe('zoomedOut');
    expect(result.current.state.title).toBeNull();

    const eastWall = { ...searchGym(0), slug: 'east-wall', latitude: LONDON.latitude, longitude: -0.091 };
    env.fallback = { data: { gyms: [eastWall], totalCount: 1 }, isError: false };
    rerender();
    expect(result.current.state.key).toBe('area');
    expect(result.current.rows.map((row) => row.key)).toEqual(['east-wall']);
  });

  it('asks to zoom in at zoom 6 over the sea with London in the corner, never "no gyms"', () => {
    env.snapshot = { ...env.snapshot, status: 'failed' };
    env.fallback = { data: { gyms: [searchGym(0)], totalCount: 1 }, isError: false };
    const { result, rerender } = renderHook(() => useGymMapScreen(), { wrapper });
    const northSea = {
      center: { lat: 54.5, lng: 3.5 },
      zoom: 6,
      bounds: { north: 60, south: 48.5, east: 8, west: -1 },
    };
    act(() => result.current.camera.onSettle(northSea));
    expect(env.fallbackCoords.at(-1)).toEqual({ latitude: 54.5, longitude: 3.5 });
    // Nothing within 50 km of the sea; London, 300 km off, was never read.
    env.fallback = { data: { gyms: [], totalCount: 0 }, isError: false };
    rerender();
    expect(result.current.state.key).toBe('zoomedOut');
    expect(result.current.state.title).toBeNull();
  });

  it('hides home walls from the fallback, at 2 dp, unless they are yours', () => {
    env.snapshot = { ...env.snapshot, status: 'failed' };
    const garage = { ...searchGym(1), slug: 'garage', address: 'Islington, London', listingState: 'CLIMBER_LISTED' };
    env.fallback = {
      data: { gyms: [{ ...searchGym(0), listingState: 'RUN_BY_GYM' }, garage], totalCount: 2 },
      isError: false,
    } as typeof env.fallback;
    const { result } = renderHook(() => useGymMapScreen(), { wrapper });
    expect(result.current.rows.map((row) => row.key)).toEqual(['wall-0']);
    // Reopened from Recent, the hidden listing reads as the fallback holds it.
    act(() => result.current.search.openRecent({ kind: 'gym', slug: 'garage', name: 'Garage' }));
    expect(result.current.selectedGym).toMatchObject({
      homeWall: true,
      lat: Math.round((garage.latitude ?? 0) * 100) / 100,
    });
  });

  it('shows an error, never an empty area, when the fallback fails too', () => {
    env.snapshot = { ...env.snapshot, status: 'failed' };
    env.fallback = { data: undefined, isError: true };
    const { result } = renderHook(() => useGymMapScreen(), { wrapper });
    expect(result.current.state.key).toBe('error');
    expect(result.current.rows).toEqual([]);
  });

  it('says offline, never an empty area, with no copy and no signal', () => {
    env.offline = true;
    const { result } = renderHook(() => useGymMapScreen(), { wrapper });
    expect(result.current.state.key).toBe('offline');
  });
});

describe('useGymMapScreen opening (QA on #8991)', () => {
  const gyms = [finderGym('summit', 51.505, -0.12), finderGym('edinburgh', 55.95, -3.19)];

  it('opens straight at the last-known position instead of fitting the country first', () => {
    env.coords = null;
    env.lastKnown = { origin: { lat: 51.51, lng: -0.13 }, settled: true };
    env.snapshot = { ...env.snapshot, snapshot: readySnapshot(gyms), status: 'ready' };
    const { result } = renderHook(() => useGymMapScreen(), { wrapper });
    expect(result.current.camera.initialCamera).toEqual({ latitude: 51.51, longitude: -0.13, zoom: NEAR_ZOOM });
    expect(result.current.userLocation).toEqual({ latitude: 51.51, longitude: -0.13 });
  });

  it('holds the map until the last-known read answers', () => {
    env.coords = null;
    env.lastKnown = { origin: null, settled: false };
    env.snapshot = { ...env.snapshot, snapshot: readySnapshot(gyms), status: 'ready' };
    const { result, rerender } = renderHook(() => useGymMapScreen(), { wrapper });
    expect(result.current.camera.initialCamera).toBeNull();
    env.lastKnown = { origin: null, settled: true };
    rerender();
    expect(result.current.camera.initialCamera?.zoom).toBeLessThan(NEAR_ZOOM);
  });

  it('dates the offline pill from when the copy on screen was fetched, not built', () => {
    env.offline = true;
    const fetchedAt = Date.now() - 60_000;
    const generatedAt = new Date(fetchedAt - 10 * 60_000).toISOString();
    env.snapshot = {
      ...env.snapshot,
      snapshot: { ...readySnapshot(gyms), generatedAt },
      status: 'ready',
      updatedAt: fetchedAt,
    };
    const { result } = renderHook(() => useGymMapScreen(), { wrapper });
    const time = formatCachedAt(new Date(fetchedAt).toISOString(), 'en-GB');
    expect(time).not.toBe(formatCachedAt(generatedAt, 'en-GB'));
    expect(result.current.state.notice?.title).toEqual({ key: 'state.offlineCached', params: { time } });
  });
});

describe('useGymMapScreen search state', () => {
  it('keeps "No gym or town" after Enter closes the keyboard', () => {
    env.snapshot = { ...env.snapshot, snapshot: readySnapshot([finderGym('summit', 51.505, -0.12)]), status: 'ready' };
    const { result } = renderHook(() => useGymMapScreen(), { wrapper });
    act(() => {
      result.current.search.setFocused(true);
      result.current.search.onChangeText('xyzzy');
    });
    expect(result.current.state.key).toBe('noMatch');
    // Search on the keyboard submits and blurs the field.
    act(() => {
      result.current.search.onSubmit();
      result.current.search.setFocused(false);
    });
    expect(result.current.state.key).toBe('noMatch');
    expect(result.current.rows).toEqual([]);
  });

  it('keeps "Couldn\'t search towns" and its Retry after Enter closes the keyboard', () => {
    env.snapshot = { ...env.snapshot, snapshot: readySnapshot([finderGym('summit', 51.505, -0.12)]), status: 'ready' };
    env.places = { canSearch: true, lookup: { status: 'error' } };
    const { result } = renderHook(() => useGymMapScreen(), { wrapper });
    act(() => {
      result.current.search.setFocused(true);
      result.current.search.onChangeText('xyzzy');
    });
    expect(result.current.state.key).toBe('townsUnavailable');
    act(() => {
      result.current.search.onSubmit();
      result.current.search.setFocused(false);
    });
    expect(result.current.state.key).toBe('townsUnavailable');
    expect(result.current.state.actions).toEqual(['retrySearch']);
  });
});

describe('useGymMapScreen picks (verdict §10.1)', () => {
  const gyms = [finderGym('summit', 51.505, -0.12), finderGym('crag', 51.49, -0.1)];

  function openAtPeek() {
    env.snapshot = { ...env.snapshot, snapshot: readySnapshot(gyms), status: 'ready' };
    const { result } = renderHook(() => useGymMapScreen(), { wrapper });
    const setCamera = vi.fn();
    const ensureVisible = vi.fn();
    const snapTo = vi.fn();
    result.current.camera.canvasRef.current = { setCamera };
    result.current.panelRef.current = { snapTo, ensureVisible, scrollToTop: vi.fn() };
    act(() => result.current.setDetent('low'));
    return { result, setCamera, ensureVisible, snapTo };
  }

  it('raises the panel on a pin tap at peek and aims above the half panel', () => {
    const { result, setCamera, ensureVisible } = openAtPeek();
    const pin = result.current.markers.find((marker) => marker.kind !== 'cluster' && marker.id.includes('summit'));
    expect(pin).toBeDefined();
    act(() => result.current.onPinPress(pin?.id ?? ''));
    expect(ensureVisible).toHaveBeenCalledTimes(1);
    const zoom = setCamera.mock.calls[0]?.[0].zoom as number;
    const half = cameraCenterFor(
      gyms[0],
      zoom,
      mapInsetsForPanel('medium', { safeTop: SAFE_TOP, windowHeight: WINDOW.height }),
    );
    const peek = cameraCenterFor(
      gyms[0],
      zoom,
      mapInsetsForPanel('low', { safeTop: SAFE_TOP, windowHeight: WINDOW.height }),
    );
    expect(setCamera).toHaveBeenCalledWith({ latitude: half.lat, longitude: half.lng, zoom });
    expect(half.lat).not.toBeCloseTo(peek.lat, 4);
  });

  it('raises the panel for typing and goes back to half after a pick from peek', () => {
    const { result, setCamera, snapTo } = openAtPeek();
    act(() => result.current.onSearchFocus(true));
    expect(snapTo).toHaveBeenLastCalledWith('high');
    act(() => result.current.setDetent('high'));
    act(() => result.current.search.openGym(gyms[0]));
    expect(snapTo).toHaveBeenLastCalledWith('medium');
    const zoom = setCamera.mock.calls[0]?.[0].zoom as number;
    const half = cameraCenterFor(
      gyms[0],
      zoom,
      mapInsetsForPanel('medium', { safeTop: SAFE_TOP, windowHeight: WINDOW.height }),
    );
    expect(setCamera).toHaveBeenCalledWith({ latitude: half.lat, longitude: half.lng, zoom });
  });

  it('keeps a full panel full after a search pick, and a half one half', () => {
    const { result, snapTo } = openAtPeek();
    for (const before of ['high', 'medium'] as const) {
      act(() => result.current.setDetent(before));
      act(() => result.current.onSearchFocus(true));
      act(() => result.current.setDetent('high'));
      act(() => result.current.search.openGym(gyms[1]));
      expect(snapTo).toHaveBeenLastCalledWith(before);
      act(() => result.current.search.setFocused(false));
    }
  });

  it('never moves the panel on a row tap, and aims for the height it has', () => {
    const { result, setCamera, ensureVisible } = openAtPeek();
    act(() => result.current.onPressRow('summit'));
    expect(ensureVisible).not.toHaveBeenCalled();
    const zoom = setCamera.mock.calls[0]?.[0].zoom as number;
    const peek = cameraCenterFor(
      gyms[0],
      zoom,
      mapInsetsForPanel('low', { safeTop: SAFE_TOP, windowHeight: WINDOW.height }),
    );
    expect(setCamera).toHaveBeenCalledWith({ latitude: peek.lat, longitude: peek.lng, zoom });
  });
});

describe('useGymMapScreen cluster taps (Codex on #8991)', () => {
  function open(gyms: FinderGym[], settle?: Parameters<GymMapScreenModel['camera']['onSettle']>[0]) {
    env.snapshot = { ...env.snapshot, snapshot: readySnapshot(gyms), status: 'ready' };
    const { result } = renderHook(() => useGymMapScreen(), { wrapper });
    if (settle) {
      act(() => result.current.camera.onSettle(settle));
    }
    const setCamera = vi.fn();
    const ensureVisible = vi.fn();
    result.current.camera.canvasRef.current = { setCamera };
    result.current.panelRef.current = { snapTo: vi.fn(), ensureVisible, scrollToTop: vi.fn() };
    const cluster = result.current.markers.find(
      (marker): marker is ClusterMarker<FinderGym> => marker.kind === 'cluster',
    );
    if (!cluster) {
      throw new Error('expected a cluster');
    }
    return { result, setCamera, ensureVisible, cluster };
  }

  it('offsets a cluster fly for the panel once', () => {
    const { result, setCamera, cluster } = open([finderGym('a', 51.5, -0.12), finderGym('b', 51.5, -0.119)]);
    expect(cluster.sameSpot).toBe(false);
    act(() => result.current.onPinPress(cluster.id));
    const zoom = setCamera.mock.calls[0]?.[0].zoom as number;
    const insets = mapInsetsForPanel('medium', { safeTop: SAFE_TOP, windowHeight: WINDOW.height });
    const once = cameraCenterFor(boundsMiddle(cluster.bounds), zoom, insets);
    expect(setCamera).toHaveBeenCalledWith({ latitude: once.lat, longitude: once.lng, zoom });
    const twice = cameraCenterFor(once, zoom, insets);
    expect(twice.lat).not.toBeCloseTo(once.lat, 4);
  });

  it('lists the gyms of a same-spot cluster, even zoomed out, until closed', () => {
    const shared = [finderGym('upstairs', 51.51, -0.1), finderGym('downstairs', 51.51, -0.1)];
    const europe = { center: { lat: 48, lng: 2 }, zoom: 4, bounds: { north: 62, south: 32, east: 25, west: -20 } };
    const { result, ensureVisible, cluster } = open([...shared, finderGym('madrid', 40.42, -3.7)], europe);
    expect(cluster.sameSpot).toBe(true);
    expect(result.current.state.key).toBe('zoomedOut');
    const areaRows = result.current.rows;
    expect(areaRows).toEqual([]);
    act(() => result.current.onPinPress(cluster.id));
    expect(ensureVisible).toHaveBeenCalledTimes(1);
    expect(result.current.sameSpotCount).toBe(2);
    expect(result.current.rows.map((row) => row.key).sort()).toEqual(['downstairs', 'upstairs']);
    act(() => result.current.closeSameSpot());
    expect(result.current.sameSpotCount).toBeNull();
    expect(result.current.rows).toEqual(areaRows);
  });

  it('leaves a same-spot list for a search pick', () => {
    const shared = [finderGym('upstairs', 51.51, -0.1), finderGym('downstairs', 51.51, -0.1)];
    const madrid = finderGym('madrid', 40.42, -3.7);
    const europe = { center: { lat: 48, lng: 2 }, zoom: 4, bounds: { north: 62, south: 32, east: 25, west: -20 } };
    const { result, cluster } = open([...shared, madrid], europe);
    act(() => result.current.onPinPress(cluster.id));
    expect(result.current.sameSpotCount).toBe(2);
    act(() => result.current.search.openGym(madrid));
    expect(result.current.sameSpotCount).toBeNull();
    expect(result.current.selectedSlug).toBe('madrid');
  });

  it('leaves a same-spot list for a town pick', () => {
    const shared = [finderGym('upstairs', 51.51, -0.1), finderGym('downstairs', 51.51, -0.1)];
    const europe = { center: { lat: 48, lng: 2 }, zoom: 4, bounds: { north: 62, south: 32, east: 25, west: -20 } };
    const { result, cluster, setCamera } = open([...shared, finderGym('madrid', 40.42, -3.7)], europe);
    act(() => result.current.onPinPress(cluster.id));
    expect(result.current.sameSpotCount).toBe(2);
    act(() => result.current.search.openRecent({ kind: 'place', label: 'Madrid', lat: 40.42, lng: -3.7 }));
    expect(result.current.sameSpotCount).toBeNull();
    expect(result.current.selectedSlug).toBeNull();
    expect(setCamera).toHaveBeenLastCalledWith(expect.objectContaining({ zoom: NEAR_ZOOM }));
  });
});

describe('useGymMapScreen keeps the place the climber asked for (Codex on #8991)', () => {
  const gyms = [finderGym('summit', 51.505, -0.12), finderGym('edinburgh', 55.95, -3.19)];
  const MANCHESTER_RECENT = { kind: 'place', label: 'Manchester', lat: 53.48, lng: -2.24 } as const;

  function openWithoutLocation(snapshot: DecodedGymSnapshot | null) {
    env.coords = null;
    env.snapshot = { ...env.snapshot, snapshot, status: snapshot ? 'ready' : 'pending' };
    const hook = renderHook(() => useGymMapScreen(), { wrapper });
    const setCamera = vi.fn();
    hook.result.current.camera.canvasRef.current = { setCamera };
    return { ...hook, setCamera };
  }

  it('stays on a searched town when the first location fix lands after it', () => {
    const { result, rerender, setCamera } = openWithoutLocation(readySnapshot(gyms));
    act(() => result.current.search.openRecent(MANCHESTER_RECENT));
    const picked = result.current.camera.viewport.center;
    setCamera.mockClear();
    env.coords = LONDON;
    rerender();
    expect(setCamera).not.toHaveBeenCalled();
    expect(result.current.camera.viewport.center).toEqual(picked);
  });

  it('stays on a searched town when the first snapshot lands after it', () => {
    const { result, rerender, setCamera } = openWithoutLocation(null);
    act(() => result.current.search.openRecent(MANCHESTER_RECENT));
    const picked = result.current.camera.viewport.center;
    setCamera.mockClear();
    env.snapshot = { ...env.snapshot, snapshot: readySnapshot(gyms), status: 'ready' };
    rerender();
    expect(setCamera).not.toHaveBeenCalled();
    expect(result.current.camera.viewport.center).toEqual(picked);
  });

  it('opens on a town picked before the map could open', () => {
    env.lastKnown = { origin: null, settled: false };
    const { result, rerender } = openWithoutLocation(readySnapshot(gyms));
    expect(result.current.camera.initialCamera).toBeNull();
    act(() => result.current.search.openRecent(MANCHESTER_RECENT));
    const picked = result.current.camera.viewport;
    env.lastKnown = { origin: null, settled: true };
    rerender();
    expect(result.current.camera.initialCamera).toEqual({
      latitude: picked.center.lat,
      longitude: picked.center.lng,
      zoom: picked.zoom,
    });
  });

  it('still flies to you on ⌖ after a pick', () => {
    const { result, rerender, setCamera } = openWithoutLocation(readySnapshot(gyms));
    act(() => result.current.search.openRecent(MANCHESTER_RECENT));
    env.coords = LONDON;
    rerender();
    setCamera.mockClear();
    act(() => result.current.onLocate());
    const zoom = setCamera.mock.calls[0]?.[0].zoom as number;
    const you = cameraCenterFor(
      { lat: LONDON.latitude, lng: LONDON.longitude },
      zoom,
      mapInsetsForPanel('medium', { safeTop: SAFE_TOP, windowHeight: WINDOW.height }),
    );
    expect(zoom).toBeGreaterThanOrEqual(NEAR_ZOOM);
    expect(setCamera).toHaveBeenCalledWith({ latitude: you.lat, longitude: you.lng, zoom });
  });
});
