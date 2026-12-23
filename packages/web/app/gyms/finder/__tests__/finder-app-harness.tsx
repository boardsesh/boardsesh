// FinderApp under test: one set of stand-ins for its I/O (the map, the
// snapshot, the town lookup, your gyms, recents, the camera) and the helpers
// that drive it, shared by the finder-app test files. Import it before
// anything that loads the finder.
import { afterEach, beforeEach, vi } from 'vite-plus/test';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type {
  ClusterMarker,
  DecodedGymSnapshot,
  FinderGym,
  GymCardDetail,
  GymFinderFilter,
  OwnGym,
  PlacesStatus,
} from '@boardsesh/gym-finder';
import type { PlaceSuggestion } from '@boardsesh/shared-schema';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';
import type { GymFinderRecent } from '@/app/lib/gym-finder-recents-db';
import type { MapView } from '../finder-map';
import { finderBoard, finderGym } from './finder-fixtures';

export const NEAR = finderGym('near-wall', { name: 'Near Wall', lat: 51.51, lng: -0.12 });
export const FAR = finderGym('far-wall', { name: 'Far Wall', lat: 51.56, lng: -0.05 });
export const TENSION = finderGym('tension-wall', {
  name: 'Tension Wall',
  lat: 51.53,
  lng: -0.1,
  boards: [finderBoard('tension')],
});
const SNAPSHOT: DecodedGymSnapshot = {
  generatedAt: '2026-12-01T00:00:00.000Z',
  gyms: [NEAR, TENSION, FAR],
  bySlug: new Map([NEAR, TENSION, FAR].map((gym) => [gym.slug, gym])),
  dropped: { rows: 0, boards: 0 },
};
/** The town lookup for whatever is typed: answered (`ready`) unless a test holds it. */
export const towns: { status: PlacesStatus; places: PlaceSuggestion[] } = { status: 'ready', places: [] };
export const BRISTOL: PlaceSuggestion = {
  id: 7,
  name: 'Bristol',
  region: 'England',
  country: 'United Kingdom',
  countryCode: 'GB',
  latitude: 51.4545,
  longitude: -2.5879,
};
export const MY_GARAGE: OwnGym = {
  slug: 'my-garage',
  name: 'My Garage',
  latitude: 51.52,
  longitude: -0.11,
  address: null,
  // Public and listed, but a one-board climber listing: the public map hides it as a home wall.
  isPublic: true,
  isListed: true,
  listingState: 'CLIMBER_LISTED',
  boardCount: 1,
  boardTypes: ['kilter'],
};
const mocks = vi.hoisted(() => ({
  ownGyms: [] as OwnGym[],
  recents: [] as GymFinderRecent[],
  recordSearchRecent: vi.fn(),
  locate: vi.fn(),
  push: vi.fn(),
  /** What the map was last handed, so a test can tap a cluster. */
  onClusterSelect: null as ((cluster: ClusterMarker<FinderGym>) => void) | null,
  /** The gyms a tapped cluster turns out to share one spot, or null to zoom into it. */
  spotMembers: null as FinderGym[] | null,
  /** The snapshot download: ready unless a test fails it. */
  snapshotFailed: false,
  /** The map's settled view, if a test moves it. */
  view: null as MapView | null,
  showPlace: vi.fn(),
  /** A gym pick from a row: the camera hook claims the view and flies there. */
  showGym: vi.fn(),
  /** What the place card's gym read returned, or null while it loads. */
  cardDetail: null as GymCardDetail | null,
}));
const LONDON_VIEW: MapView = {
  center: { lat: 51.51, lng: -0.12 },
  zoom: 11,
  bounds: { north: 51.7, south: 51.3, east: 0.2, west: -0.5 },
};

vi.mock('react-i18next', () => ({
  useTranslation: (namespace?: string) => ({
    t: (key: string, options?: Record<string, unknown>) => tFromCatalog(namespace, key, options),
    i18n: { language: 'en-US' },
  }),
}));
vi.mock('@/app/components/site-chrome/site-footer', () => ({ default: () => null }));
vi.mock('@/app/lib/i18n/use-locale-router', () => ({ useLocaleRouter: () => ({ push: mocks.push }) }));
// Leaflet, the network and geolocation stay out: this is the panel's logic.
vi.mock('../finder-map', () => ({
  default: ({ onClusterSelect }: { onClusterSelect: (cluster: ClusterMarker<FinderGym>) => void }) => {
    mocks.onClusterSelect = onClusterSelect;
    return null;
  },
}));
vi.mock('../use-gym-snapshot', () => ({
  useGymSnapshot: () =>
    mocks.snapshotFailed
      ? { status: 'error', snapshot: null, retry: () => {} }
      : { status: 'ready', snapshot: SNAPSHOT, retry: () => {} },
  useOnline: () => true,
}));
vi.mock('../use-place-search', () => ({
  usePlaceSearch: (query: string) =>
    query.trim() ? { places: towns.places, status: towns.status } : { places: [], status: 'idle' },
}));
vi.mock('../use-own-gyms', () => ({ useOwnGyms: () => mocks.ownGyms }));
vi.mock('../use-search-recents', () => ({
  useSearchRecents: () => mocks.recents,
  recordSearchRecent: mocks.recordSearchRecent,
}));
vi.mock('../use-gym-card', () => ({
  useGymCard: () => ({ detail: mocks.cardDetail, boards: null, boardsStatus: 'loading' }),
}));
vi.mock('../use-finder-camera', () => ({
  useFinderCamera: () => ({
    initialCamera: { center: LONDON_VIEW.center, zoom: 11 },
    view: mocks.view ?? LONDON_VIEW,
    onViewSettled: () => {},
    userLocation: null,
    permission: 'undetermined',
    locateTapped: false,
    locate: mocks.locate,
    allowLocation: () => {},
    showGym: mocks.showGym,
    showPlace: mocks.showPlace,
    claimView: () => {},
    expandCluster: () => mocks.spotMembers,
  }),
}));
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    disconnect() {}
  },
);

const { default: FinderApp } = await import('../finder-app');
export const { ENTER_WAIT_MS } = await import('../use-enter-wait');

export const TITLES = {
  all: 'Climbing gyms with training boards',
  kilter: 'Gyms with a Kilter board',
  moonboard: 'Gyms with a MoonBoard',
  tension: 'Gyms with a Tension board',
};
const LEADS = { all: 'All gyms.', kilter: 'Kilter gyms.', moonboard: 'MoonBoard gyms.', tension: 'Tension gyms.' };

let queryClient = new QueryClient();

type AppOptions = {
  facet?: 'all' | 'kilter';
  serverQuery?: string;
  /** The URL's filter; the facet's own board when unset (`?boardType=` on `/gyms` sets it apart). */
  initialFilter?: GymFinderFilter;
  viewerState?: 'signed-in' | 'signed-out';
};

export const app = ({
  facet = 'all',
  serverQuery = '',
  initialFilter,
  viewerState = 'signed-out',
}: AppOptions = {}) => (
  <QueryClientProvider client={queryClient}>
    <FinderApp
      facet={facet}
      locale="en-US"
      viewerState={viewerState}
      searchedPlace={null}
      serverQuery={serverQuery}
      initialFilter={initialFilter ?? (facet === 'all' ? {} : { boardTypes: [facet] })}
      titles={TITLES}
      leads={LEADS}
      chipsLabel="Board"
      visibilityFlags={{}}
    >
      <p>Server sections</p>
    </FinderApp>
  </QueryClientProvider>
);

export function renderApp(options: AppOptions = {}) {
  render(app(options));
  return screen.getByRole('searchbox', { name: 'Search gyms or towns' });
}

/** The town lookup answers: the app renders again with its new status. */
export function townsAnswer(status: PlacesStatus, rerender: (ui: React.ReactElement) => void) {
  towns.status = status;
  rerender(app());
}

export const heading = () => screen.getByRole('heading', { level: 1 }).textContent;
export const serverSections = () => screen.getByText('Server sections');
export const chip = (name: string) => screen.getByRole('button', { name });

export const cardFor = (name: string) => screen.queryByRole('heading', { level: 2, name });

/** Search for a gym and open it with Enter, as a keyboard visitor does. */
export function openWithEnter(field: HTMLElement, query: string) {
  fireEvent.change(field, { target: { value: query } });
  fireEvent.keyDown(field, { key: 'Enter' });
}

beforeEach(() => {
  queryClient = new QueryClient();
  mocks.ownGyms = [];
  mocks.recents = [];
  mocks.recordSearchRecent.mockReset();
  mocks.locate.mockReset();
  mocks.push.mockReset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
  towns.status = 'ready';
  towns.places = [];
  mocks.snapshotFailed = false;
  mocks.view = null;
  mocks.showPlace.mockReset();
  mocks.showGym.mockReset();
  mocks.cardDetail = null;
  vi.useRealTimers();
});

export { mocks };
