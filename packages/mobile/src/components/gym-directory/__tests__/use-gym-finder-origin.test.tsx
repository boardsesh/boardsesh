// @vitest-environment jsdom
//
// Where the gym finder starts: the phone's last position until the fix lands,
// and the map's go-ahead when there is neither.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { LastKnownOrigin } from '../../../lib/gym-map/use-last-known-origin';
import type { Coords, LocationPermission } from '../../../lib/use-device-location';

const lastKnownMock = vi.hoisted(() => ({ value: { origin: null, settled: false } as LastKnownOrigin }));
vi.mock('../../../lib/gym-map/use-last-known-origin', () => ({ useLastKnownOrigin: () => lastKnownMock.value }));

const { useGymFinderOrigin } = await import('../use-gym-finder-origin');

const LONDON = { latitude: 51.5074, longitude: -0.1278 };
const BRIGHTON = { latitude: 50.8225, longitude: -0.1372 };
const LAST_KNOWN_LONDON: LastKnownOrigin = { origin: { lat: 51.5074, lng: -0.1278 }, settled: true };

type Props = { coords: Coords | null; permission: LocationPermission };
const renderOrigin = (initialProps: Props) => renderHook((props: Props) => useGymFinderOrigin(props), { initialProps });

beforeEach(() => {
  lastKnownMock.value = { origin: null, settled: false };
});

describe('useGymFinderOrigin', () => {
  it('starts from the last position, then takes the fix', () => {
    lastKnownMock.value = LAST_KNOWN_LONDON;
    const { result, rerender } = renderOrigin({ coords: null, permission: 'granted' });
    expect(result.current).toEqual({ coords: LONDON, openWithoutFix: false });
    rerender({ coords: BRIGHTON, permission: 'granted' });
    expect(result.current).toEqual({ coords: BRIGHTON, openWithoutFix: false });
  });

  it('opens the map without a fix once the phone has no recent position', () => {
    const { result, rerender } = renderOrigin({ coords: null, permission: 'granted' });
    expect(result.current.openWithoutFix).toBe(false);
    lastKnownMock.value = { origin: null, settled: true };
    rerender({ coords: null, permission: 'granted' });
    expect(result.current).toEqual({ coords: null, openWithoutFix: true });
  });

  it('holds back while location is not allowed, and drops the last position when it is turned off', () => {
    lastKnownMock.value = LAST_KNOWN_LONDON;
    const { result, rerender } = renderOrigin({ coords: null, permission: 'granted' });
    expect(result.current.coords).toEqual(LONDON);
    rerender({ coords: null, permission: 'blocked' });
    expect(result.current).toEqual({ coords: null, openWithoutFix: false });
  });
});
