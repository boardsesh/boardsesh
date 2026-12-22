import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ClusterMarker, DecodedGymSnapshot, FinderGym, OwnGym, PlacesStatus } from '@boardsesh/gym-finder';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';
import type { GymFinderRecent } from '@/app/lib/gym-finder-recents-db';
import type { MapView } from '../finder-map';
import { finderBoard, finderGym } from './finder-fixtures';

const NEAR = finderGym('near-wall', { name: 'Near Wall', lat: 51.51, lng: -0.12 });
const FAR = finderGym('far-wall', { name: 'Far Wall', lat: 51.56, lng: -0.05 });
const TENSION = finderGym('tension-wall', {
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
const towns: { status: PlacesStatus } = { status: 'ready' };
const MY_GARAGE: OwnGym = {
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
  useGymSnapshot: () => ({ status: 'ready', snapshot: SNAPSHOT, retry: () => {} }),
  useOnline: () => true,
}));
vi.mock('../use-place-search', () => ({
  usePlaceSearch: (query: string) => ({ places: [], status: query.trim() ? towns.status : 'idle' }),
}));
vi.mock('../use-own-gyms', () => ({ useOwnGyms: () => mocks.ownGyms }));
vi.mock('../use-search-recents', () => ({
  useSearchRecents: () => mocks.recents,
  recordSearchRecent: mocks.recordSearchRecent,
}));
vi.mock('../use-gym-card', () => ({
  useGymCard: () => ({ detail: null, boards: null, boardsStatus: 'loading' }),
}));
vi.mock('../use-finder-camera', () => ({
  useFinderCamera: () => ({
    initialCamera: { center: LONDON_VIEW.center, zoom: 11 },
    view: LONDON_VIEW,
    onViewSettled: () => {},
    userLocation: null,
    permission: 'undetermined',
    locateTapped: false,
    locate: mocks.locate,
    allowLocation: () => {},
    showGym: () => {},
    showPlace: () => {},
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
const { ENTER_WAIT_MS } = await import('../use-enter-wait');

const TITLES = {
  all: 'Climbing gyms with training boards',
  kilter: 'Gyms with a Kilter board',
  moonboard: 'Gyms with a MoonBoard',
  tension: 'Gyms with a Tension board',
};
const LEADS = { all: 'All gyms.', kilter: 'Kilter gyms.', moonboard: 'MoonBoard gyms.', tension: 'Tension gyms.' };

let queryClient = new QueryClient();

const app = ({ facet = 'all' }: { facet?: 'all' | 'kilter' } = {}) => (
  <QueryClientProvider client={queryClient}>
    <FinderApp
      facet={facet}
      locale="en-US"
      viewerState="signed-out"
      searchedPlace={null}
      serverQuery=""
      initialFilter={facet === 'all' ? {} : { boardTypes: [facet] }}
      titles={TITLES}
      leads={LEADS}
      chipsLabel="Board"
      visibilityFlags={{}}
    >
      <p>Server sections</p>
    </FinderApp>
  </QueryClientProvider>
);

function renderApp(options: { facet?: 'all' | 'kilter' } = {}) {
  render(app(options));
  return screen.getByRole('searchbox', { name: 'Search gyms or towns' });
}

/** The town lookup answers: the app renders again with its new status. */
function townsAnswer(status: PlacesStatus, rerender: (ui: React.ReactElement) => void) {
  towns.status = status;
  rerender(app());
}

const heading = () => screen.getByRole('heading', { level: 1 }).textContent;
const serverSections = () => screen.getByText('Server sections');
const chip = (name: string) => screen.getByRole('button', { name });

const cardFor = (name: string) => screen.queryByRole('heading', { level: 2, name });

/** Search for a gym and open it with Enter, as a keyboard visitor does. */
function openWithEnter(field: HTMLElement, query: string) {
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
  vi.useRealTimers();
});

describe('FinderApp search over an open card', () => {
  it('closes the card when the visitor types a new search, so Enter opens a gym they can see', () => {
    const field = renderApp();
    openWithEnter(field, 'near');
    expect(cardFor('Near Wall')).not.toBeNull();

    // The field kept focus while Enter opened the card: typing alone starts the next search.
    fireEvent.change(field, { target: { value: 'far' } });

    expect(cardFor('Near Wall')).toBeNull();
    expect(screen.getByText('Far Wall')).toBeTruthy();

    fireEvent.keyDown(field, { key: 'Enter' });

    expect(cardFor('Far Wall')).not.toBeNull();
  });

  it('closes the card when the visitor comes back to the search field', () => {
    const field = renderApp();
    openWithEnter(field, 'near');
    expect(cardFor('Near Wall')).not.toBeNull();

    fireEvent.focus(field);

    expect(cardFor('Near Wall')).toBeNull();
  });
});

describe('FinderApp Enter before the towns arrive', () => {
  function enterWhileTownsLoad(query: string) {
    towns.status = 'loading';
    const view = render(app());
    const field = screen.getByRole('searchbox', { name: 'Search gyms or towns' });
    openWithEnter(field, query);
    expect(cardFor('Far Wall')).toBeNull();
    return { field, rerender: view.rerender };
  }

  it('opens row 1 once the towns arrive', () => {
    const { rerender } = enterWhileTownsLoad('far');

    townsAnswer('ready', rerender);

    expect(cardFor('Far Wall')).not.toBeNull();
  });

  it('opens row 1 when the town lookup fails', () => {
    const { rerender } = enterWhileTownsLoad('far');

    townsAnswer('error', rerender);

    expect(cardFor('Far Wall')).not.toBeNull();
  });

  it('acts on the rows as they stand when the towns take too long', () => {
    vi.useFakeTimers();
    enterWhileTownsLoad('far');

    act(() => {
      vi.advanceTimersByTime(ENTER_WAIT_MS - 100);
    });
    expect(cardFor('Far Wall')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(100);
    });

    expect(cardFor('Far Wall')).not.toBeNull();
  });

  it('drops the waiting Enter when the query changes, even back to the same text', () => {
    vi.useFakeTimers();
    const { field, rerender } = enterWhileTownsLoad('far');

    fireEvent.change(field, { target: { value: 'fa' } });
    fireEvent.change(field, { target: { value: 'far' } });
    townsAnswer('ready', rerender);
    act(() => {
      vi.advanceTimersByTime(ENTER_WAIT_MS * 2);
    });

    expect(cardFor('Far Wall')).toBeNull();
  });
});

describe('FinderApp chips and the Filters view', () => {
  it('toggles a board chip in place, and the h1 and the URL follow the filter', () => {
    const replaceState = vi.spyOn(window.history, 'replaceState');
    window.location.hash = '#map=11/51.51/-0.12';
    renderApp();
    expect(screen.getByText('Tension Wall')).toBeTruthy();

    fireEvent.click(chip('Kilter'));

    expect(chip('Kilter').getAttribute('aria-pressed')).toBe('true');
    expect(heading()).toBe(TITLES.kilter);
    expect(screen.queryByText('Tension Wall')).toBeNull();
    expect(screen.getByText('Near Wall')).toBeTruthy();
    expect(replaceState).toHaveBeenLastCalledWith(null, '', '/gyms/kilter#map=11/51.51/-0.12');
    // The server's Newly listed list is all gyms: it waits for the next page load.
    expect(serverSections().closest('[hidden]')).not.toBeNull();
  });

  it('keeps the URL and the h1 while the filter is no facet page', () => {
    const replaceState = vi.spyOn(window.history, 'replaceState');
    renderApp({ facet: 'kilter' });

    // Two boards: no page says that.
    fireEvent.click(chip('Tension'));
    expect(heading()).toBe(TITLES.kilter);
    expect(replaceState).not.toHaveBeenCalled();
    expect(serverSections().closest('[hidden]')).toBeNull();

    // Tension alone is its page.
    fireEvent.click(chip('Kilter'));
    expect(heading()).toBe(TITLES.tension);
    expect(replaceState).toHaveBeenLastCalledWith(null, '', '/gyms/tension');

    // A board plus another filter is no page: both stay on Tension.
    fireEvent.click(screen.getByRole('button', { name: 'Filters · 1' }));
    fireEvent.click(screen.getByLabelText(/Show home walls/));
    expect(screen.getByRole('button', { name: 'Filters · 2' })).toBeTruthy();
    expect(heading()).toBe(TITLES.tension);
    expect(replaceState).toHaveBeenCalledTimes(1);
  });

  it('starts from the page’s board and lets you turn it off', () => {
    renderApp({ facet: 'kilter' });
    expect(chip('Kilter').getAttribute('aria-pressed')).toBe('true');
    expect(heading()).toBe(TITLES.kilter);

    fireEvent.click(chip('Kilter'));

    expect(heading()).toBe(TITLES.all);
    expect(screen.getByText('Tension Wall')).toBeTruthy();
  });

  it('counts each board over the gyms in view and resets in place', () => {
    renderApp({ facet: 'kilter' });
    fireEvent.click(screen.getByRole('button', { name: 'Filters · 1' }));

    const filters = within(screen.getByRole('region', { name: 'Filters' }));
    expect(filters.getByRole('status').textContent).toBe('2 gyms');
    expect(filters.getByRole('checkbox', { name: /Kilter\s*2/ }).getAttribute('aria-checked')).toBe('true');
    expect(filters.getByRole('checkbox', { name: /Tension\s*1/ }).getAttribute('aria-checked')).toBe('false');
    expect(filters.getByText('0 home walls')).toBeTruthy();

    fireEvent.click(filters.getByRole('button', { name: 'Reset' }));

    expect(filters.getByRole('status').textContent).toBe('3 gyms');
    fireEvent.click(filters.getByRole('button', { name: 'Close filters' }));
    expect(screen.queryByRole('region', { name: 'Filters' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Filters' })).toBeTruthy();
  });
});

describe('FinderApp Filters view and the keyboard', () => {
  const filtersView = () => screen.queryByRole('region', { name: 'Filters' });

  it('moves focus into the view on open and back to the chip on Escape', () => {
    renderApp();
    const filtersChip = screen.getByRole('button', { name: 'Filters' });

    fireEvent.click(filtersChip);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close filters' }));

    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });

    expect(filtersView()).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Filters' }));
  });

  it('closes on Escape from a row inside the view', () => {
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));

    fireEvent.keyDown(screen.getByRole('checkbox', { name: /^Kilter/ }), { key: 'Escape' });

    expect(filtersView()).toBeNull();
  });

  it('puts focus back on the Filters chip when ✕ closes the view', () => {
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));

    fireEvent.click(screen.getByRole('button', { name: 'Close filters' }));

    expect(filtersView()).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Filters' }));
  });
});

describe('FinderApp same-spot list', () => {
  const openSpot = (members: FinderGym[]) => {
    mocks.spotMembers = members;
    act(() => mocks.onClusterSelect?.({} as ClusterMarker<FinderGym>));
  };
  const spotHeading = () => screen.queryByRole('heading', { level: 2, name: /share(s)? this spot/ });

  afterEach(() => {
    mocks.spotMembers = null;
  });

  it('drops the gyms a chip filters out, count included', () => {
    renderApp();
    openSpot([NEAR, TENSION]);
    expect(spotHeading()?.textContent).toBe('2 gyms share this spot');

    fireEvent.click(chip('Kilter'));

    expect(spotHeading()?.textContent).toBe('1 gym shares this spot');
    expect(screen.queryByText('Tension Wall')).toBeNull();
    expect(screen.getByText('Near Wall')).toBeTruthy();
  });

  it('closes when the filter leaves none of its gyms', () => {
    renderApp();
    openSpot([NEAR, FAR]);

    fireEvent.click(chip('Tension'));

    expect(spotHeading()).toBeNull();
    expect(screen.getByText('Tension Wall')).toBeTruthy();
    // Turning the chip back off does not bring the closed list back.
    fireEvent.click(chip('Tension'));
    expect(spotHeading()).toBeNull();
  });
});

describe('FinderApp with an empty search field', () => {
  it('offers near me, your recent picks and your own gyms, in that order', () => {
    mocks.recents = [{ kind: 'gym', slug: 'far-wall', name: 'Far Wall' }];
    mocks.ownGyms = [MY_GARAGE];
    const field = renderApp();

    fireEvent.focus(field);

    const rows = screen.getAllByRole('button').map((button) => button.textContent);
    const order = ['Gyms near me', 'Far Wall', 'My Garage'].map((name) => rows.findIndex((row) => row?.includes(name)));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((left, right) => left - right)).toEqual(order);
  });

  it('asks for your location only when you click Gyms near me', () => {
    const field = renderApp();
    fireEvent.focus(field);
    expect(mocks.locate).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Gyms near me' }));

    expect(mocks.locate).toHaveBeenCalledTimes(1);
  });

  it('opens a recent gym and keeps it first in Recent', () => {
    mocks.recents = [{ kind: 'gym', slug: 'far-wall', name: 'Far Wall' }];
    const field = renderApp();
    fireEvent.focus(field);

    fireEvent.click(screen.getByRole('button', { name: 'Far Wall' }));

    expect(cardFor('Far Wall')).not.toBeNull();
    expect(mocks.recordSearchRecent).toHaveBeenCalledWith({ kind: 'gym', slug: 'far-wall', name: 'Far Wall' });
  });

  it('opens the page of a recent gym the map no longer shows', () => {
    mocks.recents = [{ kind: 'gym', slug: 'gone-wall', name: 'Gone Wall' }];
    const field = renderApp();
    fireEvent.focus(field);

    fireEvent.click(screen.getByRole('button', { name: 'Gone Wall' }));

    expect(mocks.push).toHaveBeenCalledWith('/gym/gone-wall');
  });

  it('keeps a gym opened with Enter in Recent', () => {
    const field = renderApp();
    openWithEnter(field, 'near');
    expect(mocks.recordSearchRecent).toHaveBeenCalledWith({ kind: 'gym', slug: 'near-wall', name: 'Near Wall' });
  });

  it('offers Recent again on a click into the field that kept focus after Enter', () => {
    mocks.recents = [{ kind: 'gym', slug: 'near-wall', name: 'Near Wall' }];
    const field = renderApp();
    openWithEnter(field, 'near');
    expect(cardFor('Near Wall')).not.toBeNull();

    fireEvent.click(field);

    expect(cardFor('Near Wall')).toBeNull();
    expect(screen.getByRole('heading', { level: 2, name: 'Recent' })).toBeTruthy();
  });

  it('shows your own home wall, which the public map hides', () => {
    mocks.ownGyms = [MY_GARAGE];
    renderApp();
    expect(screen.getByText('My Garage')).toBeTruthy();
  });
});
