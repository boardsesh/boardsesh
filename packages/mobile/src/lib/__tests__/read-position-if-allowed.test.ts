import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const location = vi.hoisted(() => ({
  Accuracy: { Balanced: 3 },
  getForegroundPermissionsAsync: vi.fn(),
  requestForegroundPermissionsAsync: vi.fn(),
  getCurrentPositionAsync: vi.fn(),
}));
vi.mock('expo-location', () => location);
vi.mock('react-native', () => ({ AppState: {}, Platform: { OS: 'android' } }));

import { readPositionIfAllowed } from '../use-device-location';

const NOW = 1_800_000_000_000;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  location.getForegroundPermissionsAsync.mockReset().mockResolvedValue({ status: 'granted' });
  location.requestForegroundPermissionsAsync.mockReset();
  location.getCurrentPositionAsync
    .mockReset()
    .mockResolvedValue({ coords: { latitude: 51.5, longitude: -0.1, accuracy: 20 }, timestamp: NOW - 1000 });
});
afterEach(() => vi.useRealTimers());

it('reads one with location allowed, and keeps Android from asking for anything more', async () => {
  await expect(readPositionIfAllowed(8000)).resolves.toEqual({
    latitude: 51.5,
    longitude: -0.1,
    accuracyMeters: 20,
    ageMs: 1000,
    receivedAtMs: NOW,
  });
  expect(location.getCurrentPositionAsync).toHaveBeenCalledWith({ accuracy: 3, mayShowUserSettingsDialog: false });
});

it.each(['undetermined', 'denied'])('never asks when location is %s', async (status) => {
  location.getForegroundPermissionsAsync.mockResolvedValue({ status, canAskAgain: true });
  await expect(readPositionIfAllowed(8000)).resolves.toBeNull();
  expect(location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  expect(location.getCurrentPositionAsync).not.toHaveBeenCalled();
});

it('is none when it fails, or takes too long', async () => {
  location.getCurrentPositionAsync.mockRejectedValueOnce(new Error('location is off'));
  await expect(readPositionIfAllowed(8000)).resolves.toBeNull();
  location.getCurrentPositionAsync.mockReturnValue(new Promise(() => {}));
  const late = readPositionIfAllowed(8000);
  await vi.advanceTimersByTimeAsync(8000);
  await expect(late).resolves.toBeNull();
});
