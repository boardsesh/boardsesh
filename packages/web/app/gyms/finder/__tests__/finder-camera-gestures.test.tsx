import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import type * as LeafletNamespace from 'leaflet';
import type { LatLng } from '@boardsesh/gym-finder';
import type { GeolocationCoordinates, UseGeolocationReturn } from '@/app/hooks/use-geolocation';
import type { FinderFrameControls } from '../finder-frame';
import type { FinderMapHandle } from '../finder-map';

// The real map and the real camera hook together; only the browser's location
// and the WebGL basemap are stand-ins.
const geo: UseGeolocationReturn = {
  coordinates: null,
  error: null,
  loading: false,
  permissionState: 'granted',
  refresh: vi.fn(async () => {}),
  requestPermission: vi.fn(async () => {}),
};
vi.mock('@/app/hooks/use-geolocation', () => ({ useGeolocation: () => ({ ...geo }) }));
vi.mock('../../gym-directory-basemap', () => ({ attachDirectoryBasemap: () => () => {} }));
// Keeps the Leaflet map the finder makes, so a test can start a drag on it.
const made = vi.hoisted(() => ({ maps: [] as LeafletNamespace.Map[] }));
vi.mock('leaflet', async (importOriginal) => {
  const actual = await importOriginal<typeof LeafletNamespace>();
  return {
    ...actual,
    map: (...args: Parameters<typeof actual.map>) => {
      const created = actual.map(...args);
      made.maps.push(created);
      return created;
    },
  };
});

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
const { useFinderCamera } = await import('../use-finder-camera');

const HERE: GeolocationCoordinates = { latitude: 53.48, longitude: -2.24, accuracy: 20 };
const LABELS = {
  region: 'Gym map',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  locate: 'Show my location',
  credits: 'Map credits',
  cluster: (count: number) => `${count} gyms`,
};
const noop = () => {};

function Finder({ handle }: { handle: React.RefObject<FinderMapHandle | null> }) {
  const frameRef = React.useRef<FinderFrameControls>(null);
  const camera = useFinderCamera({ snapshot: null, searchedPlace: null, mapRef: handle, frameRef });
  return (
    <FinderMap
      handleRef={handle}
      pins={[]}
      selectedSlug={null}
      hoveredSlug={null}
      userLocation={camera.userLocation}
      locationDenied={false}
      initialCamera={camera.initialCamera}
      labels={LABELS}
      onViewSettled={camera.onViewSettled}
      onUserMoveStart={camera.claimView}
      onPinSelect={noop}
      onClusterSelect={noop}
      onLocate={camera.locate}
    />
  );
}

/** The finder with location allowed and its first fix still out. */
async function renderFinder() {
  const handle: { current: FinderMapHandle | null } = { current: null };
  const view = render(<Finder handle={handle} />);
  act(() => resized?.([{ contentRect: { width: 1440, height: 900 } } as ResizeObserverEntry], {} as ResizeObserver));
  await vi.waitFor(() => expect(handle.current?.view()).not.toBeNull());
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const fixArrives = () => {
    geo.coordinates = HERE;
    view.rerender(<Finder handle={handle} />);
  };
  const center = (): LatLng => handle.current?.view()?.center ?? { lat: Number.NaN, lng: Number.NaN };
  return { handle, fixArrives, center, map: () => made.maps.at(-1) };
}

const isHere = (center: LatLng) =>
  Math.abs(center.lat - HERE.latitude) < 0.01 && Math.abs(center.lng - HERE.longitude) < 0.01;

const settle = () =>
  act(() => {
    vi.advanceTimersByTime(400);
  });

beforeEach(() => {
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(1440);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(900);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  geo.coordinates = null;
  made.maps.length = 0;
  // A settled zoom wrote `#map=`, which the next finder would open on.
  window.history.replaceState(null, '', '/');
});

describe('a location fix during the visitor’s own move', () => {
  it.each([
    ['a zoom-button zoom', () => fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))],
    [
      'a wheel zoom',
      () => {
        fireEvent.wheel(screen.getByRole('region', { name: 'Gym map' }), { deltaY: -240, deltaMode: 0 });
        act(() => {
          vi.advanceTimersByTime(60); // Leaflet gathers wheel ticks for 40 ms
        });
      },
    ],
  ])('leaves the map where %s put it, even before it settles', async (_gesture, gesture) => {
    const { fixArrives, center } = await renderFinder();

    gesture();
    fixArrives();
    settle();

    expect(isHere(center())).toBe(false);
  });

  it('leaves the map where a drag starts', async () => {
    const { fixArrives, center, map } = await renderFinder();

    act(() => {
      map()?.fire('dragstart');
    });
    fixArrives();
    settle();

    expect(isHere(center())).toBe(false);
  });

  it.each([
    ['jumps', false],
    ['flies', true],
  ])('still flies to you after the page itself %s the map to a new zoom', async (_how, animate) => {
    const { handle, fixArrives, center } = await renderFinder();

    act(() => handle.current?.moveTo({ center: { lat: 40, lng: -100 }, zoom: 4 }, animate));
    fixArrives();
    settle();

    expect(isHere(center())).toBe(true);
  });
});
