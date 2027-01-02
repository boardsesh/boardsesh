import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AndroidScanBlock } from '../android-scan-access';
import type { KnownDeviceAddress } from '../known-device-addresses-store';
import type { BleAdapterOptions } from '../types';
import { androidConnectError, prepareSelectedDevice } from './android-connect-device';
import { recordingTargetPicker } from './recording-target-picker';

// The board connect on an Android build whose scans need location. What a scan
// does is adapter.test.ts's business; here it is whether one runs at all.

const manager = vi.hoisted(() => ({
  startDeviceScan: vi.fn(),
  stopDeviceScan: vi.fn(async () => {}),
  connectToDevice: vi.fn(),
  cancelDeviceConnection: vi.fn(async () => {}),
  onDeviceDisconnected: vi.fn(),
  onStateChange: vi.fn(() => ({ remove: vi.fn() })),
}));
vi.mock('react-native', () => ({
  Platform: { OS: 'android', Version: 34 },
  AppState: { currentState: 'active' },
}));
vi.mock('react-native-ble-plx', () => ({ BleManager: vi.fn(), State: {} }));
vi.mock('../ble-manager', () => ({ getBleManager: () => manager }));
vi.mock('../../../../modules/live-activity/src/index', () => ({ boardBleNative: null, sessionPresenceNative: null }));
vi.mock('@boardsesh/ble-protocol', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@boardsesh/ble-protocol')>()),
  UART_WRITE_CHARACTERISTIC_UUID: 'uart-write-uuid',
}));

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

import { RNBleAdapter } from '../adapter';
import { readScanAccessSession } from '../scan-access-session';

const SERIAL = 'RETRY';
const KILTER: KnownDeviceAddress = {
  kind: 'board',
  deviceId: 'AA:BB:CC:DD:EE:01',
  name: `Kilter Board#${SERIAL}@3`,
  savedAt: 1,
};

function adapterWith(options: BleAdapterOptions = {}) {
  const { picker, record } = recordingTargetPicker();
  const { connectedDevice } = prepareSelectedDevice(manager, KILTER.deviceId);
  // Only a test that allows location may hear anything.
  manager.startDeviceScan.mockImplementation(() => {});
  manager.connectToDevice.mockImplementation(async (deviceId: string) => ({ ...connectedDevice, id: deviceId }));
  return { adapter: new RNBleAdapter(picker, 'aurora', { boardName: 'kilter', ...options }), record };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  vi.clearAllMocks();
  phone.needsLocation = true;
  phone.block = 'location_permission';
  phone.known = [];
});

describe('a board this phone knows', () => {
  it('connects by address, with no scan, and remembers it again', async () => {
    phone.known = [KILTER];
    const { adapter, record } = adapterWith();
    await adapter.requestAndConnect(SERIAL);

    expect(manager.connectToDevice).toHaveBeenCalledOnce();
    expect(manager.connectToDevice.mock.calls[0]?.[0]).toBe(KILTER.deviceId);
    expect(manager.startDeviceScan).not.toHaveBeenCalled();
    // The picker that says "looking for your board" closes by itself.
    expect(record.found).toBe(1);
    expect(phone.remember).toHaveBeenCalledExactlyOnceWith({
      kind: 'board',
      deviceId: KILTER.deviceId,
      name: KILTER.name,
    });
  });

  it('connects a MoonBoard remembered only by its Bluetooth id: its name decides nothing', async () => {
    const { adapter } = adapterWith({ boardName: 'moonboard' });
    await adapter.requestAndConnect(undefined, 'AA:BB:CC:DD:EE:02');
    expect(manager.connectToDevice.mock.calls[0]?.[0]).toBe('AA:BB:CC:DD:EE:02');
    expect(manager.startDeviceScan).not.toHaveBeenCalled();
  });

  it('asks for a serial-less box whose name it never kept: the name carries the LED encoding', async () => {
    const { adapter, record } = adapterWith();
    const connecting = adapter.requestAndConnect(undefined, 'AA:BB:CC:DD:EE:02');
    const ended = expect(connecting).rejects.toThrow('cancelled');
    await vi.waitFor(() => expect(readScanAccessSession()).toMatchObject({ opensSystemList: false }));
    expect(manager.connectToDevice).not.toHaveBeenCalled();
    record.cancel(new Error('Device selection cancelled'));
    await ended;
  });

  it('connects a serial-less box by its id under the name it was heard with', async () => {
    phone.known = [{ ...KILTER, deviceId: 'AA:BB:CC:DD:EE:02', name: 'Kilter Board' }];
    const { adapter } = adapterWith();
    const connection = await adapter.requestAndConnect(undefined, 'AA:BB:CC:DD:EE:02');
    expect(connection.deviceName).toBe('Kilter Board');
  });

  it('gives a silent address 6 seconds and no retry, then opens Android’s list', async () => {
    vi.useFakeTimers();
    phone.known = [KILTER];
    const { adapter, record } = adapterWith({ enableAndroidConnectRetry: true });
    manager.connectToDevice.mockReturnValueOnce(new Promise(() => {}));
    const connecting = adapter.requestAndConnect(SERIAL);
    const ended = expect(connecting).rejects.toThrow('cancelled');
    await vi.advanceTimersByTimeAsync(5_900);
    expect(readScanAccessSession()).toBeNull();
    await vi.advanceTimersByTimeAsync(200);
    expect(readScanAccessSession()).toMatchObject({ opensSystemList: true });
    expect(manager.connectToDevice).toHaveBeenCalledOnce();
    expect(manager.cancelDeviceConnection).toHaveBeenCalledWith(KILTER.deviceId);
    record.cancel(new Error('Device selection cancelled'));
    await ended;
    vi.useRealTimers();
  });

  it('keeps a slow board that answers after 5 seconds', async () => {
    vi.useFakeTimers();
    phone.known = [KILTER];
    const { adapter } = adapterWith();
    const { connectedDevice } = prepareSelectedDevice(manager, KILTER.deviceId);
    manager.connectToDevice.mockImplementationOnce(
      () => new Promise((resolve) => setTimeout(() => resolve(connectedDevice), 5_000)),
    );
    const connecting = adapter.requestAndConnect(SERIAL);
    await vi.advanceTimersByTimeAsync(5_100);
    expect((await connecting).deviceId).toBe(KILTER.deviceId);
    vi.useRealTimers();
  });

  it("opens Android's list when it does not answer, and connects the climber's pick", async () => {
    phone.known = [KILTER];
    const { adapter, record } = adapterWith();
    manager.connectToDevice.mockRejectedValueOnce(androidConnectError());
    const connecting = adapter.requestAndConnect(SERIAL);
    await vi.waitFor(() => expect(readScanAccessSession()).toMatchObject({ opensSystemList: true }));
    expect(record.searchEnded).toBe(1);

    readScanAccessSession()?.onPicked({ deviceId: 'AA:BB:CC:DD:EE:09', name: 'Kilter Board#RETRY@3', rssi: -40 });
    expect(record.updates.at(-1)?.map(({ deviceId }) => deviceId)).toEqual(['AA:BB:CC:DD:EE:09']);
    // In the list is not connected: that takes the picker's own choice.
    expect(manager.connectToDevice).toHaveBeenCalledOnce();
    record.pick('AA:BB:CC:DD:EE:09');
    await connecting;

    expect(manager.connectToDevice.mock.calls.at(-1)?.[0]).toBe('AA:BB:CC:DD:EE:09');
    expect(manager.startDeviceScan).not.toHaveBeenCalled();
    expect(readScanAccessSession()).toBeNull();
  });
});

describe('a board it does not know', () => {
  it('explains itself and connects to nothing', async () => {
    const { adapter, record } = adapterWith();
    const connecting = adapter.requestAndConnect();
    const ended = expect(connecting).rejects.toThrow('cancelled');
    await vi.waitFor(() =>
      expect(readScanAccessSession()).toMatchObject({ target: 'board', block: 'location_permission' }),
    );
    expect(manager.startDeviceScan).not.toHaveBeenCalled();
    expect(manager.connectToDevice).not.toHaveBeenCalled();

    record.cancel(new Error('Device selection cancelled'));
    await ended;
    expect(readScanAccessSession()).toBeNull();
  });

  it('scans into the same picker once location is allowed', async () => {
    const { adapter, record } = adapterWith();
    const connecting = adapter.requestAndConnect();
    await vi.waitFor(() => expect(readScanAccessSession()).not.toBeNull());
    readScanAccessSession()?.onAccess();
    expect(manager.startDeviceScan).toHaveBeenCalledOnce();
    expect(record.opened).toBe(1);
    record.pick(KILTER.deviceId);
    await connecting;
  });
});

describe('a phone that may scan', () => {
  it('scans for a known board too, as before', async () => {
    phone.block = null;
    phone.known = [KILTER];
    const { adapter, record } = adapterWith();
    const connecting = adapter.requestAndConnect(SERIAL);
    await vi.waitFor(() => expect(manager.startDeviceScan).toHaveBeenCalledOnce());
    expect(manager.connectToDevice).not.toHaveBeenCalled();
    record.pick(KILTER.deviceId);
    await connecting;
  });

  it('starts that scan at once, with no read before it, on a build that keeps the promise', async () => {
    phone.needsLocation = false;
    phone.known = [KILTER];
    const { adapter, record } = adapterWith();
    const connecting = adapter.requestAndConnect(SERIAL);
    await settle();
    expect(manager.startDeviceScan).toHaveBeenCalledOnce();
    expect(readScanAccessSession()).toBeNull();
    record.pick(KILTER.deviceId);
    await connecting;
  });
});
