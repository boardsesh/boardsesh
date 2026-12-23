import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { act, renderHook } from '@testing-library/react';
import type { CameraTarget, DecodedGymSnapshot } from '@boardsesh/gym-finder';
import type { GeolocationCoordinates, UseGeolocationReturn } from '@/app/hooks/use-geolocation';
import type { FinderFrameControls } from '../finder-frame';
import type { FinderMapHandle, MapView } from '../finder-map';
import { finderGym } from './finder-fixtures';

/** The browser's location state, which each test moves along by hand. */
const geo: UseGeolocationReturn = {
  coordinates: null,
  error: null,
  loading: false,
  permissionState: null,
  refresh: vi.fn(async () => {}),
  requestPermission: vi.fn(async () => {}),
};
vi.mock('@/app/hooks/use-geolocation', () => ({ useGeolocation: () => ({ ...geo }) }));

const { useFinderCamera } = await import('../use-finder-camera');

// The browser says en-US, so the country view fits these.
const SNAPSHOT: DecodedGymSnapshot = {
  generatedAt: '2026-12-01T00:00:00.000Z',
  gyms: [
    finderGym('denver-wall', { countryCode: 'US', lat: 39.74, lng: -104.99 }),
    finderGym('boston-wall', { countryCode: 'US', lat: 42.36, lng: -71.06 }),
  ],
  bySlug: new Map(),
  dropped: { rows: 0, boards: 0 },
};
const HERE: GeolocationCoordinates = { latitude: 39.75, longitude: -105, accuracy: 20 };
// What `getCurrentPosition` rejects with when no fix comes in time.
const TIMEOUT = Object.assign(new Error('Timeout expired'), { code: 3 }) as unknown as GeolocationPositionError;
const WORLD_VIEW: MapView = {
  center: { lat: 25, lng: 0 },
  zoom: 2,
  bounds: { north: 85, south: -85, east: 180, west: -180 },
};

function renderCamera() {
  const moveTo = vi.fn<(camera: CameraTarget, animate?: boolean) => void>();
  const mapRef: { current: FinderMapHandle | null } = {
    current: { moveTo, size: () => ({ width: 1440, height: 900 }), view: () => null },
  };
  const frameRef: { current: FinderFrameControls | null } = { current: null };
  const hook = renderHook(() => useFinderCamera({ snapshot: SNAPSHOT, searchedPlace: null, mapRef, frameRef }));
  const settle = (byUser = false) => act(() => hook.result.current.onViewSettled(WORLD_VIEW, byUser));
  const browserSays = (next: Partial<UseGeolocationReturn>) => {
    Object.assign(geo, next);
    hook.rerender();
  };
  const nearYou = () =>
    moveTo.mock.calls.filter(([camera]) => Math.abs(camera.center.lat - HERE.latitude) < 0.01 && camera.zoom === 12);
  return { moveTo, settle, browserSays, nearYou, camera: () => hook.result.current };
}

beforeEach(() => {
  vi.spyOn(Navigator.prototype, 'languages', 'get').mockReturnValue(['en-US']);
});

afterEach(() => {
  Object.assign(geo, { coordinates: null, permissionState: null, error: null });
  window.history.replaceState(null, '', '/');
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('useFinderCamera opening view', () => {
  it('opens near you when the permission check answers before the map is ready', () => {
    geo.permissionState = 'granted';
    const { moveTo, settle, browserSays, nearYou } = renderCamera();

    settle();
    browserSays({ coordinates: HERE });

    expect(moveTo).toHaveBeenCalledTimes(1);
    expect(nearYou()).toHaveLength(1);
  });

  it('still opens near you when the map shows your country before the permission check answers', () => {
    const { moveTo, settle, browserSays, nearYou } = renderCamera();

    settle();
    expect(moveTo).toHaveBeenCalledTimes(1); // the country view
    browserSays({ permissionState: 'granted' });
    expect(geo.refresh).toHaveBeenCalled();
    browserSays({ coordinates: HERE });

    expect(moveTo).toHaveBeenCalledTimes(2);
    expect(nearYou()).toHaveLength(1);
  });

  it('leaves a country view the visitor has panned alone when a fix arrives', () => {
    const { settle, browserSays, nearYou } = renderCamera();

    settle();
    settle(true);
    browserSays({ permissionState: 'granted' });
    browserSays({ coordinates: HERE });

    expect(nearYou()).toHaveLength(0);
  });

  it.each([
    ['from search or the list', 'list'],
    ['from its pin', 'pin'],
  ])('keeps the camera on a gym picked %s while the first fix is out', (_where, how) => {
    geo.permissionState = 'granted';
    const { moveTo, settle, browserSays, nearYou, camera } = renderCamera();
    settle();

    act(() => (how === 'pin' ? camera().claimView() : camera().showGym(SNAPSHOT.gyms[1])));
    browserSays({ coordinates: HERE });

    expect(nearYou()).toHaveLength(0);
    expect(moveTo).toHaveBeenCalledTimes(how === 'pin' ? 0 : 1);
  });

  it.each([
    ['before', true],
    ['after', false],
  ])('opens on your country when allowed location finds no fix, the map ready %s', (_when, mapFirst) => {
    geo.permissionState = 'granted';
    const { moveTo, settle, browserSays, nearYou } = renderCamera();
    expect(geo.refresh).toHaveBeenCalled();

    if (mapFirst) {
      settle();
      expect(moveTo).not.toHaveBeenCalled(); // still waiting for the fix
    }
    browserSays({ error: TIMEOUT });
    if (!mapFirst) {
      settle();
    }

    expect(moveTo).toHaveBeenCalledTimes(1);
    expect(moveTo.mock.calls[0][1]).toBe(false); // the country view jumps; near you flies
    expect(nearYou()).toHaveLength(0);
  });
});
