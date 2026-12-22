// @vitest-environment jsdom
//
// The full-screen gym map's screen hook with the search: the panel state the
// search leaves, and where a pick from the field, a row or a pin puts the panel.
import { describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
// The stand-ins first: they mock the hook's I/O before it loads.
import { env, SAFE_TOP, WINDOW, wrapper, finderGym, readySnapshot } from './gym-map-screen-harness';
import { mapInsetsForPanel } from '../use-gym-map-camera';
import { cameraCenterFor } from '../../../lib/gym-map/map-viewport';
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

  it('keeps a full panel full after a search pick, and a half one half', () => {
    const { result, snapTo } = openAtPeek();
    for (const before of ['high', 'medium'] as const) {
      act(() => result.current.setDetent(before));
      act(() => result.current.onSearchFocus(true));
      act(() => result.current.setDetent('high'));
      act(() => result.current.search.openGym(gyms[1]));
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
