import { describe, it, expect, vi, beforeEach } from 'vite-plus/test';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import type { GymDirectoryCard } from '@boardsesh/graphql/operations';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';
import { parseDirectoryQuery } from '../directory-facets';
import GymDirectoryClaimLink from '../gym-directory-claim-link';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

vi.mock('@/app/components/i18n/locale-link', () => ({
  default: React.forwardRef<HTMLAnchorElement, React.ComponentProps<'a'>>(function Link(props, ref) {
    return <a ref={ref} {...props} />;
  }),
}));

vi.mock('react-i18next', () => ({
  useTranslation: (ns?: string) => ({
    t: (key: string, options?: Record<string, unknown>) => tFromCatalog(ns, key, options),
    i18n: { language: 'en-US' },
  }),
  Trans: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));

const geolocation = vi.hoisted(() => ({
  useGeolocation: vi.fn(),
  requestPermission: vi.fn(),
}));
vi.mock('@/app/hooks/use-geolocation', () => ({ useGeolocation: geolocation.useGeolocation }));

const reactQuery = vi.hoisted(() => ({ useQuery: vi.fn() }));
vi.mock('@tanstack/react-query', () => ({ useQuery: reactQuery.useQuery }));

const graphql = vi.hoisted(() => ({ request: vi.fn(), createGraphQLHttpClient: vi.fn() }));
vi.mock('@/app/lib/graphql/client', () => ({ createGraphQLHttpClient: graphql.createGraphQLHttpClient }));

const analytics = vi.hoisted(() => ({ trackGymFunnelEvent: vi.fn() }));
vi.mock('@/app/lib/gym-funnel-analytics', () => ({
  trackGymFunnelEvent: analytics.trackGymFunnelEvent,
  viewerStateFrom: (isAuthenticated: boolean) => (isAuthenticated ? 'signed-in' : 'signed-out'),
}));

// The map is covered by its own file; here it only has to not pull leaflet in.
vi.mock('../gym-directory-map', () => ({
  default: ({ pins }: { pins: unknown[] }) => <div data-testid="map-stub" data-pins={pins.length} />,
}));

const GymDirectoryNearMe = (await import('../gym-directory-near-me')).default;

type QueryOptions = {
  queryKey: unknown[];
  queryFn: () => Promise<unknown>;
  enabled: boolean;
};

type QueryResult = {
  data?: { gyms: GymDirectoryCard[]; totalCount: number };
  isPending: boolean;
  isError: boolean;
};

let queryResult: QueryResult;
let lastQueryOptions: QueryOptions | null = null;
const scrollIntoView = vi.fn();

function gym(overrides: Partial<GymDirectoryCard> = {}): GymDirectoryCard {
  return {
    uuid: 'gym-1',
    slug: 'boulderwelt',
    name: 'Boulderwelt',
    address: null,
    latitude: 51.4,
    longitude: -2.5,
    isClaimed: true,
    listingState: 'RUN_BY_GYM',
    boardSummaries: [],
    ...overrides,
  };
}

function setGeolocation(state: {
  coordinates?: { latitude: number; longitude: number; accuracy: number } | null;
  error?: { code?: number } | null;
  loading?: boolean;
}) {
  geolocation.useGeolocation.mockReturnValue({
    coordinates: state.coordinates ?? null,
    error: state.error ?? null,
    loading: state.loading ?? false,
    permissionState: null,
    requestPermission: geolocation.requestPermission,
    refresh: vi.fn(),
  });
}

// The browser's own language picks miles or km, so tests pin it.
const setBrowserLanguage = (tag: string) =>
  Object.defineProperty(navigator, 'languages', { value: [tag], configurable: true });

function renderNearMe(searchQuery = '') {
  return render(
    <GymDirectoryNearMe boardFilter={{ boardTypes: ['kilter'] }} searchQuery={searchQuery} locale="fr" browsePins={[]}>
      <div data-testid="browse-list">Every gym</div>
    </GymDirectoryNearMe>,
  );
}

/**
 * jsdom ships no `navigator.geolocation`, so without this every test would sit
 * in the `unsupported` fallback with the button disabled — i.e. exactly the
 * branch the one test below wants, and none of the others.
 */
function defineGeolocationSupport(supported: boolean) {
  if (supported) {
    Object.defineProperty(navigator, 'geolocation', {
      value: { getCurrentPosition: vi.fn() },
      configurable: true,
    });
  } else {
    Reflect.deleteProperty(navigator, 'geolocation');
  }
}

beforeEach(() => {
  setBrowserLanguage('fr-FR');
  HTMLElement.prototype.scrollIntoView = scrollIntoView;
  scrollIntoView.mockReset();
  window.history.replaceState({}, '', '/gyms');
  defineGeolocationSupport(true);
  analytics.trackGymFunnelEvent.mockReset();
  geolocation.requestPermission.mockReset();
  graphql.request.mockReset().mockResolvedValue({ searchGyms: { gyms: [], totalCount: 0 } });
  graphql.createGraphQLHttpClient.mockReset().mockReturnValue({ request: graphql.request });
  setGeolocation({});
  queryResult = { data: undefined, isPending: true, isError: false };
  lastQueryOptions = null;
  reactQuery.useQuery.mockReset().mockImplementation((options: QueryOptions) => {
    lastQueryOptions = options;
    return queryResult;
  });
});

describe('browse mode', () => {
  it('points the closing claim link at the single rendered search anchor', () => {
    render(
      <>
        <GymDirectoryNearMe
          searchForm={{ facet: 'all', query: parseDirectoryQuery('all', {}) }}
          boardFilter={{ boardTypes: [] }}
          searchQuery=""
          locale="fr"
          browsePins={[]}
        >
          <div>Gym results</div>
        </GymDirectoryNearMe>
        <GymDirectoryClaimLink viewerState="signed-out" href="/gyms?claim=1#gym-directory-search" />
      </>,
    );
    const href = screen.getByRole('link', { name: tFromCatalog('gyms', 'claim.action') }).getAttribute('href');
    const fragment = href?.slice(href.indexOf('#'));
    if (!fragment?.startsWith('#')) {
      throw new Error('Missing in-page claim destination');
    }
    const anchors = document.querySelectorAll(fragment);
    expect(anchors).toHaveLength(1);
    expect(anchors[0]?.contains(screen.getByRole('combobox'))).toBe(true);
  });

  it('uses server-rendered place results and radius links without requesting device location', () => {
    render(
      <GymDirectoryNearMe
        boardFilter={{ boardTypes: ['kilter'] }}
        searchQuery=""
        locale="fr"
        browsePins={[]}
        selectedArea={{
          facet: 'kilter',
          query: parseDirectoryQuery('kilter', { place: 'Sydney', lat: '-33.86', lng: '151.2', radius: '50' }),
        }}
      >
        <div data-testid="city-results">Sydney gyms</div>
      </GymDirectoryNearMe>,
    );
    expect(screen.getByTestId('city-results')).toBeTruthy();
    expect(screen.getByText('Gyms within 50 km of Sydney')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Clear place' }).getAttribute('href')).toBe('/gyms/kilter');
    expect(screen.getByRole('link', { name: '100 km' }).getAttribute('href')).toBe(
      '/gyms/kilter?place=Sydney&lat=-33.86&lng=151.2&radius=100',
    );
    // These are links, so the selected radius is aria-current (never aria-pressed,
    // a button-only state) and shows the check, the non-colour cue for its tonal
    // ground; the others show neither.
    const selectedRadius = screen.getByRole('link', { name: '50 km' });
    expect(selectedRadius.getAttribute('aria-current')).toBe('true');
    expect(selectedRadius.hasAttribute('aria-pressed')).toBe(false);
    expect(selectedRadius.querySelector('[data-selected-check]')?.getAttribute('aria-hidden')).toBe('true');
    const otherRadius = screen.getByRole('link', { name: '100 km' });
    expect(otherRadius.hasAttribute('aria-current')).toBe(false);
    expect(otherRadius.hasAttribute('aria-pressed')).toBe(false);
    expect(otherRadius.querySelector('[data-selected-check]')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Use my location' })).toBeNull();
    expect(lastQueryOptions?.enabled).toBe(false);
    expect(geolocation.requestPermission).not.toHaveBeenCalled();
  });
  it('keeps the radius as pressed toggle buttons, with the check on the default, once near me is on', () => {
    renderNearMe();
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));
    const selectedRadius = screen.getByRole('button', { name: '25 km' });
    expect(selectedRadius.getAttribute('aria-pressed')).toBe('true');
    expect(selectedRadius.querySelector('[data-selected-check]')).not.toBeNull();
    const otherRadius = screen.getByRole('button', { name: '50 km' });
    expect(otherRadius.getAttribute('aria-pressed')).toBe('false');
    expect(otherRadius.querySelector('[data-selected-check]')).toBeNull();
  });

  it('renders the server list untouched and no near-me notice', () => {
    renderNearMe();

    expect(screen.getByTestId('browse-list')).toBeTruthy();
    expect(screen.queryByText(/dropped a map pin/)).toBeNull();
    expect(screen.queryByText('Within')).toBeNull();
    expect(screen.getByRole('button', { name: 'Use my location' })).toBeTruthy();
  });

  it('never runs the proximity query until somebody opts in', () => {
    renderNearMe();
    expect(lastQueryOptions?.enabled).toBe(false);
  });

  it('labels the radius in miles for a US locale, keeping kilometres on the wire', () => {
    setBrowserLanguage('en-US');
    render(
      <GymDirectoryNearMe boardFilter={{ boardTypes: ['kilter'] }} searchQuery="" locale="en-US" browsePins={[]}>
        <div>Every gym</div>
      </GymDirectoryNearMe>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));
    expect(screen.getByRole('button', { name: '16 mi' }).getAttribute('aria-pressed')).toBe('true');
    expect(lastQueryOptions?.queryKey.at(-1)).toBe(25);
  });

  it('reveals the map only after an explicit open, preserving history scroll positions', async () => {
    window.history.replaceState({}, '', '/gyms?view=map');
    renderNearMe();
    await screen.findByRole('button', { name: 'Hide map' });
    expect(scrollIntoView).not.toHaveBeenCalled();

    window.history.replaceState({}, '', '/gyms');
    fireEvent(window, new PopStateEvent('popstate'));
    fireEvent.click(await screen.findByRole('button', { name: 'Show map' }));
    expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'start', inline: 'nearest', behavior: 'auto' });
    expect(scrollIntoView.mock.contexts[0]).toBe(screen.getByTestId('map-stub').parentElement);

    fireEvent.click(screen.getByRole('button', { name: 'Hide map' }));
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    window.history.replaceState({}, '', '/gyms?view=map');
    fireEvent(window, new PopStateEvent('popstate'));
    await screen.findByRole('button', { name: 'Hide map' });
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it('offers a map toggle for the narrow layout, with no matchMedia read', () => {
    renderNearMe();
    // The toggle is in the DOM at every width and CSS hides it at 960px and
    // up, where the map is the wireframe's sticky second column and renders
    // with the page. Nothing here asks the window how wide it is.
    expect(screen.getByRole('button', { name: 'Show map' })).toBeTruthy();
  });
});

describe('permission denied', () => {
  beforeEach(() => {
    setGeolocation({ error: { code: 1 } });
  });

  it('asks the browser once and degrades to a text-search hint', async () => {
    renderNearMe();
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));

    expect(geolocation.requestPermission).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByText(/keeping your location to itself/)).toBeTruthy());
  });

  it('leaves the full list on the page — nothing is unreachable without location', () => {
    renderNearMe();
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));

    expect(screen.getByTestId('browse-list')).toBeTruthy();
    // And the control offers the retry again rather than a "show all" for a
    // near-me list that never rendered.
    expect(screen.getByRole('button', { name: 'Use my location' })).toBeTruthy();
    expect(lastQueryOptions?.enabled).toBe(false);
  });

  it('fires no search event for a denial', () => {
    renderNearMe();
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));
    expect(analytics.trackGymFunnelEvent).not.toHaveBeenCalled();
  });
});

describe('no geolocation API at all', () => {
  it('shows the text-search hint unprompted, because the button is unusable', async () => {
    setGeolocation({});
    defineGeolocationSupport(false);

    renderNearMe();

    await waitFor(() => expect(screen.getByText(/browser doesn't do location/)).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Use my location' }).hasAttribute('disabled')).toBe(true);
  });
});

describe('near-me results', () => {
  it('keeps Quantum out of fresh location results until the rollout is enabled', () => {
    queryResult = {
      data: {
        gyms: [
          gym({
            boardSummaries: [
              { boardType: 'quantum', angle: 40 },
              { boardType: 'kilter', angle: 40 },
            ],
          }),
        ],
        totalCount: 1,
      },
      isPending: false,
      isError: false,
    };
    const { rerender } = renderNearMe();
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));
    expect(screen.queryByText(/Quantum Board/)).toBeNull();
    expect(screen.getByText(/Kilter/)).toBeTruthy();
    rerender(
      <GymDirectoryNearMe
        boardFilter={{}}
        searchQuery=""
        locale="fr"
        browsePins={[]}
        visibilityFlags={{ 'quantum-board': true }}
      >
        <div />
      </GymDirectoryNearMe>,
    );
    expect(screen.getByText(/Quantum Board/)).toBeTruthy();
    expect(queryResult.data?.gyms[0].boardSummaries).toHaveLength(2);
  });

  beforeEach(() => {
    setGeolocation({ coordinates: { latitude: 51.4545092, longitude: -2.5879431, accuracy: 10 } });
    queryResult = {
      data: { gyms: [gym(), gym({ uuid: 'gym-2', slug: 'redpoint', name: 'Redpoint' })], totalCount: 2 },
      isPending: false,
      isError: false,
    };
  });

  it('replaces the browse list, states the radius and says what it is hiding', () => {
    renderNearMe();
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));

    expect(screen.queryByTestId('browse-list')).toBeNull();
    expect(screen.getByText('2 gyms within 25 km')).toBeTruthy();
    expect(screen.queryByText(/dropped a map pin/)).toBeNull();
    expect(screen.getByRole('link', { name: 'Redpoint' })).toBeTruthy();
  });

  it('puts the whole list back in one tap', () => {
    renderNearMe();
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show all gyms' }));

    expect(screen.getByTestId('browse-list')).toBeTruthy();
    expect(screen.queryByText(/dropped a map pin/)).toBeNull();
  });

  it('reports the search as Gym Directory Searched with hasGeo and no coordinates', () => {
    renderNearMe();
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));

    expect(analytics.trackGymFunnelEvent).toHaveBeenCalledTimes(1);
    const event = analytics.trackGymFunnelEvent.mock.calls[0][0];
    expect(event.name).toBe('Gym Directory Searched');
    expect(event.properties.hasGeo).toBe(true);
    expect(event.properties.boardTypes).toBe('kilter');
    expect(event.properties.resultsCount).toBe(2);

    // The same rule the contract's own test enforces, asserted at the call
    // site that actually has coordinates in scope.
    const serialised = JSON.stringify(event);
    expect(/-?\d{1,3}\.\d+/.test(serialised)).toBe(false);
    expect(/lat|lng|lon|coord/i.test(JSON.stringify(Object.keys(event.properties)))).toBe(false);
  });

  it('fires once per result set, not once per interaction', () => {
    renderNearMe();
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));
    fireEvent.click(screen.getByTestId('map-stub'));
    fireEvent.click(screen.getByRole('button', { name: 'Show map' }));

    expect(analytics.trackGymFunnelEvent).toHaveBeenCalledTimes(1);
  });

  it('reports a radius change once, and not again when the climber flips back', () => {
    renderNearMe();
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));
    expect(analytics.trackGymFunnelEvent).toHaveBeenCalledTimes(1);

    // A different radius IS a different search.
    fireEvent.click(screen.getByRole('button', { name: '100 km' }));
    expect(analytics.trackGymFunnelEvent).toHaveBeenCalledTimes(2);

    // Flipping back replays a cached result set. It is not a third search.
    fireEvent.click(screen.getByRole('button', { name: '25 km' }));
    expect(analytics.trackGymFunnelEvent).toHaveBeenCalledTimes(2);
  });

  it('reports the length of the text search it actually applied', () => {
    renderNearMe('bristol');
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));

    expect(analytics.trackGymFunnelEvent.mock.calls[0][0].properties.queryLength).toBe(7);
  });

  it('names the cap when more gyms are in range than one request returns', () => {
    queryResult = {
      data: { gyms: [gym(), gym({ uuid: 'gym-2', slug: 'redpoint', name: 'Redpoint' })], totalCount: 137 },
      isPending: false,
      isError: false,
    };
    renderNearMe();
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));

    // Near-me has no pagination, so "2 gyms within 25 km" would be false.
    expect(screen.getByText('Showing the 2 closest of 137 gyms within 25 km')).toBeTruthy();
  });

  it('draws the near-me pins on the map instead of the browse page pins', () => {
    renderNearMe();
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));

    const map = screen.getByTestId('map-stub');
    expect(map.getAttribute('data-pins')).toBe('2');
  });
});

describe('while the proximity query is in flight', () => {
  beforeEach(() => {
    setGeolocation({ coordinates: { latitude: 51.4545092, longitude: -2.5879431, accuracy: 10 } });
    queryResult = { data: undefined, isPending: true, isError: false };
  });

  it('keeps the list and the map on the same answer', () => {
    renderNearMe();
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));

    // One flag drives both. Before this, the list spun while the map still
    // showed the browse page's pins under a pill describing them.
    expect(screen.getByTestId('browse-list')).toBeTruthy();
    const map = screen.getByTestId('map-stub');
    expect(map.getAttribute('data-pins')).toBe('0');
  });

  it('says it is working, next to the control that started it', () => {
    renderNearMe();
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));

    expect(screen.getByText('Looking for gyms near you…')).toBeTruthy();
  });
});

describe('the proximity query itself', () => {
  beforeEach(() => {
    setGeolocation({ coordinates: { latitude: 51.4545092, longitude: -2.5879431, accuracy: 10 } });
    queryResult = { data: { gyms: [], totalCount: 0 }, isPending: false, isError: false };
  });

  it('carries the visitor text search into the proximity query', async () => {
    renderNearMe('bristol');
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));

    await lastQueryOptions?.queryFn();

    // The search box keeps rendering "bristol", so near-me has to keep
    // applying it — dropping it would leave the UI asserting a filter that is
    // not applied.
    const [, variables] = graphql.request.mock.calls[0];
    expect(variables.input.query).toBe('bristol');
    expect(lastQueryOptions?.queryKey).toContain('bristol');
  });

  it('sends no query key at all when the box is empty', async () => {
    renderNearMe();
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));

    await lastQueryOptions?.queryFn();

    const [, variables] = graphql.request.mock.calls[0];
    expect('query' in variables.input).toBe(false);
  });

  it('rounds the coordinates and caps the limit at what the backend zod allows', async () => {
    renderNearMe();
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));

    await lastQueryOptions?.queryFn();

    const [, variables] = graphql.request.mock.calls[0];
    expect(variables.input).toEqual({
      boardTypes: ['kilter'],
      latitude: 51.455,
      longitude: -2.588,
      radiusKm: 25,
      requireSlug: true,
      // `SearchGymsInputSchema.limit` is `.max(50)` and throws past it.
      limit: 50,
      offset: 0,
    });
  });

  it('keeps raw coordinates out of the cache key too', () => {
    renderNearMe();
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));

    // The board half is one serialised object now, so a new filter joins the key
    // without anyone remembering to add a slot for it.
    expect(lastQueryOptions?.queryKey).toEqual([
      'gym-directory-near-me',
      '{"boardTypes":["kilter"]}',
      '',
      51.455,
      -2.588,
      25,
    ]);
  });

  it('re-queries at the radius the climber picked', () => {
    renderNearMe();
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));
    fireEvent.click(screen.getByRole('button', { name: '100 km' }));

    expect(lastQueryOptions?.queryKey.at(-1)).toBe(100);
  });

  it('surfaces a failed search instead of an empty "no gyms near you"', () => {
    queryResult = { data: undefined, isPending: false, isError: true };
    renderNearMe();
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));

    expect(screen.getByText(/couldn't run that search/)).toBeTruthy();
  });

  it('says nothing was in range rather than showing an empty page', () => {
    renderNearMe();
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));

    expect(screen.getByText(/No gyms with a map pin in that radius/)).toBeTruthy();
  });
});
