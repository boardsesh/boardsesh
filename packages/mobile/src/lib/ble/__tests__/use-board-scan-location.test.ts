// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import {
  reactNativePermissionHarness,
  resetReactNativePermissionHarness,
} from './react-native-permissions-test-harness';

// The In range scan on an Android build without the `neverForLocation`
// promise, with the real permission and gate modules underneath.

const manager = vi.hoisted(() => ({
  state: vi.fn(async () => 'PoweredOn'),
  onStateChange: vi.fn(() => ({ remove: vi.fn() })),
  startDeviceScan: vi.fn(),
  stopDeviceScan: vi.fn(),
}));
vi.mock('react-native', async () => {
  const { reactNativePermissionHarness: harness } = await import('./react-native-permissions-test-harness');
  return {
    Platform: harness.platform,
    PermissionsAndroid: harness.permissionsAndroid,
    TurboModuleRegistry: { get: () => null },
  };
});
vi.mock('react-native-ble-plx', () => ({ State: { PoweredOn: 'PoweredOn', PoweredOff: 'PoweredOff' } }));
vi.mock('../ble-manager', () => ({ getBleManager: () => manager }));
vi.mock('../../../../modules/live-activity/src/index', () => ({ boardBleNative: null, sessionPresenceNative: null }));
vi.mock('../../analytics', () => ({ track: vi.fn(), capture: vi.fn() }));
const installed = vi.hoisted(() => ({ neverForLocation: false as boolean | null, locationOn: true }));
vi.mock('../../../../modules/companion-pairing/src/index', () => ({
  // No answer: a binary from before the module.
  isCompanionPairingInstalled: () => installed.neverForLocation !== null,
  isScanNeverForLocation: () => installed.neverForLocation,
}));
vi.mock('../android-location-services', () => ({ getAndroidLocationServicesState: async () => installed.locationOn }));

import { currentBleScanOwner, releaseBleScan } from '../ble-scan-slot';
import { useBoardScan, type BoardScanTrigger } from '../use-board-scan';

const { permissionsAndroid } = reactNativePermissionHarness;

/** Bluetooth is allowed; location is what the test says. */
function allowLocation(fine: boolean) {
  permissionsAndroid.check.mockImplementation(
    async (permission: string) => permission !== 'ACCESS_FINE_LOCATION' || fine,
  );
}

async function start(trigger: BoardScanTrigger) {
  const hook = renderHook(() => useBoardScan());
  await act(async () => {
    await hook.result.current.start(trigger);
  });
  return hook.result.current;
}

beforeEach(() => {
  vi.clearAllMocks();
  resetReactNativePermissionHarness();
  installed.neverForLocation = false;
  installed.locationOn = true;
  allowLocation(false);
  const owner = currentBleScanOwner();
  if (owner) {
    releaseBleScan(owner);
  }
});

describe('a tap', () => {
  it.each([
    { reason: 'location_permission', locationOn: true },
    { reason: 'location_off', locationOn: false },
  ])('says $reason instead of starting a scan Android would refuse', async ({ reason, locationOn }) => {
    installed.locationOn = locationOn;
    expect(await start('picker_tap')).toMatchObject({ status: 'unavailable', unavailableReason: reason });
    expect(manager.startDeviceScan).not.toHaveBeenCalled();
    expect(currentBleScanOwner()).toBeNull();
    expect(permissionsAndroid.requestMultiple.mock.calls.flat(2)).not.toContain('ACCESS_FINE_LOCATION');
  });

  it('scans with precise location allowed', async () => {
    allowLocation(true);
    expect((await start('picker_tap')).status).toBe('scanning');
  });
});

describe('the scan on app open', () => {
  it('stays quiet: no scan, no question, nothing shown', async () => {
    expect(await start('app_open')).toMatchObject({ status: 'idle', unavailableReason: null });
    expect(manager.startDeviceScan).not.toHaveBeenCalled();
    expect(permissionsAndroid.requestMultiple).not.toHaveBeenCalled();
  });

  it('runs with precise location allowed', async () => {
    allowLocation(true);
    await start('app_open');
    expect(manager.startDeviceScan).toHaveBeenCalledOnce();
  });
});

it.each([true, null])('scans without location where the promise still stands or is unknown (%s)', async (flag) => {
  installed.neverForLocation = flag;
  installed.locationOn = false;
  expect((await start('picker_tap')).status).toBe('scanning');
});
