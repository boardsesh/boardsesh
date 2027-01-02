import { beforeEach, expect, it, vi } from 'vitest';
import {
  QUANTUM_LEGACY_SERVICE_UUID,
  QUANTUM_METADATA_CHARACTERISTIC_UUID,
  QUANTUM_NOTIFY_CHARACTERISTIC_UUID,
  QUANTUM_REQUESTED_MTU,
  QUANTUM_STATE_CHARACTERISTIC_UUID,
  QUANTUM_WRITE_CHARACTERISTIC_UUID,
} from '@boardsesh/ble-protocol/quantum';
import type { AndroidScanBlock } from '../android-scan-access';
import type { KnownDeviceAddress } from '../known-device-addresses-store';
import type { DevicePickerFn } from '../types';

// The Quantum connect on an Android build whose scans need location.

const manager = vi.hoisted(() => ({
  startDeviceScan: vi.fn(),
  stopDeviceScan: vi.fn(),
  connectToDevice: vi.fn(),
  cancelDeviceConnection: vi.fn(async () => {}),
  cancelTransaction: vi.fn(async () => {}),
  onDeviceDisconnected: vi.fn(() => ({ remove: vi.fn() })),
}));
vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));
vi.mock('../ble-manager', () => ({ getBleManager: () => manager }));
vi.mock('../availability', () => ({ waitForBlePoweredOn: async () => true }));

const phone = vi.hoisted(() => ({
  needsLocation: true,
  block: 'location_permission' as AndroidScanBlock | null,
  known: [] as KnownDeviceAddress[],
  remember: vi.fn(async () => {}),
}));
vi.mock('../android-scan-access', () => ({
  androidScanNeedsLocation: () => phone.needsLocation,
  readAndroidScanBlock: async () => phone.block,
}));
vi.mock('../known-device-addresses-store', () => ({
  findKnownDeviceAddress: async (_kind: string, matches: (address: KnownDeviceAddress) => boolean) =>
    phone.known.find(matches) ?? null,
  rememberDeviceAddress: phone.remember,
}));

import { RNQuantumBluetoothTransport } from '../quantum-adapter';
import { readScanAccessSession } from '../scan-access-session';

const SERIAL = 'AABBCCDDEEFF';
const KNOWN: KnownDeviceAddress = { kind: 'quantum', deviceId: 'AA:01', name: `QB_${SERIAL}`, savedAt: 1 };

/** A controller that answers as a 12 x 12 "m" board at any address. */
function controllerAt(deviceId: string) {
  const metadata = new Uint8Array(41);
  metadata[34] = 1;
  metadata[36] = 12;
  metadata[38] = 12;
  const characteristics = [
    QUANTUM_NOTIFY_CHARACTERISTIC_UUID,
    QUANTUM_WRITE_CHARACTERISTIC_UUID,
    QUANTUM_STATE_CHARACTERISTIC_UUID,
    QUANTUM_METADATA_CHARACTERISTIC_UUID,
  ].map((uuid) => ({
    uuid,
    isNotifying: true,
    isWritableWithResponse: true,
    isWritableWithoutResponse: true,
    writeWithResponse: vi.fn(async () => undefined),
    writeWithoutResponse: vi.fn(async () => undefined),
    read: async () => ({ value: btoa(String.fromCharCode(...metadata)) }),
    monitor: () => ({ remove: vi.fn() }),
  }));
  const device = {
    id: deviceId,
    mtu: QUANTUM_REQUESTED_MTU,
    requestMTU: vi.fn(),
    characteristicsForService: async (service: string) =>
      service === QUANTUM_LEGACY_SERVICE_UUID ? characteristics : [],
    discoverAllServicesAndCharacteristics: vi.fn(),
  };
  device.requestMTU.mockResolvedValue(device);
  device.discoverAllServicesAndCharacteristics.mockResolvedValue(device);
  return device;
}

function transport() {
  const picker = { pick: (_deviceId: string) => {}, opened: 0 };
  const devicePicker: DevicePickerFn = (subscribe) => {
    picker.opened += 1;
    subscribe(() => {});
    return new Promise<string>((resolve) => (picker.pick = resolve));
  };
  return { adapter: new RNQuantumBluetoothTransport(devicePicker), picker };
}

beforeEach(() => {
  vi.clearAllMocks();
  phone.needsLocation = true;
  phone.block = 'location_permission';
  phone.known = [];
  manager.connectToDevice.mockReset().mockImplementation(async (deviceId: string) => controllerAt(deviceId));
});

it('connects a known controller by address, with no scan and no picker', async () => {
  phone.known = [KNOWN];
  const { adapter, picker } = transport();
  const connection = await adapter.requestAndConnect('m', SERIAL);
  expect(connection.serial).toBe(SERIAL);
  expect(manager.connectToDevice.mock.calls[0]?.[0]).toBe('AA:01');
  expect(manager.startDeviceScan).not.toHaveBeenCalled();
  expect(picker.opened).toBe(0);
  expect(phone.remember).toHaveBeenCalledWith({ kind: 'quantum', deviceId: 'AA:01', name: `QB_${SERIAL}` });
});

it("opens Android's list when the known controller does not answer", async () => {
  phone.known = [KNOWN];
  manager.connectToDevice.mockRejectedValueOnce(new Error('out of range'));
  const { adapter, picker } = transport();
  const connecting = adapter.requestAndConnect('m', SERIAL);
  await vi.waitFor(() => expect(readScanAccessSession()).toMatchObject({ target: 'quantum', opensSystemList: true }));
  readScanAccessSession()?.onPicked({ deviceId: 'AA:02', name: `QB_${SERIAL}`, rssi: -40 });
  picker.pick('AA:02');
  await connecting;
  expect(manager.connectToDevice.mock.calls.at(-1)?.[0]).toBe('AA:02');
  expect(manager.startDeviceScan).not.toHaveBeenCalled();
  expect(readScanAccessSession()).toBeNull();
});

it('gives a silent address 6 seconds before the list', async () => {
  vi.useFakeTimers();
  phone.known = [KNOWN];
  manager.connectToDevice.mockReturnValueOnce(new Promise(() => {}));
  const { adapter } = transport();
  const ended = expect(adapter.requestAndConnect('m', SERIAL)).rejects.toThrow('cancelled');
  await vi.advanceTimersByTimeAsync(5_900);
  expect(readScanAccessSession()).toBeNull();
  await vi.advanceTimersByTimeAsync(200);
  expect(readScanAccessSession()).toMatchObject({ opensSystemList: true });
  await adapter.disconnect();
  await ended;
  vi.useRealTimers();
});

it('explains itself for a controller it does not know', async () => {
  const { adapter, picker } = transport();
  const connecting = adapter.requestAndConnect('m');
  await vi.waitFor(() => expect(readScanAccessSession()).toMatchObject({ opensSystemList: false }));
  expect(manager.connectToDevice).not.toHaveBeenCalled();
  readScanAccessSession()?.onPicked({ deviceId: 'AA:02', name: `QB_${SERIAL}`, rssi: -40 });
  picker.pick('AA:02');
  await connecting;
});

it('ends when the climber disconnects while it is still reading', async () => {
  phone.known = [KNOWN];
  const { adapter } = transport();
  const connecting = adapter.requestAndConnect('m', SERIAL);
  const ended = expect(connecting).rejects.toThrow('cancelled');
  await adapter.disconnect();
  await ended;
  expect(manager.connectToDevice).not.toHaveBeenCalled();
});

it.each([
  { name: 'with location allowed', change: () => (phone.block = null) },
  { name: 'on a build that needs no location', change: () => (phone.needsLocation = false) },
])('scans as before $name', async ({ change }) => {
  change();
  phone.known = [KNOWN];
  manager.startDeviceScan.mockImplementation(
    (_services: unknown, _options: unknown, callback: (error: null, device: unknown) => void) =>
      callback(null, { id: 'AA:05', localName: `QB_${SERIAL}`, rssi: -35 }),
  );
  const { adapter } = transport();
  await adapter.requestAndConnect('m', SERIAL);
  expect(manager.startDeviceScan).toHaveBeenCalledOnce();
  expect(manager.connectToDevice.mock.calls[0]?.[0]).toBe('AA:05');
});
