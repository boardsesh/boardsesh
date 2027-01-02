// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import {
  reactNativePermissionHarness,
  resetReactNativePermissionHarness,
} from './react-native-permissions-test-harness';
import {
  installIosBluetoothAuthorization,
  nativeBluetoothAuthorizationHarness,
  resetNativeBluetoothAuthorizationHarness,
} from './native-bluetooth-authorization-test-harness';

// The scan on app open: with the real permission modules underneath, no state
// of either platform may show a system dialog, and a scan that can't run says
// nothing anywhere.

const manager = vi.hoisted(() => ({
  created: 0,
  existsAlready: false,
  needsExisting: false,
  state: vi.fn(),
  onStateChange: vi.fn(),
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
vi.mock('react-native-ble-plx', () => ({
  State: { PoweredOn: 'PoweredOn', PoweredOff: 'PoweredOff', Unknown: 'Unknown', Resetting: 'Resetting' },
}));
vi.mock('../ble-manager', () => ({
  getBleManager: () => {
    manager.created += 1;
    return manager;
  },
  hasBleManager: () => manager.existsAlready,
}));
vi.mock('../ios-silent-scan-gate', () => ({
  get IOS_SILENT_SCAN_NEEDS_EXISTING_MANAGER() {
    return manager.needsExisting;
  },
}));
vi.mock('../../../../modules/live-activity/src/index', async () => {
  const { nativeBluetoothAuthorizationHarness: harness } =
    await import('./native-bluetooth-authorization-test-harness');
  return {
    get boardBleNative() {
      return harness.nativeModule;
    },
    sessionPresenceNative: null,
  };
});
const analytics = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock('../../analytics', () => ({ track: analytics.track, capture: analytics.track }));

import { claimBleScan, currentBleScanOwner, releaseBleScan } from '../ble-scan-slot';
import { useBoardScan } from '../use-board-scan';

const { permissionsAndroid, platform } = reactNativePermissionHarness;

async function startAppOpenScan(options?: Parameters<typeof useBoardScan>[0]) {
  const hook = renderHook(() => useBoardScan(options));
  await act(async () => {
    await hook.result.current.start('app_open');
  });
  return hook;
}

function expectNothingAsked() {
  expect(permissionsAndroid.requestMultiple).not.toHaveBeenCalled();
  expect(permissionsAndroid.request).not.toHaveBeenCalled();
  expect(nativeBluetoothAuthorizationHarness.requestCount).toBe(0);
}

function expectNoScan(hook: Awaited<ReturnType<typeof startAppOpenScan>>) {
  expectNothingAsked();
  expect(manager.startDeviceScan).not.toHaveBeenCalled();
  expect(analytics.track).not.toHaveBeenCalled();
  expect(hook.result.current.status).toBe('idle');
  expect(hook.result.current.unavailableReason).toBeNull();
}

function hear(device: { id: string; name: string } | null, error: unknown = null) {
  const onDevice = manager.startDeviceScan.mock.calls.at(-1)?.[2] as (scanError: unknown, heard: unknown) => void;
  act(() => onDevice(error, device && { rssi: -50, serviceUUIDs: null, ...device }));
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  manager.created = 0;
  manager.existsAlready = false;
  manager.needsExisting = false;
  manager.state.mockResolvedValue('PoweredOn');
  manager.onStateChange.mockReturnValue({ remove: vi.fn() });
  resetReactNativePermissionHarness();
  resetNativeBluetoothAuthorizationHarness();
  const owner = currentBleScanOwner();
  if (owner) {
    releaseBleScan(owner);
  }
});

afterEach(() => vi.useRealTimers());

describe('never prompts on iOS', () => {
  beforeEach(() => {
    platform.OS = 'ios';
  });

  it.each(['notDetermined', 'denied', 'restricted'] as const)('does nothing while it is %s', async (authorization) => {
    installIosBluetoothAuthorization(authorization);
    expectNoScan(await startAppOpenScan());
    // Creating the manager is what shows the alert.
    expect(manager.created).toBe(0);
  });

  it.each([
    [
      'the read throws',
      (): string => {
        throw new Error('native');
      },
    ],
    ['the read says something unknown', () => 'maybe'],
  ])('does nothing when %s', async (_name, getBluetoothAuthorization) => {
    installIosBluetoothAuthorization('allowedAlways');
    nativeBluetoothAuthorizationHarness.nativeModule = {
      ...nativeBluetoothAuthorizationHarness.nativeModule,
      getBluetoothAuthorization,
    };
    expectNoScan(await startAppOpenScan());
    expect(manager.created).toBe(0);
  });

  it('does nothing on a binary with no read, where it cannot know', async () => {
    nativeBluetoothAuthorizationHarness.nativeModule = {};
    expectNoScan(await startAppOpenScan());
    expect(manager.created).toBe(0);
  });

  it('scans once it is allowed', async () => {
    installIosBluetoothAuthorization('allowedAlways');
    const { result } = await startAppOpenScan();
    expectNothingAsked();
    expect(result.current.status).toBe('scanning');
  });
});

describe('the fallback for iOS’s “Turn On Bluetooth” alert (ios-silent-scan-gate.ts)', () => {
  beforeEach(() => {
    platform.OS = 'ios';
    installIosBluetoothAuthorization('allowedAlways');
    manager.needsExisting = true;
  });

  it('never creates the Bluetooth manager itself', async () => {
    expectNoScan(await startAppOpenScan());
    expect(manager.created).toBe(0);
  });

  it('scans once something else has created it', async () => {
    manager.existsAlready = true;
    const { result } = await startAppOpenScan();
    expect(result.current.status).toBe('scanning');
  });

  it('leaves Android alone', async () => {
    platform.OS = 'android';
    permissionsAndroid.check.mockResolvedValue(true);
    const { result } = await startAppOpenScan();
    expect(result.current.status).toBe('scanning');
  });

  it('is off', async () => {
    const shipped = await vi.importActual<typeof import('../ios-silent-scan-gate')>('../ios-silent-scan-gate');
    expect(shipped.IOS_SILENT_SCAN_NEEDS_EXISTING_MANAGER).toBe(false);
  });
});

describe('never prompts on Android', () => {
  it.each([
    ['never asked, denied or blocked', () => permissionsAndroid.check.mockResolvedValue(false)],
    ['only half allowed', () => permissionsAndroid.check.mockResolvedValueOnce(true).mockResolvedValueOnce(false)],
    ['the check fails', () => permissionsAndroid.check.mockRejectedValue(new Error('no module'))],
  ])('does nothing when %s', async (_name, arrange) => {
    arrange();
    expectNoScan(await startAppOpenScan());
  });

  it.each([30, 31, 34])('scans on API %i once everything it needs is allowed', async (apiLevel) => {
    platform.Version = apiLevel;
    permissionsAndroid.check.mockResolvedValue(true);
    const { result } = await startAppOpenScan();
    expectNothingAsked();
    expect(result.current.status).toBe('scanning');
  });
});

describe('the scan on app open', () => {
  beforeEach(() => permissionsAndroid.check.mockResolvedValue(true));

  it('says nothing with Bluetooth off', async () => {
    manager.state.mockResolvedValue('PoweredOff');
    expectNoScan(await startAppOpenScan());
  });

  it('reports how it ended and how much it heard, and not a word about what', async () => {
    const { result } = await startAppOpenScan();
    hear({ id: 'AA:BB:CC:DD', name: 'Kilter Board#751737@3' });
    hear({ id: 'moon', name: 'MoonBoard A' });
    act(() => result.current.finish());
    // The whole payload: evidence carries device ids, names and raw records.
    expect(analytics.track.mock.calls).toEqual([
      [
        'Board Quickstart Scan Finished',
        { trigger: 'app_open', outcome: 'stopped', found_count: 1, serialless_count: 1, moonboard_count: 1 },
      ],
    ]);
  });

  it('leaves evidence on the picker’s scan, also from the same hook', async () => {
    permissionsAndroid.requestMultiple.mockResolvedValue({ BLUETOOTH_SCAN: 'granted', BLUETOOTH_CONNECT: 'granted' });
    const { result } = await startAppOpenScan();
    act(() => result.current.finish());
    await act(async () => {
      await result.current.start('picker_tap');
    });
    act(() => result.current.finish());
    await act(async () => {
      await result.current.start('app_open');
    });
    act(() => result.current.finish());
    const hasEvidence = analytics.track.mock.calls.map(([, properties]) =>
      Object.keys(properties as object).some((key) => key.startsWith('bleEvidence')),
    );
    expect(hasEvidence).toEqual([false, true, false]);
  });

  it('listens in Android’s balanced mode; a scan somebody asked for stays at full power', async () => {
    permissionsAndroid.requestMultiple.mockResolvedValue({ BLUETOOTH_SCAN: 'granted', BLUETOOTH_CONNECT: 'granted' });
    const { result } = await startAppOpenScan();
    act(() => result.current.finish());
    await act(async () => {
      await result.current.start('picker_auto');
    });
    expect(manager.startDeviceScan.mock.calls.map(([, options]) => options)).toEqual([
      { scanMode: 1, allowDuplicates: true },
      { scanMode: 2, allowDuplicates: true },
    ]);
  });

  it('asks the caller right before the radio, after every wait', async () => {
    expectNoScan(await startAppOpenScan({ mayStartRadio: () => false }));
  });

  it('keeps what it heard when the radio goes off mid-scan, without reporting Bluetooth unavailable', async () => {
    const { result } = await startAppOpenScan();
    hear({ id: 'box', name: 'Kilter Board#751737@3' });
    hear(null, new Error('BluetoothLE is powered off'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.status).toBe('done');
    expect(result.current.serials).toEqual(['751737']);
    expect(analytics.track).toHaveBeenCalledExactlyOnceWith(
      'Board Quickstart Scan Finished',
      expect.objectContaining({ trigger: 'app_open', outcome: 'error' }),
    );
  });

  it('gives the radio to the picker’s own scan, keeping what it heard', async () => {
    const appOpen = await startAppOpenScan();
    hear({ id: 'box', name: 'Kilter Board#751737@3' });
    const picker = renderHook(() => useBoardScan());
    permissionsAndroid.requestMultiple.mockResolvedValue({ BLUETOOTH_SCAN: 'granted', BLUETOOTH_CONNECT: 'granted' });
    await act(async () => {
      await picker.result.current.start('picker_auto');
    });
    expect(appOpen.result.current.status).toBe('done');
    expect(appOpen.result.current.serials).toEqual(['751737']);
    expect(picker.result.current.status).toBe('scanning');
    // Its own 15 s are over: the picker's scan must still be running.
    manager.stopDeviceScan.mockClear();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(14_999);
    });
    expect(manager.stopDeviceScan).not.toHaveBeenCalled();
  });

  it('never takes the radio from the rest timer', async () => {
    const restTimer = Symbol('rest-timer');
    claimBleScan(restTimer);
    const { result } = await startAppOpenScan();
    expect(result.current.status).toBe('busy');
    expect(manager.startDeviceScan).not.toHaveBeenCalled();
    expect(currentBleScanOwner()).toBe(restTimer);
  });
});

describe('adopt', () => {
  it('shows another scan’s boards with no radio and no event', async () => {
    permissionsAndroid.check.mockResolvedValue(true);
    const heard = await startAppOpenScan();
    hear({ id: 'box', name: 'Kilter Board#751737@3' });
    hear({ id: 'moon', name: 'MoonBoard A' });
    const { devices } = heard.result.current;
    heard.unmount();
    vi.clearAllMocks();

    const { result } = renderHook(() => useBoardScan());
    act(() => result.current.adopt({ devices }));
    expect(result.current.status).toBe('done');
    expect(result.current.devices).toBe(devices);
    expect(result.current.serials).toEqual(['751737']);
    expect(result.current.advertisedTypes.get('751737')).toBe('kilter');
    expect(manager.startDeviceScan).not.toHaveBeenCalled();
    expect(analytics.track).not.toHaveBeenCalled();
  });
});
