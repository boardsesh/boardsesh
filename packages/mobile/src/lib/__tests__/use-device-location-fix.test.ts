// @vitest-environment jsdom
// How far a position can be trusted, for a read nobody asked for.
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const expoLocation = vi.hoisted(() => ({
  getForegroundPermissionsAsync: vi.fn(),
  requestForegroundPermissionsAsync: vi.fn(),
  getCurrentPositionAsync: vi.fn(),
  Accuracy: { Balanced: 3 },
}));
vi.mock('expo-location', () => expoLocation);
vi.mock('react-native', () => ({ Platform: { OS: 'ios' }, AppState: {} }));

import { useDeviceLocation } from '../use-device-location';

describe('the fix', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    expoLocation.getForegroundPermissionsAsync.mockResolvedValue({ status: 'granted' });
  });

  const positionFrom = (agoMs: number, accuracy: number | null = 42) => ({
    coords: { latitude: 1, longitude: 2, accuracy },
    timestamp: Date.now() - agoMs,
  });

  it('carries the accuracy and how old the position was, and leaves `coords` as it was', async () => {
    expoLocation.getCurrentPositionAsync.mockImplementation(async () => positionFrom(5_000));
    const { result } = renderHook(() => useDeviceLocation());
    await act(async () => {
      await result.current.requestIfAllowed();
    });
    expect(result.current.coords).toEqual({ latitude: 1, longitude: 2 });
    expect(result.current.fix).toMatchObject({ latitude: 1, longitude: 2, accuracyMeters: 42 });
    expect(result.current.fix?.ageMs).toBeGreaterThanOrEqual(5_000);
    expect(result.current.fix?.ageMs).toBeLessThan(6_000);
  });

  it('counts a position from the future, or with no time, as old', async () => {
    expoLocation.getCurrentPositionAsync.mockImplementation(async () => positionFrom(-600_000));
    const { result } = renderHook(() => useDeviceLocation());
    await act(async () => {
      await result.current.requestIfAllowed();
    });
    expect(result.current.fix?.ageMs).toBeGreaterThan(500_000);
    expoLocation.getCurrentPositionAsync.mockResolvedValue({ coords: { latitude: 1, longitude: 2 } });
    await act(async () => {
      await result.current.requestIfAllowed();
    });
    expect(result.current.fix).toMatchObject({ ageMs: Infinity, accuracyMeters: null });
  });

  it('lets Android show its own location dialog, unless told not to', async () => {
    expoLocation.getCurrentPositionAsync.mockResolvedValue(positionFrom(0));
    const asScreens = renderHook(() => useDeviceLocation());
    await act(async () => {
      await asScreens.result.current.requestIfAllowed();
    });
    expect(expoLocation.getCurrentPositionAsync).toHaveBeenLastCalledWith({ accuracy: 3 });
    const silent = renderHook(() => useDeviceLocation({ mayShowSettingsDialog: false }));
    await act(async () => {
      await silent.result.current.requestIfAllowed();
    });
    expect(expoLocation.getCurrentPositionAsync).toHaveBeenLastCalledWith({
      accuracy: 3,
      mayShowUserSettingsDialog: false,
    });
  });
});

describe('a position that takes too long', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    expoLocation.getForegroundPermissionsAsync.mockResolvedValue({ status: 'granted' });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Each read stays open until the test answers it. */
  function openReads() {
    const answers: ((latitude: number) => void)[] = [];
    expoLocation.getCurrentPositionAsync.mockImplementation(
      () =>
        new Promise((resolve) =>
          answers.push((latitude) =>
            resolve({ coords: { latitude, longitude: 2, accuracy: 10 }, timestamp: Date.now() }),
          ),
        ),
    );
    return answers;
  }

  const pass = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });

  it('fails at the limit, drops the late answer and reads afresh next time', async () => {
    const answers = openReads();
    const { result } = renderHook(() => useDeviceLocation({ positionTimeoutMs: 8_000 }));
    const done = vi.fn();
    await act(async () => void result.current.requestIfAllowed().then(done));
    await pass(7_900);
    expect(done).not.toHaveBeenCalled();
    await pass(100);
    expect(done).toHaveBeenCalledExactlyOnceWith('granted');
    expect(result.current).toMatchObject({ status: 'unavailable', fix: null, coords: null });

    await act(async () => void result.current.requestIfAllowed());
    expect(expoLocation.getCurrentPositionAsync).toHaveBeenCalledTimes(2);
    answers[0]?.(50);
    await pass(0);
    expect(result.current.fix).toBeNull();
    answers[1]?.(51);
    await pass(0);
    expect(result.current.fix).toMatchObject({ latitude: 51 });
  });

  it('waits as long as it takes for a screen that sets no limit', async () => {
    const answers = openReads();
    const { result } = renderHook(() => useDeviceLocation());
    await act(async () => void result.current.requestIfAllowed());
    await pass(120_000);
    expect(result.current.status).toBe('loading');
    answers[0]?.(51);
    await pass(0);
    expect(result.current).toMatchObject({ status: 'granted', fix: { latitude: 51 } });
  });

  it('leaves no timer behind once the position is in', async () => {
    const answers = openReads();
    const { result } = renderHook(() => useDeviceLocation({ positionTimeoutMs: 8_000 }));
    await act(async () => void result.current.requestIfAllowed());
    answers[0]?.(51);
    await pass(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
