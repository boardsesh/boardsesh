import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock the ble-protocol exports — the adapter only uses the UUID constants
// and parseSerialNumber for auto-select matching.
vi.mock('@boardsesh/ble-protocol', () => ({
  AURORA_ADVERTISED_SERVICE_UUID: 'AURORA-UUID',
  UART_SERVICE_UUID: 'UART-UUID',
  REDBEARLAB_SERVICE_UUID: 'REDBEARLAB-UUID',
  parseSerialNumber: (name?: string) => name?.match(/#([^@]+)/)?.[1] ?? undefined,
}));

// Mock the Expo native module the adapter delegates to. vi.hoisted runs
// before the vi.mock factory so the shared state is initialized in time.
type ScanListener = (payload: {
  device: { deviceId: string; name: string };
  localName: string;
  rssi: number;
  serviceUuids?: string[];
  scanId?: string;
  cachedName?: string;
  manufacturerData?: string;
  serviceData?: Record<string, string>;
}) => void;
type DisconnectListener = (payload: {
  deviceId: string;
  errorCode?: number;
  errorDomain?: string;
  errorDescription?: string;
  context?: string;
}) => void;
const harness = vi.hoisted(() => {
  const scanListeners: ScanListener[] = [];
  const disconnectListeners: DisconnectListener[] = [];
  return {
    scanListeners,
    disconnectListeners,
    nativeMock: {
      isAvailable: vi.fn().mockResolvedValue({ available: true }),
      startScan: vi.fn().mockResolvedValue(undefined),
      stopScan: vi.fn().mockResolvedValue(undefined),
      connect: vi.fn().mockResolvedValue(undefined),
      disconnect: vi.fn().mockResolvedValue(undefined),
      write: vi.fn().mockResolvedValue(undefined),
      cancelWrites: vi.fn().mockResolvedValue(undefined),
      configureBoard: vi.fn().mockResolvedValue(undefined),
      addListener: vi.fn((event: string, listener: ScanListener | DisconnectListener) => {
        if (event === 'scanResult') {
          scanListeners.push(listener as ScanListener);
          return {
            remove: () => scanListeners.splice(scanListeners.indexOf(listener as ScanListener), 1),
          };
        }
        if (event === 'disconnected') {
          disconnectListeners.push(listener as DisconnectListener);
          return {
            remove: () => disconnectListeners.splice(disconnectListeners.indexOf(listener as DisconnectListener), 1),
          };
        }
        return { remove: () => {} };
      }),
    },
  };
});
const { scanListeners, disconnectListeners, nativeMock } = harness;

vi.mock('../../../../modules/live-activity/src/index', () => ({
  boardBleNative: harness.nativeMock,
}));

import { NativeIosBleAdapter, nativeBleSupportsPreparedConnections } from '../native-ios-adapter';
import { SERIAL_RECONNECT_GRACE_MS } from '@boardsesh/ble-protocol/scan-constants';
import type { BleWriteDiagnostics, DevicePickerFn } from '../types';
import { recordingTargetPicker } from './recording-target-picker';

// A targeted connect opens the picker at the tap in its searching state (#5658).
// Tests that only care about the auto-select or the connect after it use a picker
// that stays open and never picks, standing in for that searching sheet.
const pickerThatNeverPicks: DevicePickerFn = () => new Promise<string>(() => {});

beforeEach(() => {
  vi.useFakeTimers();
  Object.values(nativeMock).forEach((fn) => {
    if ('mockClear' in fn) {
      fn.mockClear();
    }
  });
  scanListeners.length = 0;
  disconnectListeners.length = 0;
});

afterEach(() => {
  delete (nativeMock as Record<string, unknown>).prepareBoardConnection;
  delete (nativeMock as Record<string, unknown>).connectPreparedBoard;
  delete (nativeMock as Record<string, unknown>).startScanWithEvidence;
  delete (nativeMock as Record<string, unknown>).getScanEvidence;
  delete (nativeMock as Record<string, unknown>).getConnectedDevice;
  vi.useRealTimers();
});

const boardConfiguration = { boardName: 'kilter', layoutId: 1, sizeId: 1, configKey: 'kilter::1::1::wall-b' };

describe('NativeIosBleAdapter prepared connections (#7122)', () => {
  function installPreparedConnectionSurface() {
    const prepareBoardConnection = vi.fn().mockResolvedValue('attempt-a');
    const connectPreparedBoard = vi.fn().mockResolvedValue(undefined);
    Object.assign(nativeMock, { prepareBoardConnection, connectPreparedBoard });
    return { prepareBoardConnection, connectPreparedBoard };
  }

  it('requires both preparation and token-bound connect before using the new native surface', () => {
    expect(nativeBleSupportsPreparedConnections()).toBe(false);
    installPreparedConnectionSurface();
    expect(nativeBleSupportsPreparedConnections()).toBe(true);
    delete (nativeMock as Record<string, unknown>).connectPreparedBoard;
    expect(nativeBleSupportsPreparedConnections()).toBe(false);
    (nativeMock as Record<string, unknown>).connectPreparedBoard = vi.fn();
    delete (nativeMock as Record<string, unknown>).prepareBoardConnection;
    expect(nativeBleSupportsPreparedConnections()).toBe(false);
  });

  it('refuses a connect without preparation before opening the picker or scan', async () => {
    const { connectPreparedBoard } = installPreparedConnectionSurface();
    const picker = vi.fn(pickerThatNeverPicks);
    const adapter = new NativeIosBleAdapter(picker);

    await expect(adapter.requestAndConnect()).rejects.toThrow('Board connection is not prepared');

    expect(picker).not.toHaveBeenCalled();
    expect(nativeMock.startScan).not.toHaveBeenCalled();
    expect(connectPreparedBoard).not.toHaveBeenCalled();
    expect(nativeMock.connect).not.toHaveBeenCalled();
  });

  it('passes the staged attempt token to native after the device is selected', async () => {
    const { prepareBoardConnection, connectPreparedBoard } = installPreparedConnectionSurface();
    const adapter = new NativeIosBleAdapter(() => Promise.resolve('wall-b-device'));

    await adapter.prepareBoardConnection(boardConfiguration);
    await expect(adapter.requestAndConnect()).resolves.toMatchObject({ deviceId: 'wall-b-device' });

    expect(prepareBoardConnection).toHaveBeenCalledWith(boardConfiguration);
    expect(prepareBoardConnection.mock.invocationCallOrder[0]).toBeLessThan(
      nativeMock.startScan.mock.invocationCallOrder[0],
    );
    expect(connectPreparedBoard).toHaveBeenCalledWith('wall-b-device', 'attempt-a');
    expect(nativeMock.connect).not.toHaveBeenCalled();
    expect(nativeMock.configureBoard).not.toHaveBeenCalled();
    expect(nativeMock.disconnect).not.toHaveBeenCalled();
  });

  it('does not connect a late picker after this adapter prepares another board', async () => {
    const { prepareBoardConnection, connectPreparedBoard } = installPreparedConnectionSurface();
    let pickDevice: (deviceId: string) => void = () => {};
    const adapter = new NativeIosBleAdapter(() => new Promise<string>((resolve) => (pickDevice = resolve)));
    await adapter.prepareBoardConnection(boardConfiguration);
    const oldConnect = adapter.requestAndConnect().catch((error: unknown) => error);
    await Promise.resolve();
    prepareBoardConnection.mockResolvedValueOnce('attempt-b');
    await adapter.prepareBoardConnection({ ...boardConfiguration, configKey: 'kilter::1::1::wall-c' });
    pickDevice('old-wall-device');

    await expect(oldConnect).resolves.toMatchObject({ message: 'Board connection preparation superseded' });
    expect(connectPreparedBoard).not.toHaveBeenCalled();
    await expect(adapter.write(new Uint8Array([1]))).rejects.toThrow('Not connected');
  });

  it('keeps a picker tied to its token when another adapter prepares the native singleton', async () => {
    const { prepareBoardConnection, connectPreparedBoard } = installPreparedConnectionSurface();
    let pickDevice: (deviceId: string) => void = () => {};
    const adapter = new NativeIosBleAdapter(() => new Promise<string>((resolve) => (pickDevice = resolve)));
    await adapter.prepareBoardConnection(boardConfiguration);
    const oldConnect = adapter.requestAndConnect().catch((error: unknown) => error);
    await Promise.resolve();
    prepareBoardConnection.mockResolvedValueOnce('attempt-b');
    const newerAdapter = new NativeIosBleAdapter(pickerThatNeverPicks);
    await newerAdapter.prepareBoardConnection({ ...boardConfiguration, configKey: 'kilter::1::1::wall-c' });
    connectPreparedBoard.mockRejectedValueOnce(new Error('Connection attempt superseded'));
    pickDevice('old-wall-device');

    await expect(oldConnect).resolves.toMatchObject({ message: 'Connection attempt superseded' });
    expect(connectPreparedBoard).toHaveBeenCalledWith('old-wall-device', 'attempt-a');
    await expect(adapter.write(new Uint8Array([1]))).rejects.toThrow('Not connected');
  });

  it('does not connect a late picker after its adapter was disconnected', async () => {
    const { connectPreparedBoard } = installPreparedConnectionSurface();
    let pickDevice: (deviceId: string) => void = () => {};
    const adapter = new NativeIosBleAdapter(() => new Promise<string>((resolve) => (pickDevice = resolve)));
    await adapter.prepareBoardConnection(boardConfiguration);
    const connecting = adapter.requestAndConnect().catch((error: unknown) => error);
    await Promise.resolve();
    await adapter.disconnect();
    pickDevice('old-wall-device');

    await expect(connecting).resolves.toMatchObject({ message: 'Board connection preparation superseded' });
    expect(connectPreparedBoard).not.toHaveBeenCalled();
    expect(nativeMock.connect).not.toHaveBeenCalled();
  });

  it('does not track a connection superseded while its native promise was settling', async () => {
    const { prepareBoardConnection, connectPreparedBoard } = installPreparedConnectionSurface();
    let finishConnect: () => void = () => {};
    connectPreparedBoard.mockImplementationOnce(() => new Promise<void>((resolve) => (finishConnect = resolve)));
    const adapter = new NativeIosBleAdapter(() => Promise.resolve('old-wall-device'));
    await adapter.prepareBoardConnection(boardConfiguration);
    const oldConnect = adapter.requestAndConnect().catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(0);
    prepareBoardConnection.mockResolvedValueOnce('attempt-b');
    await adapter.prepareBoardConnection({ ...boardConfiguration, configKey: 'kilter::1::1::wall-c' });
    finishConnect();

    await expect(oldConnect).resolves.toMatchObject({ message: 'Board connection preparation superseded' });
    await expect(adapter.write(new Uint8Array([1]))).rejects.toThrow('Not connected');
  });

  it.each(['Device selection cancelled', 'scan failed'])('leaves preparation unbound after %s', async (message) => {
    const { prepareBoardConnection, connectPreparedBoard } = installPreparedConnectionSurface();
    const adapter = new NativeIosBleAdapter(() => Promise.reject(new Error(message)));
    await adapter.prepareBoardConnection(boardConfiguration);

    await expect(adapter.requestAndConnect()).rejects.toThrow(message);

    expect(prepareBoardConnection).toHaveBeenCalledOnce();
    expect(connectPreparedBoard).not.toHaveBeenCalled();
    expect(nativeMock.connect).not.toHaveBeenCalled();
    expect(nativeMock.stopScan).toHaveBeenCalled();
  });

  it('blocks scanning when native preparation fails', async () => {
    const { prepareBoardConnection, connectPreparedBoard } = installPreparedConnectionSurface();
    prepareBoardConnection.mockRejectedValueOnce(new Error('Cannot invalidate old pairing'));
    const adapter = new NativeIosBleAdapter(pickerThatNeverPicks);

    await expect(adapter.prepareBoardConnection(boardConfiguration)).rejects.toThrow('Cannot invalidate old pairing');
    await expect(adapter.requestAndConnect()).rejects.toThrow('Board connection is not prepared');

    expect(nativeMock.startScan).not.toHaveBeenCalled();
    expect(connectPreparedBoard).not.toHaveBeenCalled();
  });

  it('rejects an empty native token instead of falling back to an unbound connect', async () => {
    const { prepareBoardConnection } = installPreparedConnectionSurface();
    prepareBoardConnection.mockResolvedValueOnce('');
    const adapter = new NativeIosBleAdapter(pickerThatNeverPicks);

    await expect(adapter.prepareBoardConnection(boardConfiguration)).rejects.toThrow('returned no token');
    await expect(adapter.requestAndConnect()).rejects.toThrow('Board connection is not prepared');
    expect(nativeMock.startScan).not.toHaveBeenCalled();
  });
});

describe('NativeIosBleAdapter preparation on older binaries (#7122)', () => {
  it('disconnects the native singleton before staging even with no JS-owned device', async () => {
    const adapter = new NativeIosBleAdapter(() => Promise.resolve('wall-b-device'));

    await adapter.prepareBoardConnection(boardConfiguration);
    await adapter.requestAndConnect();

    expect(nativeMock.disconnect).toHaveBeenCalledOnce();
    expect(nativeMock.configureBoard).toHaveBeenCalledWith(boardConfiguration);
    expect(nativeMock.disconnect.mock.invocationCallOrder[0]).toBeLessThan(
      nativeMock.configureBoard.mock.invocationCallOrder[0],
    );
    expect(nativeMock.configureBoard.mock.invocationCallOrder[0]).toBeLessThan(
      nativeMock.startScan.mock.invocationCallOrder[0],
    );
    expect(nativeMock.connect).toHaveBeenCalledWith('wall-b-device');
  });

  it('waits for native disconnect before overwriting the old configuration', async () => {
    let finishDisconnect: () => void = () => {};
    nativeMock.disconnect.mockImplementationOnce(() => new Promise<void>((resolve) => (finishDisconnect = resolve)));
    const adapter = new NativeIosBleAdapter(pickerThatNeverPicks);
    const preparing = adapter.prepareBoardConnection(boardConfiguration);

    expect(nativeMock.configureBoard).not.toHaveBeenCalled();
    await expect(adapter.requestAndConnect()).rejects.toThrow('Board connection is not prepared');
    finishDisconnect();
    await preparing;
    expect(nativeMock.configureBoard).toHaveBeenCalledWith(boardConfiguration);
  });

  it.each(['disconnect', 'configureBoard'] as const)('blocks scanning when legacy %s fails', async (method) => {
    nativeMock[method].mockRejectedValueOnce(new Error('Preparation failed'));
    const adapter = new NativeIosBleAdapter(pickerThatNeverPicks);

    await expect(adapter.prepareBoardConnection(boardConfiguration)).rejects.toThrow('Preparation failed');
    await expect(adapter.requestAndConnect()).rejects.toThrow('Board connection is not prepared');

    expect(nativeMock.startScan).not.toHaveBeenCalled();
    expect(nativeMock.connect).not.toHaveBeenCalled();
  });
});

describe('NativeIosBleAdapter scan timeout', () => {
  it('keeps an empty picker open with the scan stopped when nothing is discovered within 30s', async () => {
    // Picker that subscribes and stays open until the climber cancels it.
    const onScanStopped = vi.fn();
    let cancelPicker: (error: Error) => void = () => {};
    const adapter = new NativeIosBleAdapter(
      (subscribe) =>
        new Promise<string>((_resolve, reject) => {
          subscribe(() => {}, onScanStopped);
          cancelPicker = reject;
        }),
    );
    let settledWith: unknown = 'pending';
    const connectPromise = adapter.requestAndConnect().then(
      (connection) => (settledWith = connection),
      (error: unknown) => (settledWith = error),
    );
    // Let microtasks settle (startScan is async).
    await Promise.resolve();
    await Promise.resolve();

    vi.advanceTimersByTime(30_000);
    // Advance past any chained promise resolutions in the timeout handler.
    await vi.runAllTimersAsync();

    // The scan window closed empty: the picker drops its spinner for the empty
    // state (tips, Scan again) instead of the connect failing under it (#5654).
    expect(nativeMock.stopScan).toHaveBeenCalled();
    expect(onScanStopped).toHaveBeenCalledOnce();
    expect(settledWith).toBe('pending');

    cancelPicker(new Error('Device selection cancelled'));
    await connectPromise;
    expect((settledWith as Error).message).toBe('Device selection cancelled');
    expect(nativeMock.connect).not.toHaveBeenCalled();
  });

  it("does NOT reject the picker when devices have been discovered (user just hasn't picked yet)", async () => {
    // Returns a promise that resolves only when we call manualPick later —
    // mirrors the user tapping a device in the picker UI after scan times out.
    let manualPick: (deviceId: string) => void = () => {};
    const adapter = new NativeIosBleAdapter(
      () =>
        new Promise<string>((resolve) => {
          manualPick = resolve;
        }),
    );
    const connectPromise = adapter.requestAndConnect();
    await Promise.resolve();

    // Emit a scan result before the timeout fires.
    scanListeners[0]?.({
      device: { deviceId: 'dev-1', name: 'Kilter A1B2C3' },
      localName: 'Kilter A1B2C3',
      rssi: -60,
    });

    vi.advanceTimersByTime(30_000);
    await vi.runAllTimersAsync();

    // Picker promise must still be live — user can still pick the device
    // that was discovered before the timeout.
    manualPick('dev-1');
    await connectPromise;

    expect(nativeMock.connect).toHaveBeenCalledWith('dev-1');
  });

  const needleAdvert = {
    device: { deviceId: 'needle-dev', name: 'Garage Wall#NEEDLE-SERIAL@3' },
    localName: 'Garage Wall#NEEDLE-SERIAL@3',
    rssi: -50,
  };

  it('opens the picker at the tap in its searching state and keeps the list back until the grace ends (#5658)', async () => {
    const { picker, record } = recordingTargetPicker();
    const adapter = new NativeIosBleAdapter(picker);
    let settledWith: unknown = 'pending';
    void adapter.requestAndConnect('NEEDLE-SERIAL').then(
      (connection) => (settledWith = connection),
      (error: unknown) => (settledWith = error),
    );

    // Mounted at the tap, searching for the saved board, not a blank wait.
    expect(record.opened).toBe(1);
    expect(record.targetSearch).toBeDefined();
    await Promise.resolve();

    // The list does not take over before the grace window ends (#3609).
    await vi.advanceTimersByTimeAsync(SERIAL_RECONNECT_GRACE_MS - 1);
    expect(record.searchEnded).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(record.searchEnded).toBe(1);
    expect(record.opened).toBe(1);

    // With nothing ever discovered, the scan timeout stops the spinner and
    // leaves the picker up for its empty state, rather than failing (#5654).
    await vi.advanceTimersByTimeAsync(30_000);
    expect(record.scanStopped).toBe(1);
    expect(record.searchEnded).toBe(1);
    expect(settledWith).toBe('pending');
  });

  it('lets the user pick the saved board once the grace window has switched to the list', async () => {
    const { picker, record } = recordingTargetPicker();
    const adapter = new NativeIosBleAdapter(picker);
    const connectPromise = adapter.requestAndConnect('NEEDLE-SERIAL');
    await Promise.resolve();

    await vi.advanceTimersByTimeAsync(SERIAL_RECONNECT_GRACE_MS);
    expect(record.searchEnded).toBe(1);

    // The board finally advertises after the list took over: it shows up as a
    // pickable device (auto-select has stopped), and the climber taps it.
    scanListeners[0]?.(needleAdvert);
    expect(record.found).toBe(0);
    expect(nativeMock.connect).not.toHaveBeenCalled();
    record.pick('needle-dev');
    await vi.runAllTimersAsync();
    await connectPromise;

    expect(nativeMock.connect).toHaveBeenCalledWith('needle-dev');
  });

  it('auto-selects the saved board while searching, closes the picker and settles once (#3609, #5658)', async () => {
    const { picker, record } = recordingTargetPicker();
    const adapter = new NativeIosBleAdapter(picker);
    const connectPromise = adapter.requestAndConnect('NEEDLE-SERIAL');
    await Promise.resolve();

    // 6s in: past the old 4s grace, still inside the current one.
    await vi.advanceTimersByTimeAsync(6_000);
    scanListeners[0]?.(needleAdvert);

    const connection = await connectPromise;
    expect(connection.deviceId).toBe('needle-dev');
    expect(record.found).toBe(1);
    expect(record.searchEnded).toBe(0);
    // The picker's own reject on close did not beat the auto-select.
    expect(nativeMock.connect).toHaveBeenCalledTimes(1);

    // The grace window and the scan timeout change nothing afterwards.
    await vi.advanceTimersByTimeAsync(30_000);
    expect(record.found).toBe(1);
    expect(record.searchEnded).toBe(0);
    expect(record.scanStopped).toBe(0);
  });

  it('lists a late match after "Search for any board" instead of auto-selecting it (#5658)', async () => {
    const { picker, record } = recordingTargetPicker();
    const adapter = new NativeIosBleAdapter(picker);
    const connectPromise = adapter.requestAndConnect('NEEDLE-SERIAL');
    await Promise.resolve();

    record.targetSearch?.searchAnyBoard();
    expect(record.searchEnded).toBe(1);
    // Idempotent: a second tap, and the grace window later, do nothing more.
    record.targetSearch?.searchAnyBoard();
    await vi.advanceTimersByTimeAsync(SERIAL_RECONNECT_GRACE_MS);
    expect(record.searchEnded).toBe(1);

    scanListeners[0]?.(needleAdvert);
    expect(record.found).toBe(0);
    expect(record.updates.at(-1)?.map((device) => device.deviceId)).toEqual(['needle-dev']);
    expect(nativeMock.connect).not.toHaveBeenCalled();

    record.pick('needle-dev');
    await vi.runAllTimersAsync();
    const connection = await connectPromise;
    expect(connection.deviceId).toBe('needle-dev');
  });
});

describe('NativeIosBleAdapter connect flow', () => {
  it('auto-selects a discovered device matching targetSerial', async () => {
    const adapter = new NativeIosBleAdapter(pickerThatNeverPicks);
    const connectPromise = adapter.requestAndConnect('A1B2C3');
    await Promise.resolve();

    scanListeners[0]?.({
      device: { deviceId: 'dev-9', name: 'Kilter Board#A1B2C3@3' },
      localName: 'Kilter Board#A1B2C3@3',
      rssi: -55,
    });
    await vi.runAllTimersAsync();
    await connectPromise;

    expect(nativeMock.connect).toHaveBeenCalledWith('dev-9');
    expect(nativeMock.startScan).toHaveBeenCalledWith(['AURORA-UUID']);
  });

  it('deduplicates repeated board names even when native reports a different device id', async () => {
    let manualPick: (deviceId: string) => void = () => {};
    const seenDeviceIdsByUpdate: string[][] = [];
    const adapter = new NativeIosBleAdapter(
      (subscribe) =>
        new Promise<string>((resolve) => {
          manualPick = resolve;
          subscribe((devices) => {
            seenDeviceIdsByUpdate.push(devices.map((device) => device.deviceId));
          });
        }),
    );
    const connectPromise = adapter.requestAndConnect();
    await Promise.resolve();
    await Promise.resolve();

    scanListeners[0]?.({
      device: { deviceId: 'first-native-id', name: 'Kilter Board#751737@3' },
      localName: 'Kilter Board#751737@3',
      rssi: -50,
    });
    scanListeners[0]?.({
      device: { deviceId: 'second-native-id', name: 'Kilter Board#751737@3' },
      localName: 'Kilter Board#751737@3',
      rssi: -45,
    });

    manualPick('second-native-id');
    await vi.runAllTimersAsync();
    await connectPromise;

    expect(seenDeviceIdsByUpdate).toEqual([[], ['first-native-id'], ['second-native-id']]);
    expect(nativeMock.connect).toHaveBeenCalledWith('second-native-id');
  });

  it('replaces an unnamed row when a later scan response adds the board name', async () => {
    let manualPick: (deviceId: string) => void = () => {};
    const seenDevicesByUpdate: Array<Array<{ deviceId: string; name?: string }>> = [];
    const adapter = new NativeIosBleAdapter(
      (subscribe) =>
        new Promise<string>((resolve) => {
          manualPick = resolve;
          subscribe((devices) => {
            seenDevicesByUpdate.push(devices.map((device) => ({ deviceId: device.deviceId, name: device.name })));
          });
        }),
    );
    const connectPromise = adapter.requestAndConnect();
    await Promise.resolve();
    await Promise.resolve();

    scanListeners[0]?.({
      device: { deviceId: 'late-name-device', name: '' },
      localName: '',
      rssi: -50,
    });
    scanListeners[0]?.({
      device: { deviceId: 'late-name-device', name: 'Kilter Board#751737@3' },
      localName: 'Kilter Board#751737@3',
      rssi: -45,
    });

    manualPick('late-name-device');
    await vi.runAllTimersAsync();
    await connectPromise;

    expect(seenDevicesByUpdate).toEqual([
      [],
      [{ deviceId: 'late-name-device', name: undefined }],
      [{ deviceId: 'late-name-device', name: 'Kilter Board#751737@3' }],
    ]);
  });

  it('lists two bare-name boxes as two rows and connects to the one picked (#5601)', async () => {
    let manualPick: (deviceId: string) => void = () => {};
    const seenDeviceIdsByUpdate: string[][] = [];
    const adapter = new NativeIosBleAdapter(
      (subscribe) =>
        new Promise<string>((resolve) => {
          manualPick = resolve;
          subscribe((devices) => {
            seenDeviceIdsByUpdate.push(devices.map((device) => device.deviceId));
          });
        }),
    );
    const connectPromise = adapter.requestAndConnect();
    await Promise.resolve();
    await Promise.resolve();

    scanListeners[0]?.({
      device: { deviceId: 'wall-a', name: 'Kilter Board' },
      localName: 'Kilter Board',
      rssi: -50,
    });
    scanListeners[0]?.({
      device: { deviceId: 'wall-b', name: 'Kilter Board' },
      localName: 'Kilter Board',
      rssi: -65,
    });

    manualPick('wall-a');
    await vi.runAllTimersAsync();
    await connectPromise;

    expect(seenDeviceIdsByUpdate.at(-1)).toEqual(['wall-a', 'wall-b']);
    expect(nativeMock.connect).toHaveBeenCalledWith('wall-a');
  });

  it('does not mask the original failure when stopScan rejects in the cleanup path', async () => {
    nativeMock.stopScan.mockRejectedValueOnce(new Error('bluetooth turned off'));
    const adapter = new NativeIosBleAdapter(() => Promise.reject(new Error('Device selection cancelled')));

    // Must surface the user-cancel, not the stopScan error — otherwise the
    // hook misclassifies the cancel and pops a spurious failure alert.
    await expect(adapter.requestAndConnect()).rejects.toThrow('Device selection cancelled');
  });

  it('flushes the native write queue when an in-flight write is aborted', async () => {
    const adapter = new NativeIosBleAdapter(pickerThatNeverPicks);
    const connectPromise = adapter.requestAndConnect('A1B2C3');
    await Promise.resolve();
    scanListeners[0]?.({
      device: { deviceId: 'dev-9', name: 'Kilter Board#A1B2C3@3' },
      localName: 'Kilter Board#A1B2C3@3',
      rssi: -55,
    });
    await vi.runAllTimersAsync();
    await connectPromise;

    let rejectNativeWrite!: (error: Error) => void;
    nativeMock.write.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectNativeWrite = reject;
        }),
    );
    const abortController = new AbortController();
    const writePromise = adapter.write(new Uint8Array([0x01]), abortController.signal);
    await Promise.resolve();

    abortController.abort();
    expect(nativeMock.cancelWrites).toHaveBeenCalled();

    // The native queue rejects the cancelled write with its own error; the
    // adapter normalises it to AbortError so callers treat it as cancellation.
    rejectNativeWrite(new Error('BLE write cancelled'));
    await expect(writePromise).rejects.toMatchObject({ name: 'AbortError' });
  });

  // Disconnect Bluetooth when driving ends frees the board but keeps its
  // pairing, so the Live Activity bulb can reconnect to it.
  it('keeps the native pairing when asked, on a binary that can', async () => {
    const native = nativeMock as typeof nativeMock & { disconnectKeepingBoard?: ReturnType<typeof vi.fn> };
    native.disconnectKeepingBoard = vi.fn().mockResolvedValue(undefined);
    try {
      const adapter = new NativeIosBleAdapter(pickerThatNeverPicks);
      adapter.adoptConnection('adopted-dev');
      await adapter.disconnect({ keepBoard: true });
      expect(native.disconnectKeepingBoard).toHaveBeenCalledOnce();
      expect(nativeMock.disconnect).not.toHaveBeenCalled();

      adapter.adoptConnection('adopted-dev');
      await adapter.disconnect();
      expect(nativeMock.disconnect).toHaveBeenCalledOnce();
    } finally {
      delete native.disconnectKeepingBoard;
    }
  });

  it('forgets the board as before on a binary without the keeping disconnect', async () => {
    const adapter = new NativeIosBleAdapter(pickerThatNeverPicks);
    adapter.adoptConnection('adopted-dev');
    await adapter.disconnect({ keepBoard: true });
    expect(nativeMock.disconnect).toHaveBeenCalledOnce();
  });

  it('does not call native.disconnect on a never-connected adapter', async () => {
    const adapter = new NativeIosBleAdapter(pickerThatNeverPicks);

    await expect(adapter.disconnect()).resolves.toBeUndefined();
    expect(nativeMock.disconnect).not.toHaveBeenCalled();
  });

  it('skips native.disconnect after the device self-cleaned on a disconnected event', async () => {
    const adapter = new NativeIosBleAdapter(pickerThatNeverPicks);
    const connectPromise = adapter.requestAndConnect('A1B2C3');
    await Promise.resolve();
    scanListeners[0]?.({
      device: { deviceId: 'dev-9', name: 'Kilter Board#A1B2C3@3' },
      localName: 'Kilter Board#A1B2C3@3',
      rssi: -55,
    });
    await vi.runAllTimersAsync();
    await connectPromise;

    // The native side reports the board dropped — the adapter self-cleans and
    // nulls connectedDeviceId.
    disconnectListeners[0]?.({ deviceId: 'dev-9' });

    // A blind native.disconnect() here could cancel a connection a newer
    // adapter adopted after this one was abandoned, so it must be skipped.
    await adapter.disconnect();
    expect(nativeMock.disconnect).not.toHaveBeenCalled();
  });

  it('calls native.disconnect after adoptConnection while still tracking a device', async () => {
    const adapter = new NativeIosBleAdapter(pickerThatNeverPicks);

    adapter.adoptConnection('adopted-dev');
    await adapter.disconnect();

    expect(nativeMock.disconnect).toHaveBeenCalled();
  });

  it('adoptConnection wires writes and the disconnect callback without scanning', async () => {
    const adapter = new NativeIosBleAdapter(pickerThatNeverPicks);

    adapter.adoptConnection('adopted-dev');
    await adapter.write(new Uint8Array([0x01, 0x02]));
    expect(nativeMock.write).toHaveBeenCalled();
    expect(nativeMock.startScan).not.toHaveBeenCalled();

    const onDisconnect = vi.fn();
    adapter.onDisconnect(onDisconnect);
    disconnectListeners[0]?.({ deviceId: 'adopted-dev' });
    expect(onDisconnect).toHaveBeenCalled();
  });

  it('forwards the native disconnect reason fields as BleDisconnectInfo', () => {
    const adapter = new NativeIosBleAdapter(pickerThatNeverPicks);

    adapter.adoptConnection('adopted-dev');
    const onDisconnect = vi.fn();
    adapter.onDisconnect(onDisconnect);
    // Shaped like an iOS peer-terminated drop (CBError code 7) — what a takeover
    // of the last-connection-wins board looks like once the Swift layer attaches
    // the NSError.
    disconnectListeners[0]?.({
      deviceId: 'adopted-dev',
      errorCode: 7,
      errorDomain: 'CBErrorDomain',
      errorDescription: 'The specified device has disconnected from us.',
    });

    expect(onDisconnect).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'native-ios',
        iosErrorCode: 7,
        errorDomain: 'CBErrorDomain',
        description: 'The specified device has disconnected from us.',
      }),
    );
  });

  it('forwards a write-stall context marker when the native layer caused the drop', () => {
    const adapter = new NativeIosBleAdapter(pickerThatNeverPicks);

    adapter.adoptConnection('adopted-dev');
    const onDisconnect = vi.fn();
    adapter.onDisconnect(onDisconnect);
    disconnectListeners[0]?.({ deviceId: 'adopted-dev', context: 'write_stall_budget_exhausted' });

    expect(onDisconnect).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'native-ios', context: 'write_stall_budget_exhausted' }),
    );
  });
});

describe('NativeIosBleAdapter on newer binaries (adoption surface present)', () => {
  beforeEach(() => {
    (nativeMock as Record<string, unknown>).getConnectedDevice = vi.fn().mockResolvedValue(null);
  });
  afterEach(() => {
    delete (nativeMock as Record<string, unknown>).getConnectedDevice;
  });

  it('scans unfiltered and filters scan results in JS so MoonBoards surface', async () => {
    let manualPick: (deviceId: string) => void = () => {};
    const seenDeviceIds: string[] = [];
    const adapter = new NativeIosBleAdapter(
      (subscribe) =>
        new Promise<string>((resolve) => {
          manualPick = resolve;
          subscribe((devices) => {
            seenDeviceIds.splice(0, seenDeviceIds.length, ...devices.map((device) => device.deviceId));
          });
        }),
      'moonboard',
    );
    const connectPromise = adapter.requestAndConnect();
    await Promise.resolve();
    await Promise.resolve();

    // Unfiltered scan on the newer surface — a native UUID filter would hide
    // MoonBoards, which don't reliably advertise the UART UUID.
    expect(nativeMock.startScan).toHaveBeenCalledWith([]);

    // A MoonBoard with no advertised UUIDs must surface; a nameless device
    // advertising nothing board-like must not.
    scanListeners[0]?.({
      device: { deviceId: 'moon-1', name: 'MoonBoard A1' },
      localName: 'MoonBoard A1',
      rssi: -40,
    });
    scanListeners[0]?.({
      device: { deviceId: 'mystery', name: '' },
      localName: '',
      rssi: -30,
    });

    expect(seenDeviceIds).toEqual(['moon-1']);

    manualPick('moon-1');
    await vi.runAllTimersAsync();
    await connectPromise;
    expect(nativeMock.connect).toHaveBeenCalledWith('moon-1');
  });

  it('uses the Aurora service filter and drops unrelated devices on Aurora scans', async () => {
    let manualPick: (deviceId: string) => void = () => {};
    const seenDeviceIds: string[] = [];
    const adapter = new NativeIosBleAdapter(
      (subscribe) =>
        new Promise<string>((resolve) => {
          manualPick = resolve;
          subscribe((devices) => {
            seenDeviceIds.splice(0, seenDeviceIds.length, ...devices.map((device) => device.deviceId));
          });
        }),
      'aurora',
    );
    const connectPromise = adapter.requestAndConnect();
    await Promise.resolve();
    await Promise.resolve();

    expect(nativeMock.startScan).toHaveBeenCalledWith(['AURORA-UUID']);

    scanListeners[0]?.({
      device: { deviceId: 'airpods', name: "Marco's AirPods #1" },
      localName: "Marco's AirPods #1",
      rssi: -30,
      serviceUuids: [],
    });
    scanListeners[0]?.({
      device: { deviceId: 'aurora-1', name: 'Kilter Board#751737@3' },
      localName: 'Kilter Board#751737@3',
      rssi: -40,
      serviceUuids: ['AURORA-UUID'],
    });

    expect(seenDeviceIds).toEqual(['aurora-1']);

    manualPick('aurora-1');
    await vi.runAllTimersAsync();
    await connectPromise;
    expect(nativeMock.connect).toHaveBeenCalledWith('aurora-1');
  });
});

describe('NativeIosBleAdapter on older binaries (no adoption surface)', () => {
  beforeEach(() => {
    // Older native binary: getConnectedDevice absent → no unfiltered scan, so
    // MoonBoard must filter on BOTH controller generations.
    delete (nativeMock as Record<string, unknown>).getConnectedDevice;
  });

  it('filters a MoonBoard scan on both the UART and RedBearLab services', async () => {
    const adapter = new NativeIosBleAdapter(
      (subscribe) =>
        new Promise<string>(() => {
          subscribe(() => {});
        }),
      'moonboard',
    );
    void adapter.requestAndConnect();
    await Promise.resolve();
    await Promise.resolve();

    // Original RedBearLab MoonBoards advertise their own service, newer ones the
    // Nordic UART service — without an unfiltered scan we must list both.
    expect(nativeMock.startScan).toHaveBeenCalledWith(['UART-UUID', 'REDBEARLAB-UUID']);
  });
});

// ── Per-write transport diagnostics (#3230) ─────────────────────────────────

describe('NativeIosBleAdapter write diagnostics', () => {
  // A representative full-fidelity native diagnostics payload (iOS reports the
  // whole flow-control story). Shape-only — the adapter stores it verbatim.
  const sampleDiagnostics: BleWriteDiagnostics = {
    origin: 'native',
    writeType: 'withoutResponse',
    chunkSize: 244,
    chunkCount: 3,
    negotiatedMaxWriteWithoutResponse: 244,
    parkCount: 1,
    peripheralIsReadyFired: true,
    lastResumeSource: 'callback',
    maxParkMs: 12,
    totalParkMs: 12,
    watchdogTripped: false,
    durationMs: 40,
  };

  afterEach(() => {
    // Some cases attach the newer-binary getLastWriteDiagnostics; keep the
    // default native mock (old binary) clean for the next test.
    delete (nativeMock as Record<string, unknown>).getLastWriteDiagnostics;
  });

  it('stores the diagnostics the native write resolves on success', async () => {
    const adapter = new NativeIosBleAdapter(pickerThatNeverPicks);
    adapter.adoptConnection('adopted-dev');
    nativeMock.write.mockResolvedValueOnce(sampleDiagnostics);

    await adapter.write(new Uint8Array([0x01, 0x02]));

    await expect(adapter.getLastWriteDiagnostics()).resolves.toEqual(sampleDiagnostics);
  });

  it('records null (not undefined) when an old binary resolves no diagnostics', async () => {
    const adapter = new NativeIosBleAdapter(pickerThatNeverPicks);
    adapter.adoptConnection('adopted-dev');
    nativeMock.write.mockResolvedValueOnce(undefined);

    await expect(adapter.write(new Uint8Array([0x01]))).resolves.toBeUndefined();
    await expect(adapter.getLastWriteDiagnostics()).resolves.toBeNull();
  });

  it('fetches the native stash and rethrows when a write rejects on a newer binary', async () => {
    const adapter = new NativeIosBleAdapter(pickerThatNeverPicks);
    adapter.adoptConnection('adopted-dev');
    const writeError = new Error('write_timeout');
    nativeMock.write.mockRejectedValueOnce(writeError);
    const getStash = vi.fn().mockResolvedValue(sampleDiagnostics);
    (nativeMock as Record<string, unknown>).getLastWriteDiagnostics = getStash;

    await expect(adapter.write(new Uint8Array([0x01]))).rejects.toBe(writeError);
    expect(getStash).toHaveBeenCalledOnce();
    await expect(adapter.getLastWriteDiagnostics()).resolves.toEqual(sampleDiagnostics);
  });

  it('rethrows without a stash fetch when a write rejects on an old binary', async () => {
    // The default native mock has no getLastWriteDiagnostics — the old-binary
    // case where the reject path must not attempt (and must not throw from) a fetch.
    const adapter = new NativeIosBleAdapter(pickerThatNeverPicks);
    adapter.adoptConnection('adopted-dev');
    const writeError = new Error('write_timeout');
    nativeMock.write.mockRejectedValueOnce(writeError);

    await expect(adapter.write(new Uint8Array([0x01]))).rejects.toBe(writeError);
    await expect(adapter.getLastWriteDiagnostics()).resolves.toBeNull();
  });
});

describe('NativeIosBleAdapter connect diagnostics (#3480)', () => {
  afterEach(() => {
    delete (nativeMock as Record<string, unknown>).getLastConnectDiagnostics;
  });

  // Drive requestAndConnect to the point native.connect is invoked by
  // auto-selecting a device advertising the target serial.
  const driveConnect = (adapter: NativeIosBleAdapter, serial: string): Promise<unknown> => {
    const promise = adapter.requestAndConnect(serial).catch((error: Error) => error);
    void Promise.resolve().then(() => {
      scanListeners[0]?.({
        device: { deviceId: 'dev-1', name: `Kilter Board#${serial}@3` },
        localName: `Kilter Board#${serial}@3`,
        rssi: -55,
      });
    });
    return promise;
  };

  it('fetches the native stash and rethrows when a connect rejects on a newer binary', async () => {
    const adapter = new NativeIosBleAdapter(pickerThatNeverPicks);
    const connectError = new Error('UART service was not found');
    nativeMock.connect.mockRejectedValueOnce(connectError);
    const getStash = vi.fn().mockResolvedValue({ discoveredServices: ['AURORA-UUID'] });
    (nativeMock as Record<string, unknown>).getLastConnectDiagnostics = getStash;

    const connectPromise = driveConnect(adapter, 'A1B2C3');
    await vi.runAllTimersAsync();

    expect(await connectPromise).toBe(connectError);
    expect(getStash).toHaveBeenCalledOnce();
    await expect(adapter.getLastConnectDiagnostics()).resolves.toEqual({ discoveredServices: ['AURORA-UUID'] });
  });

  it('rethrows without a stash fetch when a connect rejects on an old binary', async () => {
    // Default native mock has no getLastConnectDiagnostics — the old-binary case
    // where the reject path must not attempt (or throw from) a fetch.
    const adapter = new NativeIosBleAdapter(pickerThatNeverPicks);
    const connectError = new Error('UART service was not found');
    nativeMock.connect.mockRejectedValueOnce(connectError);

    const connectPromise = driveConnect(adapter, 'A1B2C3');
    await vi.runAllTimersAsync();

    expect(await connectPromise).toBe(connectError);
    await expect(adapter.getLastConnectDiagnostics()).resolves.toBeNull();
  });

  it('clears stale connect diagnostics on a subsequent successful connect', async () => {
    const adapter = new NativeIosBleAdapter(pickerThatNeverPicks);
    const getStash = vi.fn().mockResolvedValue({ discoveredServices: [] });
    (nativeMock as Record<string, unknown>).getLastConnectDiagnostics = getStash;

    // First attempt fails and stashes diagnostics.
    nativeMock.connect.mockRejectedValueOnce(new Error('UART service was not found'));
    const firstAttempt = driveConnect(adapter, 'A1B2C3');
    await vi.runAllTimersAsync();
    await firstAttempt;
    await expect(adapter.getLastConnectDiagnostics()).resolves.toEqual({ discoveredServices: [] });

    // Second attempt succeeds — the stale diagnostics must be dropped.
    const secondAttempt = driveConnect(adapter, 'A1B2C3');
    await vi.runAllTimersAsync();
    await secondAttempt;
    await expect(adapter.getLastConnectDiagnostics()).resolves.toBeNull();
  });
});

// ── Asking for Bluetooth at the connect tap, not at launch ───────────────────

describe('NativeIosBleAdapter.isAvailable on binaries that ask at the first scan', () => {
  // The climber's answer once asked; `authorization` is what the native read
  // returns right now.
  let authorization = 'notDetermined';
  let answer = 'allowedAlways';
  const getBluetoothAuthorization = vi.fn(() => authorization);
  const requestBluetoothAuthorization = vi.fn(async () => {
    if (authorization === 'notDetermined') {
      authorization = answer;
    }
    return authorization;
  });

  beforeEach(() => {
    authorization = 'notDetermined';
    answer = 'allowedAlways';
    getBluetoothAuthorization.mockClear();
    requestBluetoothAuthorization.mockClear();
    Object.assign(nativeMock, { getBluetoothAuthorization, requestBluetoothAuthorization });
  });

  afterEach(() => {
    const binary = nativeMock as Record<string, unknown>;
    delete binary.getBluetoothAuthorization;
    delete binary.requestBluetoothAuthorization;
  });

  it('asks before reading availability, so an Allow carries on into the scan', async () => {
    const adapter = new NativeIosBleAdapter(pickerThatNeverPicks);

    await expect(adapter.isAvailable()).resolves.toBe(true);

    expect(requestBluetoothAuthorization).toHaveBeenCalledOnce();
    expect(requestBluetoothAuthorization.mock.invocationCallOrder[0]).toBeLessThan(
      nativeMock.isAvailable.mock.invocationCallOrder[0],
    );
  });

  it.each(['denied', 'restricted'])('is unavailable after %s, without asking native for its state', async (refusal) => {
    answer = refusal;
    const adapter = new NativeIosBleAdapter(pickerThatNeverPicks);

    await expect(adapter.isAvailable()).resolves.toBe(false);
    expect(nativeMock.isAvailable).not.toHaveBeenCalled();
  });

  it('does not ask again once the climber has answered', async () => {
    authorization = 'allowedAlways';
    const adapter = new NativeIosBleAdapter(pickerThatNeverPicks);

    await expect(adapter.isAvailable()).resolves.toBe(true);
    expect(requestBluetoothAuthorization).not.toHaveBeenCalled();
  });

  it('keeps the old path on a binary without the authorization surface', async () => {
    const binary = nativeMock as Record<string, unknown>;
    delete binary.getBluetoothAuthorization;
    delete binary.requestBluetoothAuthorization;
    nativeMock.isAvailable.mockResolvedValueOnce({ available: false });
    const adapter = new NativeIosBleAdapter(pickerThatNeverPicks);

    await expect(adapter.isAvailable()).resolves.toBe(false);
    expect(nativeMock.isAvailable).toHaveBeenCalledOnce();
  });
});

describe('native controller evidence scan ownership', () => {
  it('retains prepared-connect discovery evidence when the first write disconnects before live diagnostics', async () => {
    const preparedResult = {
      deviceId: 'controller',
      preparationToken: 'evidence-attempt',
      connectionGeneration: 7,
      controllerEvidence: {
        deviceId: 'controller',
        connectionGeneration: 7,
        advertisementStatus: 'not_observed',
        discoveredServices: ['6e400001-b5a3-f393-e0a9-e50e24dcca9e'],
        discoveryMode: 'targeted',
        discoveryOutcome: 'complete',
        writeServiceUuid: '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
        writeCharacteristicUuid: '6e400002-b5a3-f393-e0a9-e50e24dcca9e',
      },
    };
    const getConnectedDevice = vi.fn().mockResolvedValue(null);
    Object.assign(nativeMock, {
      prepareBoardConnection: vi.fn().mockResolvedValue('evidence-attempt'),
      connectPreparedBoard: vi.fn().mockResolvedValue(preparedResult),
      getConnectedDevice,
    });
    const adapter = new NativeIosBleAdapter(() => Promise.resolve('controller'), 'moonboard');
    await adapter.prepareBoardConnection(boardConfiguration);
    const connection = await adapter.requestAndConnect();
    nativeMock.write.mockImplementationOnce(async () => {
      disconnectListeners[0]({ deviceId: 'controller', errorCode: 7 });
      throw new Error('initial write dropped');
    });
    await expect(adapter.write(new Uint8Array([1]))).rejects.toThrow('initial write dropped');
    expect(connection.evidence).toMatchObject({
      selectedDeviceId: 'controller',
      discoveredServices: preparedResult.controllerEvidence.discoveredServices,
      discoveryMode: 'targeted',
      discoveryOutcome: 'complete',
      writeServiceUuid: preparedResult.controllerEvidence.writeServiceUuid,
      writeCharacteristicUuid: preparedResult.controllerEvidence.writeCharacteristicUuid,
    });
    expect(adapter.getControllerEvidence()).toMatchObject(connection.evidence!);
    expect(getConnectedDevice).not.toHaveBeenCalled();
  });

  it('does not fail a successful prepared connection when the native evidence envelope is incomplete', async () => {
    Object.assign(nativeMock, {
      prepareBoardConnection: vi.fn().mockResolvedValue('evidence-attempt'),
      connectPreparedBoard: vi.fn().mockResolvedValue({
        deviceId: 'controller',
        preparationToken: 'evidence-attempt',
        connectionGeneration: 7,
      }),
    });
    const adapter = new NativeIosBleAdapter(() => Promise.resolve('controller'), 'moonboard');
    await adapter.prepareBoardConnection(boardConfiguration);
    const connection = await adapter.requestAndConnect();
    expect(connection.deviceId).toBe('controller');
    expect(connection.evidence?.discoveredServices).toBeUndefined();
    await expect(adapter.write(new Uint8Array([1]))).resolves.toBeUndefined();
  });

  it.each([
    { deviceId: 'different-controller', preparationToken: 'evidence-attempt', connectionGeneration: 7 },
    { deviceId: 'controller', preparationToken: 'different-attempt', connectionGeneration: 7 },
    { deviceId: 'controller', preparationToken: 'evidence-attempt', connectionGeneration: 8 },
  ])('ignores mismatched prepared-connect discovery envelopes: %j', async (binding) => {
    Object.assign(nativeMock, {
      prepareBoardConnection: vi.fn().mockResolvedValue('evidence-attempt'),
      connectPreparedBoard: vi.fn().mockResolvedValue({
        ...binding,
        controllerEvidence: {
          deviceId: 'controller',
          connectionGeneration: 7,
          advertisementStatus: 'not_observed',
          discoveredServices: ['wrong-generation-service'],
          discoveryOutcome: 'complete',
        },
      }),
    });
    const adapter = new NativeIosBleAdapter(() => Promise.resolve('controller'), 'moonboard');
    await adapter.prepareBoardConnection(boardConfiguration);
    const connection = await adapter.requestAndConnect();
    expect(connection.evidence?.discoveredServices).toBeUndefined();
    expect(connection.evidence?.discoveryOutcome).toBeUndefined();
    await expect(adapter.write(new Uint8Array([1]))).resolves.toBeUndefined();
  });

  it.each([31, 61])(
    'retains the selected thirty-first board from %i picker devices when native omitted it',
    async (deviceCount) => {
      const startScanWithEvidence = vi.fn().mockResolvedValue(undefined);
      const getScanEvidence = vi.fn(async (scanId: string) => ({
        version: 1,
        scanId,
        complete: true,
        droppedCount: 1,
        devices: Array.from({ length: 30 }, (_, index) => ({
          deviceId: `board-${index}`,
          localName: 'MoonBoard',
          serviceUuids: [],
          advertisementStatus: 'observed',
          observedAt: '2026-11-24T10:00:00.000Z',
          truncated: false,
        })),
      }));
      Object.assign(nativeMock, { startScanWithEvidence, getScanEvidence });
      let selectDevice: (deviceId: string) => void = () => {};
      const adapter = new NativeIosBleAdapter(
        () => new Promise<string>((resolve) => (selectDevice = resolve)),
        'moonboard',
      );
      const connecting = adapter.requestAndConnect();
      await Promise.resolve();
      const scanId = startScanWithEvidence.mock.calls[0][1] as string;
      for (let index = 0; index < deviceCount; index += 1) {
        scanListeners[0]({
          device: { deviceId: `board-${index}`, name: 'MoonBoard' },
          localName: 'MoonBoard',
          cachedName: 'Cached controller label',
          serviceUuids: ['6e400001-b5a3-f393-e0a9-e50e24dcca9e'],
          serviceData: index === 30 ? { '0000fff0-0000-1000-8000-00805f9b34fb': '00'.repeat(600) } : undefined,
          manufacturerData: index === 30 ? '000031' : '000000',
          rssi: -60,
          scanId,
        });
      }
      selectDevice('board-30');
      const connection = await connecting;
      expect(connection.evidence?.scan.devices.find((device) => device.deviceId === 'board-30')).toMatchObject({
        localName: 'MoonBoard',
        cachedName: 'Cached controller label',
        manufacturerData: '000031',
        serviceUuids: ['6e400001-b5a3-f393-e0a9-e50e24dcca9e'],
        serviceData: { '0000fff0-0000-1000-8000-00805f9b34fb': '00'.repeat(512) },
        originalLengths: { 'serviceData.0000fff0-0000-1000-8000-00805f9b34fb': 1200 },
        truncated: true,
        handleKind: 'ios_uuid',
      });
      expect(connection.evidence?.scan.devices.length).toBeLessThanOrEqual(30);
      expect(connection.evidence?.scan.capability).toBe('supported');
      expect(connection.evidence?.scan.droppedCount).toBeGreaterThanOrEqual(1);
      expect(getScanEvidence).toHaveBeenCalledWith(scanId, 'board-30');
    },
  );

  it('ignores buffered results from an older scan before auto-selection', async () => {
    const startScanWithEvidence = vi.fn().mockResolvedValue(undefined);
    const getScanEvidence = vi.fn().mockResolvedValue(null);
    Object.assign(nativeMock, { startScanWithEvidence, getScanEvidence });
    const { picker, record } = recordingTargetPicker();
    const adapter = new NativeIosBleAdapter(picker, 'moonboard');
    const connecting = adapter.requestAndConnect(undefined, 'saved-controller');
    await Promise.resolve();
    const scanId = startScanWithEvidence.mock.calls[0][1] as string;
    const emit = scanListeners[0];
    emit({
      device: { deviceId: 'saved-controller', name: 'MoonBoard A' },
      localName: 'MoonBoard A',
      serviceUuids: [],
      rssi: -60,
      scanId: 'previous-scan',
    });
    await Promise.resolve();
    expect(nativeMock.connect).not.toHaveBeenCalled();
    expect(record.updates.at(-1)).toEqual([]);
    emit({
      device: { deviceId: 'saved-controller', name: 'MoonBoard A' },
      localName: 'MoonBoard A',
      cachedName: 'Old cached name',
      serviceUuids: [],
      rssi: -60,
      scanId,
    });
    await expect(connecting).resolves.toMatchObject({ deviceId: 'saved-controller' });
    expect(adapter.getControllerEvidence()?.scan.devices[0]).toMatchObject({
      localName: 'MoonBoard A',
      cachedName: 'Old cached name',
    });
    delete (nativeMock as Record<string, unknown>).startScanWithEvidence;
    delete (nativeMock as Record<string, unknown>).getScanEvidence;
  });

  it('does not add an asynchronous native diagnostics lookup before returning the connected handle', async () => {
    const getConnectedDevice = vi.fn(() => new Promise<never>(() => {}));
    Object.assign(nativeMock, { getConnectedDevice });
    const adapter = new NativeIosBleAdapter(() => Promise.resolve('controller'), 'moonboard');
    await expect(adapter.requestAndConnect()).resolves.toMatchObject({ deviceId: 'controller' });
    expect(getConnectedDevice).not.toHaveBeenCalled();
    delete (nativeMock as Record<string, unknown>).getConnectedDevice;
  });
});
