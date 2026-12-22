import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import type { DecodedGymSnapshot } from '@boardsesh/gym-finder';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';
import type { MapView } from '../finder-map';
import { finderGym } from './finder-fixtures';

const NEAR = finderGym('near-wall', { name: 'Near Wall', lat: 51.51, lng: -0.12 });
const FAR = finderGym('far-wall', { name: 'Far Wall', lat: 51.56, lng: -0.05 });
const SNAPSHOT: DecodedGymSnapshot = {
  generatedAt: '2026-12-01T00:00:00.000Z',
  gyms: [NEAR, FAR],
  bySlug: new Map([NEAR, FAR].map((gym) => [gym.slug, gym])),
  dropped: { rows: 0, boards: 0 },
};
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
// Leaflet, the network and geolocation stay out: this is the panel's logic.
vi.mock('../finder-map', () => ({ default: () => null }));
vi.mock('../use-gym-snapshot', () => ({
  useGymSnapshot: () => ({ status: 'ready', snapshot: SNAPSHOT, retry: () => {} }),
  useOnline: () => true,
}));
vi.mock('../use-place-search', () => ({
  usePlaceSearch: (query: string) => ({ places: [], status: query.trim() ? 'ready' : 'idle' }),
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
    locate: () => {},
    allowLocation: () => {},
    showGym: () => {},
    showPlace: () => {},
    expandCluster: () => null,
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

function renderApp() {
  render(
    <FinderApp
      facet="all"
      locale="en-US"
      viewerState="signed-out"
      searchedPlace={null}
      serverQuery=""
      title="Climbing gyms"
      lead={null}
      chips={null}
    >
      {null}
    </FinderApp>,
  );
  return screen.getByRole('searchbox', { name: 'Search gyms or towns' });
}

const cardFor = (name: string) => screen.queryByRole('heading', { level: 2, name });

/** Search for a gym and open it with Enter, as a keyboard visitor does. */
function openWithEnter(field: HTMLElement, query: string) {
  fireEvent.change(field, { target: { value: query } });
  fireEvent.keyDown(field, { key: 'Enter' });
}

afterEach(() => {
  cleanup();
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
