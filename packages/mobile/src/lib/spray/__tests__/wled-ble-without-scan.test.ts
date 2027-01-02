import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AndroidScanBlock } from '../../ble/android-scan-access';
import type { KnownDeviceAddress } from '../../ble/known-device-addresses-store';

// Spraywall lights on an Android build whose scans need location. The link
// itself is wled-ble-native.test.ts's: here it is which address gets one.

const mocks = vi.hoisted(() => ({
  scan: vi.fn(),
  connect: vi.fn(),
  erased: null as null | (() => void),
  clear: vi.fn(async () => {}),
  block: 'location_permission' as AndroidScanBlock | null,
  known: [] as KnownDeviceAddress[],
}));
vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  AppState: { addEventListener: () => ({ remove: vi.fn() }) },
}));
vi.mock('../../ble/ble-manager', () => ({
  getBleManager: () => ({
    startDeviceScan: mocks.scan,
    stopDeviceScan: vi.fn(),
    connectToDevice: mocks.connect,
    cancelDeviceConnection: vi.fn(async () => {}),
    onDeviceDisconnected: () => ({ remove: vi.fn() }),
  }),
}));
vi.mock('../../ble/availability', () => ({ waitForBlePoweredOn: async () => true }));
vi.mock('../../ble/use-ble-permissions', () => ({ requestBleRuntimePermissions: async () => true }));
vi.mock('../../ble/background-safe-timeout', () => ({ setBackgroundSafeTimeout: () => () => {} }));
vi.mock('../../privacy/privacy-cache', () => ({
  getCredentialGeneration: () => 0,
  subscribeToCredentialChanges: () => {},
}));
vi.mock('../spray-wall-led-cache', () => ({
  subscribeSprayWallLedCacheErased: (listener: () => void) => {
    mocks.erased = listener;
  },
}));
vi.mock('../../ble/android-scan-access', () => ({
  androidScanNeedsLocation: () => true,
  readAndroidScanBlock: async () => mocks.block,
}));
vi.mock('../../ble/known-device-addresses-store', () => ({
  clearKnownDeviceAddresses: mocks.clear,
  findKnownDeviceAddress: async (_kind: string, matches: (address: KnownDeviceAddress) => boolean) =>
    mocks.known.find(matches) ?? null,
  rememberDeviceAddress: async () => {},
}));

import { discoverWledBluetooth, nativeWledBleDriver } from '../wled-ble-native';

const CONTROLLER = 'wled-aabbccddeeff';
const unreachable = new Error('out of range');

beforeEach(() => {
  vi.clearAllMocks();
  mocks.erased?.();
  mocks.clear.mockClear();
  mocks.block = 'location_permission';
  mocks.known = [];
  mocks.connect.mockRejectedValue(unreachable);
});

describe('looking for a controller to link', () => {
  it('says what Android wants instead of scanning', async () => {
    await expect(discoverWledBluetooth()).rejects.toMatchObject({
      code: 'unavailable',
      block: 'location_permission',
    });
    expect(mocks.scan).not.toHaveBeenCalled();
  });

  it("goes straight to the one picked in Android's list", async () => {
    await discoverWledBluetooth(undefined, 'AA:01').catch(() => {});
    expect(mocks.connect.mock.calls[0]?.[0]).toBe('AA:01');
    expect(mocks.scan).not.toHaveBeenCalled();
  });
});

describe('lighting a climb', () => {
  it('uses the address this phone linked before', async () => {
    mocks.known = [{ kind: 'wled', deviceId: 'AA:01', key: CONTROLLER, savedAt: 1 }];
    await expect(nativeWledBleDriver.probe(`wled-ble:${CONTROLLER}`)).rejects.toBeInstanceOf(Error);
    expect(mocks.connect.mock.calls[0]?.[0]).toBe('AA:01');
    expect(mocks.scan).not.toHaveBeenCalled();
  });

  it('fails without a scan or a question when it has none', async () => {
    await expect(nativeWledBleDriver.probe(`wled-ble:${CONTROLLER}`)).rejects.toBeInstanceOf(Error);
    expect(mocks.connect).not.toHaveBeenCalled();
    expect(mocks.scan).not.toHaveBeenCalled();
  });
});

it('forgets the addresses with the wall’s lights', () => {
  mocks.erased?.();
  expect(mocks.clear).toHaveBeenCalledExactlyOnceWith('wled');
});
