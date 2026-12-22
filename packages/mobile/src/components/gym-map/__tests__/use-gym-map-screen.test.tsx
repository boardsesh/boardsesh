// @vitest-environment jsdom
//
// The full-screen gym map's screen hook: the fallback read, the opening
// camera, cluster taps and keeping the place the climber asked for.
import { describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import {
  boundsMiddle,
  formatCachedAt,
  type ClusterMarker,
  type DecodedGymSnapshot,
  type FinderBoard,
  type FinderGym,
} from '@boardsesh/gym-finder';
// The stand-ins first: they mock the hook's I/O before it loads.
import { env, LONDON, SAFE_TOP, WINDOW, wrapper, searchGym, finderGym, readySnapshot } from './gym-map-screen-harness';
import { mapInsetsForPanel, NEAR_ZOOM } from '../use-gym-map-camera';
import { cameraCenterFor } from '../../../lib/gym-map/map-viewport';
import { useGymMapScreen, type GymMapScreenModel } from '../use-gym-map-screen';

/** A settled view `halfLat`/`halfLng` degrees either side of its centre. */
function viewAt(lat: number, lng: number, zoom: number, halfLat: number, halfLng: number) {
  return {
    center: { lat, lng },
    zoom,
    bounds: { north: lat + halfLat, south: lat - halfLat, east: lng + halfLng, west: lng - halfLng },
  };
}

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

  it("opens on the picker card's view and board types, and stays there when you are found", () => {
    env.route = {
      returnTo: '/(tabs)/climbs',
      from: 'picker',
      lat: '53.38110',
      lng: '-1.47010',
      zoom: '11.50',
      boardType: 'kilter,tension',
    };
    env.coords = null;
    env.snapshot = { ...env.snapshot, snapshot: readySnapshot(gyms), status: 'ready' };
    const { result, rerender } = renderHook(() => useGymMapScreen(), { wrapper });
    const sheffield = { latitude: 53.3811, longitude: -1.4701, zoom: 11.5 };
    expect(result.current.camera.initialCamera).toEqual(sheffield);
    expect(result.current.filter.boardTypes).toEqual(['kilter', 'tension']);
    env.coords = LONDON;
    rerender();
    expect(result.current.camera.initialCamera).toEqual(sheffield);
    expect(result.current.camera.viewport.center.lat).toBeCloseTo(53.3811, 3);
  });

  it('reads a repeated boardType from a link instead of crashing', () => {
    env.route = { boardType: ['kilter', 'tension'] };
    env.snapshot = { ...env.snapshot, snapshot: readySnapshot(gyms), status: 'ready' };
    const { result } = renderHook(() => useGymMapScreen(), { wrapper });
    expect(result.current.filter.boardTypes).toEqual(['kilter', 'tension']);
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

  // Two gyms at one spot with different boards, and one far away, seen from over Europe.
  const board = (boardType: string): FinderBoard => ({
    boardType,
    src: null,
    confirmed: false,
    layoutId: null,
    sizeId: null,
    angleState: null,
    fixedAngle: null,
  });
  const kilterUpstairs: FinderGym = { ...finderGym('upstairs', 51.51, -0.1), boards: [board('kilter')] };
  const tensionDownstairs: FinderGym = {
    ...finderGym('downstairs', 51.51, -0.1),
    boards: [board('tension')],
    boardTypes: ['tension'],
  };
  const europe = { center: { lat: 48, lng: 2 }, zoom: 4, bounds: { north: 62, south: 32, east: 25, west: -20 } };

  function openSameSpot() {
    const opened = open([kilterUpstairs, tensionDownstairs, finderGym('madrid', 40.42, -3.7)], europe);
    act(() => opened.result.current.onPinPress(opened.cluster.id));
    expect(opened.result.current.sameSpotCount).toBe(2);
    return opened.result;
  }

  it('lists only the same-spot gyms a board chip lets through', () => {
    const result = openSameSpot();
    act(() => result.current.filterActions.toggleBoardType('kilter'));
    expect(result.current.sameSpotCount).toBe(1);
    expect(result.current.rows.map((row) => row.key)).toEqual(['upstairs']);
  });

  it('closes a same-spot list once the filters leave none of its gyms, and keeps it closed', () => {
    const result = openSameSpot();
    act(() => result.current.filterActions.toggleBoardType('moonboard'));
    expect(result.current.sameSpotCount).toBeNull();
    expect(result.current.rows.map((row) => row.key)).not.toContain('upstairs');
    act(() => result.current.filterActions.reset());
    expect(result.current.sameSpotCount).toBeNull();
  });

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
