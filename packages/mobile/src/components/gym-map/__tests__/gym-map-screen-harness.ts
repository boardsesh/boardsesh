// The full-screen gym map's screen hook, under test: one set of stand-ins for
// its I/O (location, snapshot, connectivity, the fallback read, the search's
// towns), shared by the screen hook's test files. Import it before the hook.
import { beforeEach, vi } from 'vitest';
import { createElement, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { DecodedGymSnapshot, FinderGym } from '@boardsesh/gym-finder';
import type { GymFinderGym } from '@boardsesh/graphql/operations';

export const WINDOW = { width: 402, height: 874 };
export const SAFE_TOP = 62;
export const LONDON = { latitude: 51.5, longitude: -0.12 };

// Read by the mocks below when the hook first loads, so after this module has run.
export const env = {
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
  route: {} as Record<string, string | string[]>,
  listings: { data: undefined as { gyms: GymFinderGym[]; totalCount: number } | undefined, names: [] as string[] },
  openGymPage: vi.fn(),
};

vi.mock('react-native', () => ({ useWindowDimensions: () => WINDOW, Platform: { OS: 'ios' } }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: SAFE_TOP, bottom: 34 }) }));
vi.mock('expo-localization', () => ({ getLocales: () => [{ regionCode: 'GB' }] }));
vi.mock('expo-router', () => ({ useLocalSearchParams: () => env.route }));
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
  useGymFinderGyms: (coords: { latitude: number; longitude: number } | null, filter?: { name?: string }) => {
    // "Search all listings" asks by name, and only once it is open.
    if (filter && 'name' in filter) {
      if (filter.name) {
        env.listings.names.push(filter.name);
      }
      const data = filter.name ? env.listings.data : undefined;
      return { data, isError: false, isPlaceholderData: false, refetch: vi.fn() };
    }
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
vi.mock('../../gym-directory/use-gym-finder-picks', () => ({
  useGymFinderPicks: () => ({ openGymPage: env.openGymPage }),
}));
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

export function wrapper({ children }: { children: ReactNode }) {
  return createElement(QueryClientProvider, { client: new QueryClient() }, children);
}

export function searchGym(index: number): GymFinderGym {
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

export function finderGym(slug: string, lat: number, lng: number): FinderGym {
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

export function readySnapshot(gyms: FinderGym[]): DecodedGymSnapshot {
  return {
    generatedAt: '2026-12-22T10:00:00Z',
    gyms,
    bySlug: new Map(gyms.map((gym) => [gym.slug, gym])),
    dropped: { rows: 0, boards: 0 },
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
  env.route = {};
  env.listings = { data: undefined, names: [] };
  env.openGymPage.mockClear();
});
