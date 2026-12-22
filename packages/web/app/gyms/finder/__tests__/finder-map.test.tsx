import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { gymsInBounds, type LatLng } from '@boardsesh/gym-finder';
import type { FinderMapHandle, MapView } from '../finder-map';

// The vector basemap needs WebGL; the camera logic under test does not.
vi.mock('../../gym-directory-basemap', () => ({ attachDirectoryBasemap: () => () => {} }));

let resized: ResizeObserverCallback | null = null;
vi.stubGlobal(
  'ResizeObserver',
  class {
    constructor(callback: ResizeObserverCallback) {
      resized = callback;
    }
    observe() {}
    disconnect() {}
  },
);

const { default: FinderMap } = await import('../finder-map');

const OPENING: LatLng = { lat: 51.5, lng: -0.12 };
const LOCATED: LatLng = { lat: 53.48, lng: -2.24 };
const SETTLE_MS = 300;

const LABELS = {
  region: 'Gym map',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  locate: 'Show my location',
  credits: 'Map credits',
  cluster: (count: number) => `${count} gyms`,
};

/** The views `useFinderCamera` would write to `#map=`: the ones settled by the climber. */
function sharedCenters(onViewSettled: ReturnType<typeof vi.fn>): LatLng[] {
  return onViewSettled.mock.calls.filter(([, byUser]) => byUser === true).map(([view]) => (view as MapView).center);
}

const near = (left: LatLng, right: LatLng) =>
  Math.abs(left.lat - right.lat) < 0.01 && Math.abs(left.lng - right.lng) < 0.01;

/** `clockFirst`: fake the clock before the map loads, so timers it starts on load are the test's. */
async function renderMap({ clockFirst = false } = {}) {
  if (clockFirst) {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  }
  const handle: { current: FinderMapHandle | null } = { current: null };
  const onViewSettled = vi.fn();
  render(
    <FinderMap
      pins={[]}
      selectedSlug={null}
      hoveredSlug={null}
      userLocation={null}
      locationDenied={false}
      initialCamera={{ center: OPENING, zoom: 12 }}
      labels={LABELS}
      onViewSettled={onViewSettled}
      onPinSelect={() => {}}
      onClusterSelect={() => {}}
      onLocate={() => {}}
      handleRef={handle}
    />,
  );
  // Leaflet loads once the container has a size.
  act(() => resized?.([{ contentRect: { width: 1440, height: 900 } } as ResizeObserverEntry], {} as ResizeObserver));
  await vi.waitFor(() => expect(handle.current?.view()).not.toBeNull());
  // The map is on the ref before React has run the effects that follow it.
  await act(async () => {});
  onViewSettled.mockClear();
  // Settles run on a clock the test moves; gestures keep the real one.
  if (!clockFirst) {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  }
  return { handle, onViewSettled };
}

beforeEach(() => {
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(1440);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(900);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('FinderMap settles', () => {
  it('hands the hash the view a climber’s zoom ended on', async () => {
    const { onViewSettled } = await renderMap();

    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    act(() => {
      vi.advanceTimersByTime(SETTLE_MS + 50);
    });

    const shared = sharedCenters(onViewSettled);
    expect(shared).toHaveLength(1);
    expect(near(shared[0], OPENING)).toBe(true);
  });

  it.each([
    ['flies', true],
    ['jumps', false],
  ])('never hands the hash your location when it %s there within a settle of a zoom', async (_how, animate) => {
    const { handle, onViewSettled } = await renderMap();

    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    act(() => {
      vi.advanceTimersByTime(100);
    });
    act(() => handle.current?.moveTo({ center: LOCATED, zoom: 12 }, animate));
    act(() => {
      vi.advanceTimersByTime(SETTLE_MS + 50);
    });

    // The located view still reaches the list and the pins, just not the URL.
    expect(near(onViewSettled.mock.calls.at(-1)?.[0].center, LOCATED)).toBe(true);
    for (const center of sharedCenters(onViewSettled)) {
      expect(near(center, LOCATED)).toBe(false);
      expect(near(center, OPENING)).toBe(true);
    }
  });
});

describe('FinderMap view bounds', () => {
  // Fiji's far side and Samoa: either side of the antimeridian.
  const SUVA = { lat: -18.14, lng: 178.44 };
  const APIA = { lat: -13.83, lng: -171.76 };

  async function settledAt(center: LatLng, zoom: number) {
    const { handle, onViewSettled } = await renderMap();
    act(() => handle.current?.moveTo({ center, zoom }, false));
    act(() => {
      vi.advanceTimersByTime(SETTLE_MS + 50);
    });
    return onViewSettled.mock.calls.at(-1)?.[0] as MapView;
  }

  it('keeps the gyms on both sides of the antimeridian in a view across it', async () => {
    const view = await settledAt({ lat: -16, lng: 180 }, 5);

    expect(view.bounds.west).toBeGreaterThan(view.bounds.east);
    expect(gymsInBounds([SUVA, APIA], view.bounds)).toEqual([SUVA, APIA]);
  });

  it('spans the whole world in a view wider than it', async () => {
    const view = await settledAt({ lat: 0, lng: 0 }, 2);

    expect(view.bounds).toMatchObject({ west: -180, east: 180 });
    expect(gymsInBounds([SUVA, APIA], view.bounds)).toEqual([SUVA, APIA]);
  });
});

describe('FinderMap credits on a phone', () => {
  const credits = () => screen.getByRole('button', { name: 'Map credits' });
  const frame = () => document.querySelector('[data-credits]');

  it('opens with the map and folds into the ⓘ after five seconds', async () => {
    await renderMap({ clockFirst: true });
    expect(credits().getAttribute('aria-expanded')).toBe('true');
    expect(frame()?.getAttribute('data-credits')).toBe('open');

    act(() => vi.advanceTimersByTime(5_000));

    expect(credits().getAttribute('aria-expanded')).toBe('false');
    expect(frame()?.getAttribute('data-credits')).toBe('closed');
    // Folded, not removed: every credit is still on the page for the ⓘ to show.
    expect(document.querySelector('.leaflet-control-attribution')).not.toBeNull();
  });

  it('folds on the first touch of the map and opens again from the ⓘ', async () => {
    await renderMap();
    fireEvent.pointerDown(screen.getByRole('region', { name: 'Gym map' }));
    expect(credits().getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(credits());

    expect(credits().getAttribute('aria-expanded')).toBe('true');
  });

  it('stays open for a tap on one of its links', async () => {
    await renderMap();
    const attribution = document.querySelector('.leaflet-control-attribution');
    expect(attribution).not.toBeNull();

    fireEvent.pointerDown(attribution as Element);

    expect(credits().getAttribute('aria-expanded')).toBe('true');
  });
});
