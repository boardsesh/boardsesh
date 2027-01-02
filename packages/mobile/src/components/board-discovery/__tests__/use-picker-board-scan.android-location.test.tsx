// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AndroidScanBlock } from '../../../lib/ble/android-scan-access';

// The picker's In range slot composed with the real scan, on an Android build
// that may not scan without location. Only the platform edges are stand-ins.

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
}));
const phone = vi.hoisted(() => ({ block: 'location_permission' as AndroidScanBlock | null }));
vi.mock('../../../lib/ble/android-scan-access', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/ble/android-scan-access')>()),
  androidScanNeedsLocation: () => true,
  readAndroidScanBlock: async () => phone.block,
}));
vi.mock('../../../lib/ble/use-ble-permissions', () => ({
  hasAndroidBleScanPermissions: async () => true,
  requestBleRuntimePermissionStatus: async () => 'granted',
}));
const radio = vi.hoisted(() => ({ startDeviceScan: vi.fn(), stopDeviceScan: vi.fn(async () => {}) }));
vi.mock('../../../lib/ble/ble-manager', () => ({ getBleManager: () => radio }));
vi.mock('../../../lib/ble/availability', () => ({ waitForBlePoweredOn: async () => true }));
vi.mock('../../../lib/ble/bluetooth-unavailable', () => ({
  readBluetoothUnavailableReason: async () => 'unknown',
  trackBluetoothUnavailable: vi.fn(),
}));
vi.mock('../../../lib/analytics', () => ({ track: vi.fn(), capture: vi.fn() }));
vi.mock('../../../lib/ble/transport-runtime', () => ({ bluetoothTransport: () => undefined }));
vi.mock('../../../lib/ble/bluetooth-status-store', () => ({ useBluetoothConnectedStatus: () => false }));
vi.mock('../../../lib/ble/bluetooth-authorization', () => ({
  readBluetoothAuthorization: () => null,
  hasBluetoothAuthorizationRead: () => false,
}));
vi.mock('../../../lib/open-app-settings', () => ({ openAppSettings: vi.fn() }));
vi.mock('../../../lib/graphql/hooks', () => ({
  useBoardsBySerialNumbers: () => ({
    data: undefined,
    isLoading: false,
    isError: false,
    fetchStatus: 'idle',
    refetch: vi.fn(),
  }),
}));
vi.mock('../../../lib/ble/use-my-board-serial-configs', () => ({
  useMyBoardSerialConfigs: () => ({ data: [], isResolving: false }),
}));
vi.mock('../../../lib/ble/recognized-board-devices-store', () => ({
  useRecognizedBoardDevices: () => [],
  indexRecognizedBoardDevices: () => new Map(),
  normalizeBoardDeviceId: (deviceId: string) => deviceId.trim().toUpperCase(),
}));

const { usePickerBoardScan } = await import('../use-picker-board-scan');

const flush = () =>
  act(async () => {
    for (let tick = 0; tick < 10; tick += 1) {
      await Promise.resolve();
    }
  });

async function openPicker() {
  const { result } = renderHook(() => usePickerBoardScan({ focused: true, autoStart: true, knownBoards: [] }));
  await flush();
  return result;
}

beforeEach(() => {
  phone.block = 'location_permission';
  radio.startDeviceScan.mockClear();
});

describe('the In range slot when Android wants location first', () => {
  it('waits for a tap, and only then says what is missing', async () => {
    const slot = await openPicker();
    expect(slot.current).toMatchObject({ phase: 'tap_to_scan', scanBlock: null });
    act(() => slot.current.start());
    await flush();
    expect(slot.current).toMatchObject({ phase: 'needs_location', scanBlock: 'location_permission' });
    expect(radio.startDeviceScan).not.toHaveBeenCalled();
  });

  it('shows a box picked in Android’s list as if a scan had heard it', async () => {
    const slot = await openPicker();
    act(() => slot.current.start());
    await flush();
    act(() => expect(slot.current.addPicked({ deviceId: 'AA:01', name: 'MoonBoard A1', rssi: -40 })).toBe(true));
    await flush();
    expect(slot.current).toMatchObject({ phase: 'done', scanBlock: null });
    expect(slot.current.rows).toMatchObject([{ kind: 'moonboard' }]);
    // The climber named the box: no second one is waiting to be heard.
    expect(slot.current.listenedLongEnough()).toBe(true);
  });

  it('keeps the ways on after a pick that is no board', async () => {
    const slot = await openPicker();
    act(() => slot.current.start());
    await flush();
    // The panel says so; a box heard by its service alone has no name at all.
    act(() => expect(slot.current.addPicked({ deviceId: 'AA:02', name: 'Galaxy Buds', rssi: -40 })).toBe(false));
    act(() => expect(slot.current.addPicked({ deviceId: 'AA:03', rssi: -40 })).toBe(false));
    await flush();
    expect(slot.current).toMatchObject({ phase: 'needs_location', rows: [] });
  });

  it('scans once location is allowed', async () => {
    const slot = await openPicker();
    act(() => slot.current.start());
    await flush();
    phone.block = null;
    act(() => slot.current.start());
    await flush();
    expect(slot.current.phase).toBe('scanning');
    expect(radio.startDeviceScan).toHaveBeenCalledOnce();
  });
});
