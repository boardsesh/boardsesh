// @vitest-environment jsdom
//
// The full-screen gym map's screen hook with the search: the panel state the
// search leaves, and where a pick from the field, a row or a pin puts the panel.
import { describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { ClusterMarker, FinderGym } from '@boardsesh/gym-finder';
// The stand-ins first: they mock the hook's I/O before it loads.
import { env, SAFE_TOP, WINDOW, wrapper, finderGym, readySnapshot, searchGym } from './gym-map-screen-harness';
import { prefetchGymCard } from '../../../lib/gym-map/use-gym-place-card';
import { mapInsetsForPanel } from '../use-gym-map-camera';
import { cameraCenterFor } from '../../../lib/gym-map/map-viewport';
import { allListingsMessage } from '../../../lib/gym-map/all-listings';
import { useGymMapScreen } from '../use-gym-map-screen';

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

  it("lists every listing for the name on Search all listings, and a row opens the gym's page", () => {
    env.snapshot = { ...env.snapshot, snapshot: readySnapshot([finderGym('summit', 51.505, -0.12)]), status: 'ready' };
    env.listings.data = { gyms: [{ ...searchGym(7), name: 'Xyzzy Boulders', latitude: null }], totalCount: 1 };
    const { result } = renderHook(() => useGymMapScreen(), { wrapper });
    act(() => result.current.search.onChangeText('xyzzy'));
    expect(env.listings.names).toEqual([]);
    act(() => result.current.allListings.open());
    expect(env.listings.names.at(-1)).toBe('xyzzy');
    expect(result.current.allListings.status).toBe('ready');
    expect(result.current.rows.map((row) => row.name)).toEqual(['Xyzzy Boulders']);
    // No card to warm up: the row opens the gym's page.
    vi.mocked(prefetchGymCard).mockClear();
    result.current.onPressInRow(result.current.rows[0].key);
    expect(prefetchGymCard).not.toHaveBeenCalled();
    act(() => result.current.onPressRow(result.current.rows[0].key));
    expect(env.openGymPage).toHaveBeenCalledWith('uuid-7');
    // Typing something else goes back to the map's own search.
    act(() => result.current.search.onChangeText('xyz'));
    expect(result.current.allListings.status).toBe('off');
  });
});

describe('useGymMapScreen: Search all listings without a slug (Codex on #8999)', () => {
  it('lists a slugless listing in place of Add your gym, and opens its page by uuid', () => {
    env.snapshot = { ...env.snapshot, snapshot: readySnapshot([finderGym('summit', 51.505, -0.12)]), status: 'ready' };
    env.listings.data = { gyms: [{ ...searchGym(8), slug: null, name: 'Xyzzy Barn' }], totalCount: 1 };
    const { result } = renderHook(() => useGymMapScreen(), { wrapper });
    act(() => result.current.search.onChangeText('xyzzy'));
    act(() => result.current.allListings.open());
    expect(result.current.rows.map((row) => row.name)).toEqual(['Xyzzy Barn']);
    expect(result.current.allListings.status).toBe('ready');
    expect(allListingsMessage('ready', result.current.rows.length, 'xyzzy')).toBeNull();
    act(() => result.current.onPressRow(result.current.rows[0].key));
    expect(env.openGymPage).toHaveBeenCalledWith('uuid-8');
  });
});

describe('useGymMapScreen: a new search replaces the card or a same-spot list (Codex on #8994)', () => {
  // Far from the shared spot, so a zoomed-out cluster holds only the two that share it.
  const summit = finderGym('summit', 40.42, -3.7);
  const shared = [finderGym('upstairs', 51.51, -0.1), finderGym('downstairs', 51.51, -0.1)];
  const europe = { center: { lat: 48, lng: 2 }, zoom: 4, bounds: { north: 62, south: 32, east: 25, west: -20 } };

  function renderScreen() {
    env.snapshot = { ...env.snapshot, snapshot: readySnapshot([summit, ...shared]), status: 'ready' };
    return renderHook(() => useGymMapScreen(), { wrapper }).result;
  }

  function type(result: ReturnType<typeof renderScreen>, text: string) {
    act(() => {
      result.current.search.setFocused(true);
      result.current.search.onChangeText(text);
    });
  }

  function submitAndBlur(result: ReturnType<typeof renderScreen>) {
    act(() => {
      result.current.search.onSubmit();
      result.current.search.setFocused(false);
    });
  }

  it('closes the place card and says "No gym or town", also after Enter', () => {
    const result = renderScreen();
    act(() => result.current.onPressRow('summit'));
    expect(result.current.selectedSlug).toBe('summit');
    type(result, 'xyzzy');
    expect(result.current.selectedSlug).toBeNull();
    expect(result.current.state.key).toBe('noMatch');
    submitAndBlur(result);
    expect(result.current.selectedSlug).toBeNull();
    expect(result.current.state.key).toBe('noMatch');
  });

  it('leaves a same-spot list and says "No gym or town"', () => {
    const result = renderScreen();
    act(() => result.current.camera.onSettle(europe));
    const cluster = result.current.markers.find(
      (marker): marker is ClusterMarker<FinderGym> => marker.kind === 'cluster' && marker.sameSpot,
    );
    act(() => result.current.onPinPress(cluster?.id ?? ''));
    expect(result.current.sameSpotCount).toBe(2);
    type(result, 'xyzzy');
    expect(result.current.sameSpotCount).toBeNull();
    expect(result.current.state.key).toBe('noMatch');
  });

  it("closes the card when towns can't be searched, and keeps the Retry after Enter", () => {
    env.places = { canSearch: true, lookup: { status: 'error' } };
    const result = renderScreen();
    act(() => result.current.onPressRow('summit'));
    type(result, 'xyzzy');
    expect(result.current.selectedSlug).toBeNull();
    submitAndBlur(result);
    expect(result.current.state.key).toBe('townsUnavailable');
    expect(result.current.state.actions).toEqual(['retrySearch']);
  });

  it('keeps the card for a clear of the field', () => {
    const result = renderScreen();
    act(() => result.current.onPressRow('summit'));
    act(() => result.current.search.onChangeText(''));
    expect(result.current.selectedSlug).toBe('summit');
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

  it('lands a gym picked from search at half from a full panel, by tap or Enter (a07b)', () => {
    const { result, setCamera, snapTo } = openAtPeek();
    act(() => result.current.setDetent('high'));
    act(() => result.current.onSearchFocus(true));
    act(() => result.current.search.openGym(gyms[1]));
    expect(snapTo).toHaveBeenLastCalledWith('medium');
    act(() => result.current.search.setFocused(false));

    act(() => result.current.setDetent('high'));
    act(() => result.current.onSearchFocus(true));
    act(() => result.current.search.onChangeText('summit'));
    setCamera.mockClear();
    act(() => result.current.search.onSubmit());
    expect(result.current.selectedSlug).toBe('summit');
    expect(snapTo).toHaveBeenLastCalledWith('medium');
    const zoom = setCamera.mock.calls[0]?.[0].zoom as number;
    const half = cameraCenterFor(
      gyms[0],
      zoom,
      mapInsetsForPanel('medium', { safeTop: SAFE_TOP, windowHeight: WINDOW.height }),
    );
    expect(setCamera).toHaveBeenCalledWith({ latitude: half.lat, longitude: half.lng, zoom });
  });

  it('keeps a full panel full after a town pick, and a half one half', () => {
    const { result, snapTo } = openAtPeek();
    for (const before of ['high', 'medium'] as const) {
      act(() => result.current.setDetent(before));
      act(() => result.current.onSearchFocus(true));
      act(() => result.current.setDetent('high'));
      act(() => result.current.search.openRecent({ kind: 'place', label: 'Leeds', lat: 53.8, lng: -1.55 }));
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
