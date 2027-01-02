import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SCAN_TIMEOUT_MS } from '@boardsesh/ble-protocol/scan-constants';

// The iOS native connect has its own radio stack, so nothing in ble-plx ends
// for it by itself. It takes the shared slot while it scans: a scan nobody
// asked for stops, and none starts until the connect's scan is over.

const nativeMock = vi.hoisted(() => ({
  isAvailable: vi.fn().mockResolvedValue({ available: true }),
  startScan: vi.fn().mockResolvedValue(undefined),
  stopScan: vi.fn().mockResolvedValue(undefined),
  connect: vi.fn().mockResolvedValue(undefined),
  disconnect: vi.fn().mockResolvedValue(undefined),
  configureBoard: vi.fn().mockResolvedValue(undefined),
  addListener: vi.fn(() => ({ remove: () => {} })),
}));
vi.mock('../../../../modules/live-activity/src/index', () => ({ boardBleNative: nativeMock }));

import { claimBleScan, currentBleScanOwner, releaseBleScan } from '../ble-scan-slot';
import { NativeIosBleAdapter } from '../native-ios-adapter';

const appOpenScan = (onPreempted = vi.fn()) => ({
  onPreempted,
  claimed: claimBleScan(Symbol('app-open'), { preemptible: true, background: true, onPreempted }),
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
});

afterEach(() => {
  const owner = currentBleScanOwner();
  if (owner) {
    releaseBleScan(owner);
  }
  vi.useRealTimers();
});

describe('NativeIosBleAdapter and the scan slot', () => {
  it('ends the app-open scan before its own scan starts, and lets go once connected', async () => {
    const appOpen = appOpenScan();
    let pick: (deviceId: string) => void = () => {};
    const adapter = new NativeIosBleAdapter(() => new Promise<string>((resolve) => (pick = resolve)));
    const connecting = adapter.requestAndConnect();
    await vi.advanceTimersByTimeAsync(0);

    expect(appOpen.onPreempted).toHaveBeenCalledOnce();
    expect(appOpen.onPreempted.mock.invocationCallOrder[0]).toBeLessThan(
      nativeMock.startScan.mock.invocationCallOrder[0] ?? 0,
    );
    expect(appOpenScan().claimed).toBe(false);

    pick('board-device');
    await connecting;
    expect(currentBleScanOwner()).toBeNull();
  });

  it('lets go when its scan runs out with the picker still open', async () => {
    const adapter = new NativeIosBleAdapter(() => new Promise<string>(() => {}));
    void adapter.requestAndConnect().catch(() => {});
    await vi.advanceTimersByTimeAsync(0);
    expect(currentBleScanOwner()).not.toBeNull();
    await vi.advanceTimersByTimeAsync(SCAN_TIMEOUT_MS);
    expect(currentBleScanOwner()).toBeNull();
  });

  it('lets go when the climber closes the picker', async () => {
    const adapter = new NativeIosBleAdapter(() => Promise.reject(new Error('Device selection cancelled')));
    await expect(adapter.requestAndConnect()).rejects.toThrow('Device selection cancelled');
    expect(currentBleScanOwner()).toBeNull();
  });

  it('lets go when the native scan fails to start', async () => {
    nativeMock.startScan.mockRejectedValueOnce(new Error('scan failed'));
    const adapter = new NativeIosBleAdapter(() => new Promise<string>(() => {}));
    await expect(adapter.requestAndConnect()).rejects.toThrow('scan failed');
    expect(currentBleScanOwner()).toBeNull();
  });

  it('leaves the rest timer its slot', async () => {
    const restTimer = Symbol('rest-timer');
    claimBleScan(restTimer);
    const adapter = new NativeIosBleAdapter(() => Promise.resolve('board-device'));
    await adapter.requestAndConnect();
    expect(currentBleScanOwner()).toBe(restTimer);
  });
});
