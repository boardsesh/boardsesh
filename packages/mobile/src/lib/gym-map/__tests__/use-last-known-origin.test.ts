import { beforeEach, describe, expect, it, vi } from 'vitest';

const location = vi.hoisted(() => ({
  status: 'granted',
  position: { coords: { latitude: 51.51, longitude: -0.13 } } as {
    coords: { latitude: number; longitude: number };
  } | null,
  getLastKnownPositionAsync: vi.fn(),
}));

vi.mock('expo-location', () => ({
  getForegroundPermissionsAsync: async () => ({ status: location.status }),
  getLastKnownPositionAsync: location.getLastKnownPositionAsync,
}));

import { LAST_KNOWN_MAX_AGE_MS, readLastKnownOrigin } from '../use-last-known-origin';

describe('readLastKnownOrigin', () => {
  beforeEach(() => {
    location.status = 'granted';
    location.position = { coords: { latitude: 51.51, longitude: -0.13 } };
    location.getLastKnownPositionAsync.mockReset();
    location.getLastKnownPositionAsync.mockImplementation(async () => location.position);
  });

  it('reads a recent position when location is allowed', async () => {
    await expect(readLastKnownOrigin()).resolves.toEqual({ lat: 51.51, lng: -0.13 });
    expect(location.getLastKnownPositionAsync).toHaveBeenCalledWith({ maxAge: LAST_KNOWN_MAX_AGE_MS });
  });

  it('never asks, and reads nothing, when location is not allowed', async () => {
    location.status = 'undetermined';
    await expect(readLastKnownOrigin()).resolves.toBeNull();
    expect(location.getLastKnownPositionAsync).not.toHaveBeenCalled();
  });

  it('answers null when the phone has no recent position or the read fails', async () => {
    location.position = null;
    await expect(readLastKnownOrigin()).resolves.toBeNull();
    location.getLastKnownPositionAsync.mockRejectedValueOnce(new Error('unavailable'));
    await expect(readLastKnownOrigin()).resolves.toBeNull();
  });
});
