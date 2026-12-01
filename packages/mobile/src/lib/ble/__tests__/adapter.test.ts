import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { BleAdapterOptions, DevicePickerFn, DevicePickerTargetSearch, BoardScanFamily } from '../types';
import { recordingTargetPicker } from './recording-target-picker';

// ── Hoisted mocks (available inside vi.mock factories) ──────────────────

const mockBleManager = vi.hoisted(() => ({
  state: vi.fn(),
  startDeviceScan: vi.fn(),
  stopDeviceScan: vi.fn(),
  connectToDevice: vi.fn(),
  cancelDeviceConnection: vi.fn(),
  onDeviceDisconnected: vi.fn(),
  onStateChange: vi.fn(),
}));

// Platform + app state the adapter reads before each inter-chunk delay (#7025).
// Defaults to a foregrounded iOS app, which keeps the delay the other tests
// rely on; the #7025 tests flip it per case.
const mockRuntime = vi.hoisted(() => ({
  platformOs: 'ios' as 'ios' | 'android',
  appState: 'active' as 'active' | 'background' | 'inactive',
}));

// ── Module mocks ────────────────────────────────────────────────────────

vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return mockRuntime.platformOs;
    },
  },
  AppState: {
    get currentState() {
      return mockRuntime.appState;
    },
  },
}));

vi.mock('react-native-ble-plx', () => ({
  BleManager: vi.fn(),
  State: {
    PoweredOn: 'PoweredOn',
    PoweredOff: 'PoweredOff',
    Unknown: 'Unknown',
    Resetting: 'Resetting',
    Unauthorized: 'Unauthorized',
    Unsupported: 'Unsupported',
  },
}));

vi.mock('../ble-manager', () => ({
  getBleManager: () => mockBleManager,
}));

// bluetooth-authorization reads the iOS-only BoardBle module (and importing the
// real module index loads expo-modules-core). Null is Android, web, or a binary
// without the module: the paths this suite covers, unchanged by the
// ask-at-first-scan work.
// SessionPresence is the Android module whose native `delay` keeps the scan and
// power-on watchdogs running while Android has paused JS timers (#7038). Null by
// default (iOS, or a binary without it); the #7038 tests install one.
const mockNativeModules = vi.hoisted(() => ({
  sessionPresenceNative: null as { delay?: (ms: number) => Promise<void> } | null,
}));
vi.mock('../../../../modules/live-activity/src/index', () => ({
  boardBleNative: null,
  get sessionPresenceNative() {
    return mockNativeModules.sessionPresenceNative;
  },
}));

vi.mock('@boardsesh/ble-protocol', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@boardsesh/ble-protocol')>();
  return {
    AURORA_ADVERTISED_SERVICE_UUID: 'aurora-uuid',
    UART_SERVICE_UUID: 'uart-uuid',
    UART_WRITE_CHARACTERISTIC_UUID: 'uart-write-uuid',
    REDBEARLAB_SERVICE_UUID: 'redbearlab-uuid',
    REDBEARLAB_WRITE_CHARACTERISTIC_UUID: 'redbearlab-write-uuid',
    splitMessages: vi.fn((passedData: Uint8Array) => [passedData]),
    // Real chunk-sizing maths so the #3230 assertions (mtu 247 → 244, fallback
    // 23 → 20) exercise the actual clamp the adapter passes to splitMessages.
    MAX_BLUETOOTH_MESSAGE_SIZE: 20,
    effectiveChunkSizeForMtu: (mtu: number) => Math.min(Math.max(mtu - 3, 20), 244),
    INTER_CHUNK_DELAY_MS: 0,
    parseSerialNumber: actual.parseSerialNumber,
    isRetryableAndroidConnectError: actual.isRetryableAndroidConnectError,
    blePlxErrorCodes: actual.blePlxErrorCodes,
    BleWriteDisconnectedError: actual.BleWriteDisconnectedError,
  };
});

// ── Import after mocks ─────────────────────────────────────────────────

import { RNBleAdapter } from '../adapter';
import { HIGH_POWER_BOARD_SCAN_OPTIONS } from '../scan-options';
import { SCAN_TIMEOUT_MS, SERIAL_RECONNECT_GRACE_MS } from '@boardsesh/ble-protocol/scan-constants';
import { splitMessages, blePlxErrorCodes, BleWriteDisconnectedError } from '@boardsesh/ble-protocol';
import { State } from 'react-native-ble-plx';

// ── Helpers ─────────────────────────────────────────────────────────────

function createMockDevicePicker(): DevicePickerFn {
  return vi.fn();
}

function androidConnectError(errorCode = 201, androidErrorCode?: number): Error {
  const error = new Error('Android GATT connect failed') as Error & {
    errorCode: number;
    androidErrorCode: number | null;
    iosErrorCode: null;
  };
  error.name = 'BleError';
  error.errorCode = errorCode;
  error.androidErrorCode = androidErrorCode ?? null;
  error.iosErrorCode = null;
  return error;
}

function setupSelectedDevice(deviceId = 'retry-device') {
  const devicePicker = vi.fn<DevicePickerFn>(() => Promise.resolve(deviceId));
  mockBleManager.startDeviceScan.mockImplementation(
    (_uuids: unknown, _opts: unknown, callback: (error: unknown, device: unknown) => void) => {
      callback(null, {
        id: deviceId,
        localName: 'Kilter Board#RETRY@3',
        name: 'Kilter Board#RETRY@3',
        rssi: -40,
        serviceUUIDs: ['aurora-uuid'],
      });
    },
  );
  mockBleManager.onDeviceDisconnected.mockReturnValue({ remove: vi.fn() });

  const characteristic = {
    uuid: 'uart-write-uuid',
    isWritableWithoutResponse: true,
    writeWithoutResponse: vi.fn().mockResolvedValue(undefined),
    writeWithResponse: vi.fn().mockResolvedValue(undefined),
  };
  const deviceWithServices = {
    id: deviceId,
    characteristicsForService: vi.fn().mockResolvedValue([characteristic]),
    discoverAllServicesAndCharacteristics: vi.fn().mockReturnThis(),
  };
  const connectedDevice = {
    id: deviceId,
    mtu: 23,
    requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
    discoverAllServicesAndCharacteristics: vi.fn().mockResolvedValue(deviceWithServices),
  };
  return { devicePicker, connectedDevice, deviceWithServices };
}

// Wires up the scan → auto-pick → connect → discover flow for a single board so
// a test only has to supply the per-service characteristic lookup. The adapter
// is returned NOT yet connected so callers can either await
// requestAndConnect() (success) or assert on its rejection (no write char).
function setupConnectableAdapter(
  family: BoardScanFamily,
  deviceId: string,
  characteristicsForService: ReturnType<typeof vi.fn>,
  options?: BleAdapterOptions,
): RNBleAdapter {
  mockBleManager.cancelDeviceConnection.mockResolvedValue(undefined);
  mockBleManager.onDeviceDisconnected.mockReturnValue({ remove: vi.fn() });

  // The scan is unfiltered; isLikelyBoardDevice keeps board-like results. Aurora
  // boards are given the advertised service UUID here; MoonBoards a name only.
  const scanName = family === 'aurora' ? 'Kilter Board#TEST@3' : 'MoonBoard A1';
  const serviceUUIDs = family === 'aurora' ? ['aurora-uuid'] : undefined;
  mockBleManager.startDeviceScan.mockImplementation(
    (_uuids: unknown, _opts: unknown, callback: (error: unknown, device: unknown) => void) => {
      callback(null, { id: deviceId, localName: scanName, name: scanName, rssi: -40, serviceUUIDs });
    },
  );

  const mockDeviceWithServices = {
    id: deviceId,
    characteristicsForService,
    requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
    discoverAllServicesAndCharacteristics: vi.fn().mockReturnThis(),
  };
  mockBleManager.connectToDevice.mockResolvedValue({
    id: deviceId,
    requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
    discoverAllServicesAndCharacteristics: vi.fn().mockReturnValue(mockDeviceWithServices),
  });

  return new RNBleAdapter(() => Promise.resolve(deviceId), family, options);
}

// Connects a single board the way setupConnectableAdapter does, but hands back
// the requestMTU + write mock fns so the #3230 MTU/chunking tests can control
// negotiation and assert on the chunk size. `connectedDeviceMtu` is the value
// read on the requestMTU-rejection fallback (`connected.mtu`).
function setupWriteDiagnosticsAdapter(
  family: BoardScanFamily,
  requestMtuFn: ReturnType<typeof vi.fn>,
  connectedDeviceMtu?: number,
  options?: BleAdapterOptions,
): {
  adapter: RNBleAdapter;
  requestMtuFn: ReturnType<typeof vi.fn>;
  writeFn: ReturnType<typeof vi.fn>;
  writeWithResponseFn: ReturnType<typeof vi.fn>;
} {
  const deviceId = `write-diag-${family}-device`;
  const writeFn = vi.fn().mockResolvedValue(undefined);
  const writeWithResponseFn = vi.fn().mockResolvedValue(undefined);
  const characteristic = {
    uuid: 'uart-write-uuid',
    isWritableWithoutResponse: true,
    writeWithoutResponse: writeFn,
    writeWithResponse: writeWithResponseFn,
  };
  const mockDeviceWithServices = {
    id: deviceId,
    characteristicsForService: vi.fn().mockResolvedValue([characteristic]),
    requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
    discoverAllServicesAndCharacteristics: vi.fn().mockReturnThis(),
  };
  mockBleManager.connectToDevice.mockResolvedValue({
    id: deviceId,
    mtu: connectedDeviceMtu,
    requestMTU: requestMtuFn,
    discoverAllServicesAndCharacteristics: vi.fn().mockReturnValue(mockDeviceWithServices),
  });
  mockBleManager.onDeviceDisconnected.mockReturnValue({ remove: vi.fn() });

  const scanName = family === 'aurora' ? 'Kilter Board#TEST@3' : 'MoonBoard A1';
  const serviceUUIDs = family === 'aurora' ? ['aurora-uuid'] : undefined;
  mockBleManager.startDeviceScan.mockImplementation(
    (_uuids: unknown, _opts: unknown, callback: (error: unknown, device: unknown) => void) => {
      callback(null, { id: deviceId, localName: scanName, name: scanName, rssi: -40, serviceUUIDs });
    },
  );

  return {
    adapter: new RNBleAdapter(() => Promise.resolve(deviceId), family, options),
    requestMtuFn,
    writeFn,
    writeWithResponseFn,
  };
}

// ── Tests ───────────────────────────────────────────────────────────────

describe('RNBleAdapter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockBleManager.onStateChange.mockReturnValue({ remove: vi.fn() });
    mockRuntime.platformOs = 'ios';
    mockRuntime.appState = 'active';
    mockNativeModules.sessionPresenceNative = null;
  });

  it('captures Android connection transport before the first write and clears on disconnect', async () => {
    const { adapter } = setupWriteDiagnosticsAdapter('aurora', vi.fn().mockResolvedValue({ mtu: 247 }));
    expect(await adapter.getConnectionDiagnostics()).toBeNull();
    await adapter.requestAndConnect();
    expect(await adapter.getConnectionDiagnostics()).toMatchObject({
      chosenWriteType: 'withoutResponse',
      supportsWriteWithoutResponse: true,
      negotiatedMtu: 247,
      chunkSize: 244,
    });
    await adapter.disconnect();
    expect(await adapter.getConnectionDiagnostics()).toBeNull();
  });

  it('reports acknowledged board preference and survives a throwing diagnostic callback', async () => {
    const { adapter, writeWithResponseFn } = setupWriteDiagnosticsAdapter(
      'aurora',
      vi.fn().mockResolvedValue({ mtu: 247 }),
      undefined,
      {
        preferWriteWithResponse: true,
        onDiagnosticPhase: () => {
          throw new Error('telemetry unavailable');
        },
      },
    );
    await adapter.requestAndConnect();
    expect(await adapter.getConnectionDiagnostics()).toMatchObject({ chosenWriteType: 'withResponse' });
    await adapter.write(new Uint8Array([1, 2]));
    expect(writeWithResponseFn).toHaveBeenCalledOnce();
  });

  describe('isAvailable', () => {
    it('returns true when bluetooth state is PoweredOn', async () => {
      mockBleManager.state.mockResolvedValue(State.PoweredOn);
      const adapter = new RNBleAdapter(createMockDevicePicker());

      const available = await adapter.isAvailable();

      expect(available).toBe(true);
      expect(mockBleManager.state).toHaveBeenCalledOnce();
    });

    it('returns false when bluetooth state is PoweredOff', async () => {
      mockBleManager.state.mockResolvedValue(State.PoweredOff);
      const adapter = new RNBleAdapter(createMockDevicePicker());

      const available = await adapter.isAvailable();

      expect(available).toBe(false);
    });

    it('returns false when bluetooth state is Unknown', async () => {
      vi.useFakeTimers();
      try {
        mockBleManager.state.mockResolvedValue(State.Unknown);
        const adapter = new RNBleAdapter(createMockDevicePicker());

        const availablePromise = adapter.isAvailable();
        await vi.advanceTimersByTimeAsync(2_500);
        const available = await availablePromise;

        expect(available).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });

    it('waits for transient bluetooth state to become PoweredOn', async () => {
      vi.useFakeTimers();
      try {
        const stateListeners: Array<(state: State) => void> = [];
        const removeListener = vi.fn();
        mockBleManager.state.mockResolvedValue(State.Unknown);
        mockBleManager.onStateChange.mockImplementation((listener: (state: State) => void) => {
          stateListeners.push(listener);
          return { remove: removeListener };
        });
        const adapter = new RNBleAdapter(createMockDevicePicker());

        const availablePromise = adapter.isAvailable();
        await Promise.resolve();
        expect(stateListeners).toHaveLength(1);
        stateListeners[0](State.PoweredOn);

        await expect(availablePromise).resolves.toBe(true);
        expect(removeListener).toHaveBeenCalledOnce();
      } finally {
        vi.useRealTimers();
      }
    });

    it('returns false when state() throws', async () => {
      mockBleManager.state.mockRejectedValue(new Error('BLE not supported'));
      const adapter = new RNBleAdapter(createMockDevicePicker());

      const available = await adapter.isAvailable();

      expect(available).toBe(false);
    });
  });

  describe('disconnect', () => {
    it('cancels device connection when connected', async () => {
      mockBleManager.cancelDeviceConnection.mockResolvedValue(undefined);

      // Simulate a connected state by setting internal properties via
      // the requestAndConnect flow. We'll use a simplified approach by
      // directly testing disconnect after a mock connection.
      // To do this properly, we need to set up the adapter's internal
      // connectedDevice. We'll access it through a successful connect flow.

      // Set up mocks for a successful connection
      const mockCharacteristic = {
        uuid: 'uart-write-uuid',
        writeWithoutResponse: vi.fn().mockResolvedValue(undefined),
      };

      const mockDeviceWithServices = {
        id: 'test-device-id',
        characteristicsForService: vi.fn().mockResolvedValue([mockCharacteristic]),
        requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
        discoverAllServicesAndCharacteristics: vi.fn().mockReturnThis(),
      };

      const mockConnectedDevice = {
        id: 'test-device-id',
        requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
        discoverAllServicesAndCharacteristics: vi.fn().mockReturnValue(mockDeviceWithServices),
      };

      mockBleManager.connectToDevice.mockResolvedValue(mockConnectedDevice);
      mockBleManager.onDeviceDisconnected.mockReturnValue({ remove: vi.fn() });

      const devicePicker: DevicePickerFn = (subscribe) => {
        // Simulate scan finding a device, then immediately selecting it
        mockBleManager.startDeviceScan.mockImplementation(
          (_uuids: unknown, _opts: unknown, callback: (error: unknown, device: unknown) => void) => {
            callback(null, {
              id: 'test-device-id',
              localName: 'TestBoard',
              name: 'TestBoard',
              rssi: -50,
              serviceUUIDs: ['aurora-uuid'],
            });
          },
        );
        subscribe((devices) => {
          if (devices.length > 0) {
            // Auto-select first device
          }
        });
        return Promise.resolve('test-device-id');
      };

      const adapterWithConnection = new RNBleAdapter(devicePicker);
      await adapterWithConnection.requestAndConnect();

      // Now disconnect
      await adapterWithConnection.disconnect();

      expect(mockBleManager.cancelDeviceConnection).toHaveBeenCalledWith('test-device-id');
    });

    it('handles already-disconnected gracefully', async () => {
      mockBleManager.cancelDeviceConnection.mockRejectedValue(new Error('Device already disconnected'));

      const adapter = new RNBleAdapter(createMockDevicePicker());

      // Disconnect on an adapter with no connection should not throw
      await expect(adapter.disconnect()).resolves.toBeUndefined();
    });

    it('does not throw when cancelDeviceConnection fails', async () => {
      // Set up a connected adapter
      const mockCharacteristic = {
        uuid: 'uart-write-uuid',
        writeWithoutResponse: vi.fn().mockResolvedValue(undefined),
      };

      const mockDeviceWithServices = {
        id: 'device-1',
        characteristicsForService: vi.fn().mockResolvedValue([mockCharacteristic]),
        requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
        discoverAllServicesAndCharacteristics: vi.fn().mockReturnThis(),
      };

      const mockConnectedDevice = {
        id: 'device-1',
        requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
        discoverAllServicesAndCharacteristics: vi.fn().mockReturnValue(mockDeviceWithServices),
      };

      mockBleManager.connectToDevice.mockResolvedValue(mockConnectedDevice);
      mockBleManager.onDeviceDisconnected.mockReturnValue({ remove: vi.fn() });
      mockBleManager.cancelDeviceConnection.mockRejectedValue(new Error('BLE stack error'));

      const devicePicker: DevicePickerFn = () => Promise.resolve('device-1');
      const adapter = new RNBleAdapter(devicePicker);

      mockBleManager.startDeviceScan.mockImplementation(
        (_uuids: unknown, _opts: unknown, callback: (error: unknown, device: unknown) => void) => {
          callback(null, {
            id: 'device-1',
            localName: 'Kilter Board#TEST@3',
            name: 'Kilter Board#TEST@3',
            rssi: -40,
            serviceUUIDs: ['aurora-uuid'],
          });
        },
      );

      await adapter.requestAndConnect();

      // disconnect should swallow the cancelDeviceConnection error
      await expect(adapter.disconnect()).resolves.toBeUndefined();
    });
  });

  describe('write', () => {
    it('writes data chunks to the characteristic', async () => {
      const mockWriteFn = vi.fn().mockResolvedValue(undefined);
      const mockCharacteristic = {
        uuid: 'uart-write-uuid',
        writeWithoutResponse: mockWriteFn,
      };

      const mockDeviceWithServices = {
        id: 'write-device',
        characteristicsForService: vi.fn().mockResolvedValue([mockCharacteristic]),
        requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
        discoverAllServicesAndCharacteristics: vi.fn().mockReturnThis(),
      };

      const mockConnectedDevice = {
        id: 'write-device',
        requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
        discoverAllServicesAndCharacteristics: vi.fn().mockReturnValue(mockDeviceWithServices),
      };

      mockBleManager.connectToDevice.mockResolvedValue(mockConnectedDevice);
      mockBleManager.onDeviceDisconnected.mockReturnValue({ remove: vi.fn() });
      mockBleManager.startDeviceScan.mockImplementation(
        (_uuids: unknown, _opts: unknown, callback: (error: unknown, device: unknown) => void) => {
          callback(null, {
            id: 'write-device',
            localName: 'Kilter Board#TEST@3',
            name: 'Kilter Board#TEST@3',
            rssi: -40,
            serviceUUIDs: ['aurora-uuid'],
          });
        },
      );

      const devicePicker: DevicePickerFn = () => Promise.resolve('write-device');
      const adapter = new RNBleAdapter(devicePicker);
      await adapter.requestAndConnect();

      const testData = new Uint8Array([0x01, 0x02, 0x03]);
      vi.mocked(splitMessages).mockReturnValue([testData]);

      await adapter.write(testData);

      // Aurora chunk size comes from the negotiated ATT MTU (247 → 244), #3230.
      expect(splitMessages).toHaveBeenCalledWith(testData, 244);
      expect(mockWriteFn).toHaveBeenCalledOnce();
      // The written value should be base64-encoded
      expect(mockWriteFn).toHaveBeenCalledWith(expect.stringMatching(/^[A-Za-z0-9+/=]+$/));
    });

    it('splits messages and writes multiple chunks', async () => {
      const mockWriteFn = vi.fn().mockResolvedValue(undefined);
      const mockCharacteristic = {
        uuid: 'uart-write-uuid',
        writeWithoutResponse: mockWriteFn,
      };

      const mockDeviceWithServices = {
        id: 'chunk-device',
        characteristicsForService: vi.fn().mockResolvedValue([mockCharacteristic]),
        requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
        discoverAllServicesAndCharacteristics: vi.fn().mockReturnThis(),
      };

      const mockConnectedDevice = {
        id: 'chunk-device',
        requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
        discoverAllServicesAndCharacteristics: vi.fn().mockReturnValue(mockDeviceWithServices),
      };

      mockBleManager.connectToDevice.mockResolvedValue(mockConnectedDevice);
      mockBleManager.onDeviceDisconnected.mockReturnValue({ remove: vi.fn() });
      mockBleManager.startDeviceScan.mockImplementation(
        (_uuids: unknown, _opts: unknown, callback: (error: unknown, device: unknown) => void) => {
          callback(null, {
            id: 'chunk-device',
            localName: 'Kilter Board#TEST@3',
            name: 'Kilter Board#TEST@3',
            rssi: -40,
            serviceUUIDs: ['aurora-uuid'],
          });
        },
      );

      const devicePicker: DevicePickerFn = () => Promise.resolve('chunk-device');
      const adapter = new RNBleAdapter(devicePicker);
      await adapter.requestAndConnect();

      const chunk1 = new Uint8Array([0x01, 0x02]);
      const chunk2 = new Uint8Array([0x03, 0x04]);
      const chunk3 = new Uint8Array([0x05, 0x06]);
      vi.mocked(splitMessages).mockReturnValue([chunk1, chunk2, chunk3]);

      await adapter.write(new Uint8Array([0x01, 0x02, 0x03, 0x04, 0x05, 0x06]));

      expect(mockWriteFn).toHaveBeenCalledTimes(3);
    });

    it('throws when not connected', async () => {
      const adapter = new RNBleAdapter(createMockDevicePicker());

      await expect(adapter.write(new Uint8Array([0x01]))).rejects.toThrow('Not connected');
    });

    it('respects AbortSignal', async () => {
      const mockWriteFn = vi.fn().mockResolvedValue(undefined);
      const mockCharacteristic = {
        uuid: 'uart-write-uuid',
        writeWithoutResponse: mockWriteFn,
      };

      const mockDeviceWithServices = {
        id: 'abort-device',
        characteristicsForService: vi.fn().mockResolvedValue([mockCharacteristic]),
        requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
        discoverAllServicesAndCharacteristics: vi.fn().mockReturnThis(),
      };

      const mockConnectedDevice = {
        id: 'abort-device',
        requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
        discoverAllServicesAndCharacteristics: vi.fn().mockReturnValue(mockDeviceWithServices),
      };

      mockBleManager.connectToDevice.mockResolvedValue(mockConnectedDevice);
      mockBleManager.onDeviceDisconnected.mockReturnValue({ remove: vi.fn() });
      mockBleManager.startDeviceScan.mockImplementation(
        (_uuids: unknown, _opts: unknown, callback: (error: unknown, device: unknown) => void) => {
          callback(null, {
            id: 'abort-device',
            localName: 'Kilter Board#TEST@3',
            name: 'Kilter Board#TEST@3',
            rssi: -40,
            serviceUUIDs: ['aurora-uuid'],
          });
        },
      );

      const devicePicker: DevicePickerFn = () => Promise.resolve('abort-device');
      const adapter = new RNBleAdapter(devicePicker);
      await adapter.requestAndConnect();

      const chunk1 = new Uint8Array([0x01]);
      const chunk2 = new Uint8Array([0x02]);
      vi.mocked(splitMessages).mockReturnValue([chunk1, chunk2]);

      const abortController = new AbortController();
      // Abort before writing
      abortController.abort();

      await expect(adapter.write(new Uint8Array([0x01, 0x02]), abortController.signal)).rejects.toThrow(
        'Write aborted',
      );

      // No chunks should have been written since signal was aborted before start
      expect(mockWriteFn).not.toHaveBeenCalled();
    });

    it('does not write the next chunk when aborted during the inter-chunk delay', async () => {
      vi.useFakeTimers();
      try {
        const mockWriteFn = vi.fn().mockResolvedValue(undefined);
        const mockCharacteristic = {
          uuid: 'uart-write-uuid',
          writeWithoutResponse: mockWriteFn,
        };

        const mockDeviceWithServices = {
          id: 'abort-delay-device',
          characteristicsForService: vi.fn().mockResolvedValue([mockCharacteristic]),
          requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
          discoverAllServicesAndCharacteristics: vi.fn().mockReturnThis(),
        };

        const mockConnectedDevice = {
          id: 'abort-delay-device',
          requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
          discoverAllServicesAndCharacteristics: vi.fn().mockReturnValue(mockDeviceWithServices),
        };

        mockBleManager.connectToDevice.mockResolvedValue(mockConnectedDevice);
        mockBleManager.onDeviceDisconnected.mockReturnValue({ remove: vi.fn() });
        mockBleManager.startDeviceScan.mockImplementation(
          (_uuids: unknown, _opts: unknown, callback: (error: unknown, device: unknown) => void) => {
            callback(null, {
              id: 'abort-delay-device',
              localName: 'Kilter Board#TEST@3',
              name: 'Kilter Board#TEST@3',
              rssi: -40,
              serviceUUIDs: ['aurora-uuid'],
            });
          },
        );

        const adapter = new RNBleAdapter(() => Promise.resolve('abort-delay-device'));
        await adapter.requestAndConnect();

        const chunk1 = new Uint8Array([0x01]);
        const chunk2 = new Uint8Array([0x02]);
        vi.mocked(splitMessages).mockReturnValue([chunk1, chunk2]);

        const abortController = new AbortController();
        const writePromise = adapter.write(new Uint8Array([0x01, 0x02]), abortController.signal);
        await Promise.resolve();
        await Promise.resolve();

        expect(mockWriteFn).toHaveBeenCalledTimes(1);
        const writeExpectation = expect(writePromise).rejects.toThrow('Write aborted');
        abortController.abort();
        await vi.runAllTimersAsync();

        await writeExpectation;
        expect(mockWriteFn).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it.each([
      {
        errorCode: 201,
        androidErrorCode: 5,
        attErrorCode: null,
        expectedCodes: { bleErrorCode: 201, androidErrorCode: 5 },
      },
      {
        errorCode: 401,
        androidErrorCode: null,
        attErrorCode: 5,
        expectedCodes: { bleErrorCode: 401, attErrorCode: 5 },
      },
    ])(
      'preserves native codes when normalising a dead-link write ($errorCode)',
      async ({ errorCode, androidErrorCode, attErrorCode, expectedCodes }) => {
        // react-native-ble-plx surfaces a mid-write drop as a CharacteristicWriteFailed
        // BleError that doesn't name the disconnect. The adapter probes the live
        // link; when the device is actually gone it normalises to the message the
        // write-failure path keys on so the lightbulb darkens.
        const writeFailure = Object.assign(new Error('Characteristic ABCD write failed for device 5C:F8'), {
          name: 'BleError',
          errorCode,
          androidErrorCode,
          attErrorCode,
        });
        const mockWriteFn = vi.fn().mockRejectedValue(writeFailure);
        const isConnectedFn = vi.fn().mockResolvedValue(false);
        const mockCharacteristic = { uuid: 'uart-write-uuid', writeWithoutResponse: mockWriteFn };

        const mockDeviceWithServices = {
          id: 'drop-device',
          isConnected: isConnectedFn,
          characteristicsForService: vi.fn().mockResolvedValue([mockCharacteristic]),
          requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
          discoverAllServicesAndCharacteristics: vi.fn().mockReturnThis(),
        };
        const mockConnectedDevice = {
          id: 'drop-device',
          requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
          discoverAllServicesAndCharacteristics: vi.fn().mockReturnValue(mockDeviceWithServices),
        };

        mockBleManager.connectToDevice.mockResolvedValue(mockConnectedDevice);
        mockBleManager.onDeviceDisconnected.mockReturnValue({ remove: vi.fn() });
        mockBleManager.startDeviceScan.mockImplementation(
          (_uuids: unknown, _opts: unknown, callback: (error: unknown, device: unknown) => void) => {
            callback(null, {
              id: 'drop-device',
              localName: 'Kilter Board#TEST@3',
              name: 'Kilter Board#TEST@3',
              rssi: -40,
              serviceUUIDs: ['aurora-uuid'],
            });
          },
        );

        const adapter = new RNBleAdapter(() => Promise.resolve('drop-device'));
        await adapter.requestAndConnect();

        const data = new Uint8Array([0x01]);
        vi.mocked(splitMessages).mockReturnValue([data]);

        const writeError: unknown = await adapter.write(data).catch((error: unknown) => error);
        expect(writeError).toBeInstanceOf(BleWriteDisconnectedError);
        expect(writeError).toHaveProperty('message', 'Device disconnected during write');
        expect(blePlxErrorCodes(writeError)).toEqual(expectedCodes);
        expect(isConnectedFn).toHaveBeenCalledOnce();
      },
    );

    it('rethrows the original error when the link is still alive after a write failure', async () => {
      // A genuine transient write failure on a live link must NOT be normalised
      // to a disconnect — otherwise it would falsely darken the lightbulb.
      const writeFailure = new Error('Characteristic ABCD write failed for device 5C:F8');
      const mockWriteFn = vi.fn().mockRejectedValue(writeFailure);
      const isConnectedFn = vi.fn().mockResolvedValue(true);
      const mockCharacteristic = { uuid: 'uart-write-uuid', writeWithoutResponse: mockWriteFn };

      const mockDeviceWithServices = {
        id: 'live-device',
        isConnected: isConnectedFn,
        characteristicsForService: vi.fn().mockResolvedValue([mockCharacteristic]),
        requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
        discoverAllServicesAndCharacteristics: vi.fn().mockReturnThis(),
      };
      const mockConnectedDevice = {
        id: 'live-device',
        requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
        discoverAllServicesAndCharacteristics: vi.fn().mockReturnValue(mockDeviceWithServices),
      };

      mockBleManager.connectToDevice.mockResolvedValue(mockConnectedDevice);
      mockBleManager.onDeviceDisconnected.mockReturnValue({ remove: vi.fn() });
      mockBleManager.startDeviceScan.mockImplementation(
        (_uuids: unknown, _opts: unknown, callback: (error: unknown, device: unknown) => void) => {
          callback(null, {
            id: 'live-device',
            localName: 'Kilter Board#TEST@3',
            name: 'Kilter Board#TEST@3',
            rssi: -40,
            serviceUUIDs: ['aurora-uuid'],
          });
        },
      );

      const adapter = new RNBleAdapter(() => Promise.resolve('live-device'));
      await adapter.requestAndConnect();

      const data = new Uint8Array([0x01]);
      vi.mocked(splitMessages).mockReturnValue([data]);

      await expect(adapter.write(data)).rejects.toThrow(writeFailure);
      expect(isConnectedFn).toHaveBeenCalledOnce();
    });
  });

  describe('requestAndConnect — scan filtering', () => {
    it.each([false, true])(
      'retains an evicted selected Android advertisement after timeout, failure=%s',
      async (fails) => {
        vi.useFakeTimers();
        try {
          mockRuntime.platformOs = 'android';
          mockBleManager.state.mockResolvedValue(State.PoweredOn);
          setupConnectableAdapter(
            'moonboard',
            'board-0',
            vi.fn().mockResolvedValue([{ uuid: 'uart-write-uuid', writeWithoutResponse: vi.fn() }]),
          );
          mockBleManager.startDeviceScan.mockImplementation(
            (_uuids: unknown, _options: unknown, callback: (error: unknown, device: unknown) => void) => {
              for (let index = 0; index < 31; index += 1)
                callback(null, {
                  id: `board-${index}`,
                  localName: 'MoonBoard',
                  name: 'MoonBoard',
                  rssi: -40,
                  manufacturerData: index === 0 ? 'AAAB' : undefined,
                  rawScanRecord: index === 0 ? 'AAIDBA==' : undefined,
                });
            },
          );
          if (fails) mockBleManager.connectToDevice.mockRejectedValueOnce(new Error('selected connect failed'));
          let selectDevice!: (deviceId: string) => void;
          const adapter = new RNBleAdapter(
            () =>
              new Promise<string>((resolve) => {
                selectDevice = resolve;
              }),
            'moonboard',
            { enableAndroidConnectRetry: true },
          );
          const connecting = adapter.requestAndConnect();
          const settled = connecting.then(
            () => 'connected',
            () => 'failed',
          );
          await vi.advanceTimersByTimeAsync(SCAN_TIMEOUT_MS);
          expect(mockBleManager.stopDeviceScan).toHaveBeenCalled();
          selectDevice('board-0');
          expect(await settled).toBe(fails ? 'failed' : 'connected');
          const evidence = adapter.getControllerEvidence();
          expect(evidence?.selectedDeviceId).toBe('board-0');
          expect(evidence?.scan.devices[0]).toMatchObject({
            deviceId: 'board-0',
            manufacturerData: '000001',
            rawScanRecords: ['00020304'],
            handleKind: 'android_address',
          });
          expect(evidence?.scan.devices).toHaveLength(30);
          if (!fails) expect((await connecting).evidence).toEqual(evidence);
        } finally {
          vi.useRealTimers();
        }
      },
    );

    it('scans unfiltered and filters results in JS so MoonBoards surface', async () => {
      mockBleManager.onDeviceDisconnected.mockReturnValue({ remove: vi.fn() });
      mockBleManager.startDeviceScan.mockImplementation(
        (_uuids: unknown, _opts: unknown, callback: (error: unknown, device: unknown) => void) => {
          // A MoonBoard advertising no service UUIDs (the case a UUID-filtered
          // scan would never see), plus an unrelated speaker that must not
          // reach the picker.
          callback(null, { id: 'moon-device', localName: 'MoonBoard A1', name: 'MoonBoard A1', rssi: -42 });
          callback(null, { id: 'speaker', localName: 'JBL Flip 6', name: 'JBL Flip 6', rssi: -30 });
        },
      );

      const seenDevices: Array<{ deviceId: string }> = [];
      const devicePicker: DevicePickerFn = (subscribe) => {
        subscribe((devices) => {
          seenDevices.splice(0, seenDevices.length, ...devices);
        });
        return Promise.resolve('moon-device');
      };

      const mockCharacteristic = { uuid: 'uart-write-uuid', writeWithoutResponse: vi.fn() };
      const mockDeviceWithServices = {
        id: 'moon-device',
        characteristicsForService: vi.fn().mockResolvedValue([mockCharacteristic]),
        requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
        discoverAllServicesAndCharacteristics: vi.fn().mockReturnThis(),
      };
      mockBleManager.connectToDevice.mockResolvedValue({
        id: 'moon-device',
        requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
        discoverAllServicesAndCharacteristics: vi.fn().mockReturnValue(mockDeviceWithServices),
      });

      const adapter = new RNBleAdapter(devicePicker, 'moonboard');
      await adapter.requestAndConnect();

      // Unfiltered scan: UUID filter must be null (a service filter hides MoonBoards).
      expect(mockBleManager.startDeviceScan).toHaveBeenCalledWith(
        null,
        HIGH_POWER_BOARD_SCAN_OPTIONS,
        expect.any(Function),
      );
      expect(seenDevices.map((device) => device.deviceId)).toEqual(['moon-device']);
    });

    it('scans unfiltered and rejects non-board peripherals on Aurora scans', async () => {
      mockBleManager.onDeviceDisconnected.mockReturnValue({ remove: vi.fn() });
      mockBleManager.startDeviceScan.mockImplementation(
        (_uuids: unknown, _opts: unknown, callback: (error: unknown, device: unknown) => void) => {
          callback(null, { id: 'airpods', localName: "Marco's AirPods #1", name: "Marco's AirPods #1", rssi: -20 });
          callback(null, {
            id: 'kilter-device',
            localName: 'Kilter Board#751737@3',
            name: 'Kilter Board#751737@3',
            rssi: -45,
            serviceUUIDs: ['aurora-uuid'],
          });
        },
      );

      const seenDevices: Array<{ deviceId: string }> = [];
      const devicePicker: DevicePickerFn = (subscribe) => {
        subscribe((devices) => {
          seenDevices.splice(0, seenDevices.length, ...devices);
        });
        return Promise.resolve('kilter-device');
      };

      const mockCharacteristic = { uuid: 'uart-write-uuid', writeWithoutResponse: vi.fn() };
      const mockDeviceWithServices = {
        id: 'kilter-device',
        characteristicsForService: vi.fn().mockResolvedValue([mockCharacteristic]),
        requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
        discoverAllServicesAndCharacteristics: vi.fn().mockReturnThis(),
      };
      mockBleManager.connectToDevice.mockResolvedValue({
        id: 'kilter-device',
        requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
        discoverAllServicesAndCharacteristics: vi.fn().mockReturnValue(mockDeviceWithServices),
      });

      const adapter = new RNBleAdapter(devicePicker, 'aurora');
      await adapter.requestAndConnect();

      expect(mockBleManager.startDeviceScan).toHaveBeenCalledWith(
        null,
        HIGH_POWER_BOARD_SCAN_OPTIONS,
        expect.any(Function),
      );
      expect(seenDevices.map((device) => device.deviceId)).toEqual(['kilter-device']);
    });

    it('surfaces Aurora boxes discovered by name when no service UUID is advertised', async () => {
      // Regression guard (0710be7a8): a hardware service-UUID ScanFilter dropped
      // Aurora boxes on Android when the 128-bit UUID rode the scan-response PDU,
      // leaving an empty device picker. With the unfiltered scan the JS filter
      // surfaces both the Aurora-built (`#serial@N`) and Kilter-built bare-name
      // boxes by name alone — neither carries serviceUUIDs here.
      mockBleManager.onDeviceDisconnected.mockReturnValue({ remove: vi.fn() });
      mockBleManager.startDeviceScan.mockImplementation(
        (_uuids: unknown, _opts: unknown, callback: (error: unknown, device: unknown) => void) => {
          callback(null, {
            id: 'kilter-serial',
            localName: 'Kilter Board#751737@3',
            name: 'Kilter Board#751737@3',
            rssi: -50,
          });
          callback(null, { id: 'kilter-bare', localName: 'Kilter Board', name: 'Kilter Board', rssi: -55 });
        },
      );

      const seenDevices: Array<{ deviceId: string }> = [];
      const devicePicker: DevicePickerFn = (subscribe) => {
        subscribe((devices) => {
          seenDevices.splice(0, seenDevices.length, ...devices);
        });
        return Promise.resolve('kilter-serial');
      };

      const mockDeviceWithServices = {
        id: 'kilter-serial',
        characteristicsForService: vi
          .fn()
          .mockResolvedValue([{ uuid: 'uart-write-uuid', writeWithoutResponse: vi.fn() }]),
        requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
        discoverAllServicesAndCharacteristics: vi.fn().mockReturnThis(),
      };
      mockBleManager.connectToDevice.mockResolvedValue({
        id: 'kilter-serial',
        requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
        discoverAllServicesAndCharacteristics: vi.fn().mockReturnValue(mockDeviceWithServices),
      });

      const adapter = new RNBleAdapter(devicePicker, 'aurora');
      await adapter.requestAndConnect();

      expect(mockBleManager.startDeviceScan).toHaveBeenCalledWith(
        null,
        HIGH_POWER_BOARD_SCAN_OPTIONS,
        expect.any(Function),
      );
      expect(seenDevices.map((device) => device.deviceId).sort()).toEqual(['kilter-bare', 'kilter-serial']);
    });

    it('deduplicates repeated board names even when the native device id changes', async () => {
      mockBleManager.onDeviceDisconnected.mockReturnValue({ remove: vi.fn() });
      mockBleManager.startDeviceScan.mockImplementation(
        (_uuids: unknown, _opts: unknown, callback: (error: unknown, device: unknown) => void) => {
          callback(null, {
            id: 'first-native-id',
            localName: 'Kilter Board#751737@3',
            name: 'Kilter Board#751737@3',
            rssi: -45,
            serviceUUIDs: ['aurora-uuid'],
          });
          callback(null, {
            id: 'second-native-id',
            localName: 'Kilter Board#751737@3',
            name: 'Kilter Board#751737@3',
            rssi: -40,
            serviceUUIDs: ['aurora-uuid'],
          });
        },
      );

      const seenDeviceIdsByUpdate: string[][] = [];
      const devicePicker: DevicePickerFn = (subscribe) => {
        subscribe((devices) => {
          seenDeviceIdsByUpdate.push(devices.map((device) => device.deviceId));
        });
        return Promise.resolve('second-native-id');
      };

      const mockCharacteristic = { uuid: 'uart-write-uuid', writeWithoutResponse: vi.fn() };
      const mockDeviceWithServices = {
        id: 'second-native-id',
        characteristicsForService: vi.fn().mockResolvedValue([mockCharacteristic]),
        requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
        discoverAllServicesAndCharacteristics: vi.fn().mockReturnThis(),
      };
      mockBleManager.connectToDevice.mockResolvedValue({
        id: 'second-native-id',
        requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
        discoverAllServicesAndCharacteristics: vi.fn().mockReturnValue(mockDeviceWithServices),
      });

      const adapter = new RNBleAdapter(devicePicker, 'aurora');
      await adapter.requestAndConnect();

      expect(seenDeviceIdsByUpdate).toEqual([[], ['first-native-id'], ['second-native-id']]);
      expect(mockBleManager.connectToDevice).toHaveBeenCalledWith('second-native-id', { timeout: 12_000 });
    });

    it('replaces an unnamed row when a later scan response adds the board name', async () => {
      mockBleManager.onDeviceDisconnected.mockReturnValue({ remove: vi.fn() });
      mockBleManager.startDeviceScan.mockImplementation(
        (_uuids: unknown, _opts: unknown, callback: (error: unknown, device: unknown) => void) => {
          callback(null, {
            id: 'late-name-device',
            localName: undefined,
            name: undefined,
            rssi: -45,
            serviceUUIDs: ['aurora-uuid'],
          });
          callback(null, {
            id: 'late-name-device',
            localName: 'Kilter Board#751737@3',
            name: 'Kilter Board#751737@3',
            rssi: -40,
            serviceUUIDs: ['aurora-uuid'],
          });
        },
      );

      const seenDevicesByUpdate: Array<Array<{ deviceId: string; name?: string }>> = [];
      const devicePicker: DevicePickerFn = (subscribe) => {
        subscribe((devices) => {
          seenDevicesByUpdate.push(devices.map((device) => ({ deviceId: device.deviceId, name: device.name })));
        });
        return Promise.resolve('late-name-device');
      };

      const mockCharacteristic = { uuid: 'uart-write-uuid', writeWithoutResponse: vi.fn() };
      const mockDeviceWithServices = {
        id: 'late-name-device',
        characteristicsForService: vi.fn().mockResolvedValue([mockCharacteristic]),
        requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
        discoverAllServicesAndCharacteristics: vi.fn().mockReturnThis(),
      };
      mockBleManager.connectToDevice.mockResolvedValue({
        id: 'late-name-device',
        requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
        discoverAllServicesAndCharacteristics: vi.fn().mockReturnValue(mockDeviceWithServices),
      });

      const adapter = new RNBleAdapter(devicePicker, 'aurora');
      await adapter.requestAndConnect();

      expect(seenDevicesByUpdate).toEqual([
        [],
        [{ deviceId: 'late-name-device', name: undefined }],
        [{ deviceId: 'late-name-device', name: 'Kilter Board#751737@3' }],
      ]);
    });

    it('lists two bare-name boxes as two rows and connects to the one picked (#5601)', async () => {
      mockBleManager.onDeviceDisconnected.mockReturnValue({ remove: vi.fn() });
      mockBleManager.startDeviceScan.mockImplementation(
        (_uuids: unknown, _opts: unknown, callback: (error: unknown, device: unknown) => void) => {
          callback(null, {
            id: 'wall-a',
            localName: 'Kilter Board',
            name: 'Kilter Board',
            rssi: -45,
            serviceUUIDs: ['aurora-uuid'],
          });
          callback(null, {
            id: 'wall-b',
            localName: 'Kilter Board',
            name: 'Kilter Board',
            rssi: -60,
            serviceUUIDs: ['aurora-uuid'],
          });
        },
      );

      const seenDeviceIdsByUpdate: string[][] = [];
      const devicePicker: DevicePickerFn = (subscribe) => {
        subscribe((devices) => {
          seenDeviceIdsByUpdate.push(devices.map((device) => device.deviceId));
        });
        return Promise.resolve('wall-a');
      };

      const mockCharacteristic = { uuid: 'uart-write-uuid', writeWithoutResponse: vi.fn() };
      const mockDeviceWithServices = {
        id: 'wall-a',
        characteristicsForService: vi.fn().mockResolvedValue([mockCharacteristic]),
        requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
        discoverAllServicesAndCharacteristics: vi.fn().mockReturnThis(),
      };
      mockBleManager.connectToDevice.mockResolvedValue({
        id: 'wall-a',
        requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
        discoverAllServicesAndCharacteristics: vi.fn().mockReturnValue(mockDeviceWithServices),
      });

      const adapter = new RNBleAdapter(devicePicker, 'aurora');
      await adapter.requestAndConnect();

      expect(seenDeviceIdsByUpdate.at(-1)).toEqual(['wall-a', 'wall-b']);
      expect(mockBleManager.connectToDevice).toHaveBeenCalledWith('wall-a', { timeout: 12_000 });
    });
  });

  describe('requestAndConnect — failure modes', () => {
    it.each(['aurora', 'moonboard'] as const)('releases the pending %s link when discovery fails', async (family) => {
      const deviceId = `failed-discovery-${family}`;
      const discoveryError = new Error('GATT discovery failed');
      const adapter = setupConnectableAdapter(family, deviceId, vi.fn());
      mockBleManager.connectToDevice.mockResolvedValueOnce({
        id: deviceId,
        requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
        discoverAllServicesAndCharacteristics: vi.fn().mockRejectedValue(discoveryError),
      });

      await expect(adapter.requestAndConnect()).rejects.toBe(discoveryError);
      expect(mockBleManager.cancelDeviceConnection).toHaveBeenCalledExactlyOnceWith(deviceId);
      expect(mockBleManager.onDeviceDisconnected).not.toHaveBeenCalled();
      await expect(adapter.write(new Uint8Array([1]))).rejects.toThrow('Not connected');
    });

    it('preserves the discovery error when releasing the pending link also fails', async () => {
      const discoveryError = new Error('Original discovery failure');
      const adapter = setupConnectableAdapter('aurora', 'failed-cleanup', vi.fn());
      mockBleManager.connectToDevice.mockResolvedValueOnce({
        id: 'failed-cleanup',
        requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
        discoverAllServicesAndCharacteristics: vi.fn().mockRejectedValue(discoveryError),
      });
      mockBleManager.cancelDeviceConnection.mockRejectedValueOnce(new Error('Already disconnected'));

      await expect(adapter.requestAndConnect()).rejects.toBe(discoveryError);
      expect(mockBleManager.cancelDeviceConnection).toHaveBeenCalledExactlyOnceWith('failed-cleanup');
    });

    it('can connect successfully after a failed discovery without retaining partial state', async () => {
      const characteristic = {
        uuid: 'uart-write-uuid',
        writeWithoutResponse: vi.fn().mockResolvedValue(undefined),
      };
      const adapter = setupConnectableAdapter('aurora', 'retry-discovery', vi.fn().mockResolvedValue([characteristic]));
      mockBleManager.connectToDevice.mockResolvedValueOnce({
        id: 'retry-discovery',
        requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
        discoverAllServicesAndCharacteristics: vi.fn().mockRejectedValue(new Error('First discovery failed')),
      });

      await expect(adapter.requestAndConnect()).rejects.toThrow('First discovery failed');
      await expect(adapter.requestAndConnect()).resolves.toMatchObject({ deviceId: 'retry-discovery' });
      expect(mockBleManager.cancelDeviceConnection).toHaveBeenCalledExactlyOnceWith('retry-discovery');
      expect(mockBleManager.onDeviceDisconnected).toHaveBeenCalledOnce();
      await adapter.disconnect();
    });

    it('times out and rejects if connectToDevice hangs past CONNECTION_TIMEOUT_MS', async () => {
      vi.useFakeTimers();
      try {
        mockBleManager.cancelDeviceConnection.mockResolvedValue(undefined);
        mockBleManager.onDeviceDisconnected.mockReturnValue({ remove: vi.fn() });
        // connectToDevice hangs forever — simulates board powered off after scan
        mockBleManager.connectToDevice.mockImplementation(() => new Promise(() => {}));
        mockBleManager.startDeviceScan.mockImplementation(
          (_uuids: unknown, _opts: unknown, callback: (error: unknown, device: unknown) => void) => {
            callback(null, {
              id: 'hang-device',
              localName: 'Kilter Board#TEST@3',
              name: 'Kilter Board#TEST@3',
              rssi: -40,
              serviceUUIDs: ['aurora-uuid'],
            });
          },
        );

        const devicePicker: DevicePickerFn = () => Promise.resolve('hang-device');
        const adapter = new RNBleAdapter(devicePicker);
        const connectPromise = adapter.requestAndConnect();
        // Surface the rejection so vitest doesn't flag an unhandled promise
        // when we await timers below.
        const settled = connectPromise.catch((reason) => reason);

        await vi.advanceTimersByTimeAsync(12_500);
        const error = await settled;

        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toMatch(/timed out/i);
        expect(mockBleManager.cancelDeviceConnection).toHaveBeenCalledWith('hang-device');
      } finally {
        vi.useRealTimers();
      }
    });

    it('surfaces scan errors to the picker immediately instead of waiting for scan timeout', async () => {
      mockBleManager.onDeviceDisconnected.mockReturnValue({ remove: vi.fn() });

      // Capture the scan callback so the test can fire scanError after the picker is open.
      // Use an array to defeat TS's narrowing — it can't see the reassignment inside the
      // mock implementation closure and would otherwise narrow the variable to `null`.
      type ScanCallback = (error: unknown, device: unknown) => void;
      const captured: ScanCallback[] = [];
      mockBleManager.startDeviceScan.mockImplementation((_uuids: unknown, _opts: unknown, callback: ScanCallback) => {
        captured.push(callback);
      });

      // Picker stays open until externally rejected — mirrors how the real DevicePickerSheet behaves
      const devicePicker: DevicePickerFn = () => new Promise(() => {});
      const adapter = new RNBleAdapter(devicePicker);
      const connectPromise = adapter.requestAndConnect();
      const settled = connectPromise.catch((reason) => reason);

      // Wait a microtask for startDeviceScan to register the callback
      await Promise.resolve();
      expect(captured.length).toBe(1);

      // Fire scan error — Android permission-revoked-mid-scan is the canonical case
      captured[0]({ message: 'permission revoked' }, null);

      const error = await settled;
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toMatch(/scan failed/i);
      expect(mockBleManager.stopDeviceScan).toHaveBeenCalled();
    });

    // Capture the scan callback so a test controls WHEN the saved board
    // advertises, and make that board connectable.
    function setupNeedleBoard(): Array<(error: unknown, device: unknown) => void> {
      mockBleManager.onDeviceDisconnected.mockReturnValue({ remove: vi.fn() });
      mockBleManager.cancelDeviceConnection.mockResolvedValue(undefined);
      const captured: Array<(error: unknown, device: unknown) => void> = [];
      mockBleManager.startDeviceScan.mockImplementation(
        (_uuids: unknown, _opts: unknown, callback: (error: unknown, device: unknown) => void) => {
          captured.push(callback);
        },
      );
      const characteristic = {
        uuid: 'uart-write-uuid',
        isWritableWithoutResponse: true,
        writeWithoutResponse: vi.fn().mockResolvedValue(undefined),
        writeWithResponse: vi.fn().mockResolvedValue(undefined),
      };
      const deviceWithServices = {
        id: 'needle-device',
        characteristicsForService: vi.fn().mockResolvedValue([characteristic]),
        requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
        discoverAllServicesAndCharacteristics: vi.fn().mockReturnThis(),
      };
      mockBleManager.connectToDevice.mockResolvedValue({
        id: 'needle-device',
        requestMTU: vi.fn().mockResolvedValue({ mtu: 247 }),
        discoverAllServicesAndCharacteristics: vi.fn().mockReturnValue(deviceWithServices),
      });
      return captured;
    }

    const needleAdvert = {
      id: 'needle-device',
      localName: 'Kilter Board#NEEDLE@3',
      name: 'Kilter Board#NEEDLE@3',
      rssi: -40,
      serviceUUIDs: ['aurora-uuid'],
    };

    it('opens the picker at the tap in its searching state and keeps the list back until the grace ends (#5658)', async () => {
      vi.useFakeTimers();
      try {
        setupNeedleBoard();
        const { picker, record } = recordingTargetPicker();
        const adapter = new RNBleAdapter(picker);
        let settledWith: unknown = 'pending';
        const settled = adapter.requestAndConnect('NEEDLE').then(
          (connection) => (settledWith = connection),
          (reason: unknown) => (settledWith = reason),
        );

        // Mounted at the tap, searching for the saved board, not a blank wait.
        expect(record.opened).toBe(1);
        expect(record.targetSearch).toBeDefined();

        // The list does not take over before the grace window ends (#3609):
        // a board slow to re-advertise still gets the whole window.
        await vi.advanceTimersByTimeAsync(SERIAL_RECONNECT_GRACE_MS - 1);
        expect(record.searchEnded).toBe(0);
        await vi.advanceTimersByTimeAsync(1);
        expect(record.searchEnded).toBe(1);
        expect(record.opened).toBe(1);

        // Nothing ever advertises: the scan stops and the picker is told, so it
        // shows its empty state. The connect stays open until the climber leaves.
        await vi.advanceTimersByTimeAsync(SCAN_TIMEOUT_MS);
        expect(record.scanStopped).toBe(1);
        expect(record.searchEnded).toBe(1);
        expect(settledWith).toBe('pending');

        record.cancel(new Error('Device selection cancelled'));
        await settled;
        expect((settledWith as Error).message).toBe('Device selection cancelled');
      } finally {
        vi.useRealTimers();
      }
    });

    it('auto-selects the saved board while searching, closes the picker and settles once (#3609, #5658)', async () => {
      vi.useFakeTimers();
      try {
        const captured = setupNeedleBoard();
        const { picker, record } = recordingTargetPicker();
        const adapter = new RNBleAdapter(picker);
        const connectPromise = adapter.requestAndConnect('NEEDLE');

        // 6s in: past the old 4s grace, still inside the current one.
        await vi.advanceTimersByTimeAsync(6_000);
        captured[0](null, needleAdvert);

        const connection = await connectPromise;
        expect(connection.deviceId).toBe('needle-device');
        // The picker was told to close, and the list never took over.
        expect(record.found).toBe(1);
        expect(record.searchEnded).toBe(0);
        // The picker's own reject on close did not beat the auto-select.
        expect(mockBleManager.connectToDevice).toHaveBeenCalledTimes(1);

        // A repeat advert, the grace window and the scan timeout change nothing.
        captured[0](null, needleAdvert);
        await vi.advanceTimersByTimeAsync(SCAN_TIMEOUT_MS);
        expect(record.found).toBe(1);
        expect(record.searchEnded).toBe(0);
        expect(record.scanStopped).toBe(0);
        expect(mockBleManager.connectToDevice).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it('lists a late match after "Search for any board" instead of auto-selecting it (#5658)', async () => {
      vi.useFakeTimers();
      try {
        const captured = setupNeedleBoard();
        const { picker, record } = recordingTargetPicker();
        const adapter = new RNBleAdapter(picker);
        const connectPromise = adapter.requestAndConnect('NEEDLE');
        await Promise.resolve();

        record.targetSearch?.searchAnyBoard();
        expect(record.searchEnded).toBe(1);
        // Idempotent: a second tap, and the grace window later, do nothing more.
        record.targetSearch?.searchAnyBoard();
        await vi.advanceTimersByTimeAsync(SERIAL_RECONNECT_GRACE_MS);
        expect(record.searchEnded).toBe(1);

        // The saved board shows up now: listed, not auto-selected.
        captured[0](null, needleAdvert);
        expect(record.found).toBe(0);
        expect(record.updates.at(-1)?.map((device) => device.deviceId)).toEqual(['needle-device']);
        expect(mockBleManager.connectToDevice).not.toHaveBeenCalled();

        record.pick('needle-device');
        const connection = await connectPromise;
        expect(connection.deviceId).toBe('needle-device');
      } finally {
        vi.useRealTimers();
      }
    });

    it('opens the picker straight to the list, with no target search, when no board is saved', async () => {
      mockBleManager.startDeviceScan.mockImplementation(() => {});
      let receivedTargetSearch: DevicePickerTargetSearch | undefined;
      let opened = 0;
      const picker: DevicePickerFn = (_subscribe, targetSearch) => {
        opened += 1;
        receivedTargetSearch = targetSearch;
        return Promise.reject(new Error('Device selection cancelled'));
      };
      const adapter = new RNBleAdapter(picker);
      await expect(adapter.requestAndConnect()).rejects.toThrow('Device selection cancelled');
      expect(opened).toBe(1);
      expect(receivedTargetSearch).toBeUndefined();
    });

    it('signals scan-stopped to the picker on timeout when devices were found but not picked', async () => {
      vi.useFakeTimers();
      try {
        mockBleManager.onDeviceDisconnected.mockReturnValue({ remove: vi.fn() });
        // Surface a device immediately so the timeout takes the "found but not
        // picked" branch rather than the empty-result reject.
        mockBleManager.startDeviceScan.mockImplementation(
          (_uuids: unknown, _opts: unknown, callback: (error: unknown, device: unknown) => void) => {
            callback(null, {
              id: 'seen-device',
              localName: 'Kilter Board#TEST@3',
              name: 'Kilter Board#TEST@3',
              rssi: -40,
              serviceUUIDs: ['aurora-uuid'],
            });
          },
        );

        const onScanStopped = vi.fn();
        // Picker stays open (user hasn't tapped a device yet) and captures the
        // scan-stopped notifier the adapter hands it.
        const devicePicker: DevicePickerFn = (subscribe) => {
          subscribe(() => {}, onScanStopped);
          return new Promise<string>(() => {});
        };
        const adapter = new RNBleAdapter(devicePicker);
        void adapter.requestAndConnect().catch(() => {});
        await Promise.resolve();

        expect(onScanStopped).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(SCAN_TIMEOUT_MS);
        expect(onScanStopped).toHaveBeenCalledOnce();
      } finally {
        vi.useRealTimers();
      }
    });

    // #7038: the session notification's bulb connects with the app in the
    // background, where Android has paused JS timers. Fake timers that are never
    // advanced stand in for that pause.
    describe('from the Android background (#7038)', () => {
      type PendingDelay = { ms: number; resolve: () => void };
      let pendingDelays: PendingDelay[] = [];

      function installNativeDelay() {
        pendingDelays = [];
        const delay = vi.fn(
          (ms: number) =>
            new Promise<void>((resolve) => {
              pendingDelays.push({ ms, resolve });
            }),
        );
        mockNativeModules.sessionPresenceNative = { delay };
        return delay;
      }

      async function flushMicrotasks() {
        for (let tick = 0; tick < 20; tick++) {
          await Promise.resolve();
        }
      }

      beforeEach(() => {
        mockRuntime.platformOs = 'android';
        mockRuntime.appState = 'background';
        vi.useFakeTimers();
      });

      afterEach(() => {
        vi.useRealTimers();
      });

      it('ends the scan on the native clock while JS timers are paused', async () => {
        setupNeedleBoard();
        const nativeDelay = installNativeDelay();
        const { picker, record } = recordingTargetPicker();
        const adapter = new RNBleAdapter(picker);
        void adapter.requestAndConnect('NEEDLE').catch(() => {});
        await flushMicrotasks();

        expect(nativeDelay).toHaveBeenCalledWith(SCAN_TIMEOUT_MS);
        expect(record.scanStopped).toBe(0);

        // The JS timer never fires. The native one does.
        pendingDelays.find((pending) => pending.ms === SCAN_TIMEOUT_MS)?.resolve();
        await flushMicrotasks();

        expect(mockBleManager.stopDeviceScan).toHaveBeenCalled();
        expect(record.searchEnded).toBe(1);
        expect(record.scanStopped).toBe(1);
      });

      it('keeps auto-selecting the saved board through the grace window', async () => {
        const captured = setupNeedleBoard();
        const { picker, record } = recordingTargetPicker();
        const adapter = new RNBleAdapter(picker);
        const connectPromise = adapter.requestAndConnect('NEEDLE');

        // Nobody can pick from a list in the background, so the grace window must
        // not end the search: the saved board gets the whole scan to show up.
        await vi.advanceTimersByTimeAsync(SERIAL_RECONNECT_GRACE_MS + 5_000);
        expect(record.searchEnded).toBe(0);

        captured[0](null, needleAdvert);
        const connection = await connectPromise;
        expect(connection.deviceId).toBe('needle-device');
        expect(record.found).toBe(1);
      });

      it('falls back to the JS timer on a binary without the native delay', async () => {
        setupNeedleBoard();
        mockNativeModules.sessionPresenceNative = {};
        const { picker, record } = recordingTargetPicker();
        const adapter = new RNBleAdapter(picker);
        void adapter.requestAndConnect('NEEDLE').catch(() => {});

        await vi.advanceTimersByTimeAsync(SCAN_TIMEOUT_MS);
        expect(record.scanStopped).toBe(1);
      });

      it('waits for Bluetooth to power on with the native clock', async () => {
        installNativeDelay();
        mockBleManager.state.mockResolvedValue(State.Unknown);
        let available: boolean | 'pending' = 'pending';
        const adapter = new RNBleAdapter(createMockDevicePicker());
        void adapter.isAvailable().then((result) => (available = result));
        await flushMicrotasks();
        expect(available).toBe('pending');

        for (const pending of pendingDelays) pending.resolve();
        await flushMicrotasks();
        expect(available).toBe(false);
      });
    });

    it('asks the native stack to time out the connect as well as the JS race', async () => {
      const adapter = setupConnectableAdapter(
        'aurora',
        'timeout-device',
        vi.fn().mockResolvedValue([{ uuid: 'uart-write-uuid', isWritableWithoutResponse: true }]),
      );
      await adapter.requestAndConnect();
      // ble-plx runs this timeout on an Android RxJava timer, which keeps
      // running while JS timers are paused (#7038).
      expect(mockBleManager.connectToDevice).toHaveBeenCalledWith('timeout-device', { timeout: 12_000 });
    });
  });

  describe('requestAndConnect — Android GATT retry (#4143)', () => {
    it('reports retrySucceeded=false for an ordinary first-attempt success', async () => {
      const { devicePicker, connectedDevice } = setupSelectedDevice();
      mockBleManager.connectToDevice.mockResolvedValue(connectedDevice);

      const adapter = new RNBleAdapter(devicePicker, 'aurora', { enableAndroidConnectRetry: true });
      await expect(adapter.requestAndConnect()).resolves.toMatchObject({ retrySucceeded: false });
      expect(mockBleManager.connectToDevice).toHaveBeenCalledOnce();
      expect(mockBleManager.cancelDeviceConnection).not.toHaveBeenCalled();
      expect(adapter.getLastConnectAttemptCount()).toBe(1);
    });

    it('reports zero connect attempts when the picker is cancelled before the GATT connect', async () => {
      // Drives the real flow into the documented 0 bucket instead of reading the
      // field initializer back: this fails if any pre-connect stage bumps it.
      setupSelectedDevice('cancelled-device');
      const cancellingPicker = vi.fn<DevicePickerFn>(() => Promise.reject(new Error('Device selection cancelled')));

      const adapter = new RNBleAdapter(cancellingPicker, 'aurora', { enableAndroidConnectRetry: true });
      await expect(adapter.requestAndConnect()).rejects.toThrow('Device selection cancelled');

      expect(mockBleManager.connectToDevice).not.toHaveBeenCalled();
      expect(adapter.getLastConnectAttemptCount()).toBe(0);
      expect(adapter.getLastConnectRetrySucceeded()).toBe(false);
    });

    it('starts the attempt count and the retry flag over on the next connect', async () => {
      vi.useFakeTimers();
      try {
        const { devicePicker, connectedDevice } = setupSelectedDevice();
        mockBleManager.cancelDeviceConnection.mockResolvedValue(undefined);
        mockBleManager.connectToDevice
          .mockRejectedValueOnce(androidConnectError(201, 133))
          .mockResolvedValueOnce(connectedDevice);

        const adapter = new RNBleAdapter(devicePicker, 'aurora', { enableAndroidConnectRetry: true });
        const recovered = adapter.requestAndConnect();
        await vi.advanceTimersByTimeAsync(500);
        await recovered;
        expect(adapter.getLastConnectAttemptCount()).toBe(2);
        expect(adapter.getLastConnectRetrySucceeded()).toBe(true);

        // Same adapter, a clean second connect. Both fields are per-connect: drop
        // the reset in requestAndConnect and this reports three attempts and a
        // retry that never ran on this connect.
        mockBleManager.connectToDevice.mockResolvedValue(connectedDevice);
        await adapter.requestAndConnect();

        expect(mockBleManager.connectToDevice).toHaveBeenCalledTimes(3);
        expect(adapter.getLastConnectAttemptCount()).toBe(1);
        expect(adapter.getLastConnectRetrySucceeded()).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });

    it('reports zero attempts when a reused adapter fails before the GATT connect', async () => {
      vi.useFakeTimers();
      try {
        const { devicePicker, connectedDevice } = setupSelectedDevice();
        mockBleManager.cancelDeviceConnection.mockResolvedValue(undefined);
        mockBleManager.connectToDevice
          .mockRejectedValueOnce(androidConnectError(201, 133))
          .mockResolvedValueOnce(connectedDevice);

        const adapter = new RNBleAdapter(devicePicker, 'aurora', { enableAndroidConnectRetry: true });
        const recovered = adapter.requestAndConnect();
        await vi.advanceTimersByTimeAsync(500);
        await recovered;
        expect(adapter.getLastConnectAttemptCount()).toBe(2);
        expect(adapter.getLastConnectRetrySucceeded()).toBe(true);

        // The next connect on the same adapter never reaches connectToDevice.
        // The getters describe this connect, not the previous one's 2/true.
        devicePicker.mockRejectedValueOnce(new Error('Device selection cancelled'));
        await expect(adapter.requestAndConnect()).rejects.toThrow('Device selection cancelled');

        expect(mockBleManager.connectToDevice).toHaveBeenCalledTimes(2);
        expect(adapter.getLastConnectAttemptCount()).toBe(0);
        expect(adapter.getLastConnectRetrySucceeded()).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });

    it('is disabled by default and preserves the exact first connect error', async () => {
      const firstError = androidConnectError(201, 133);
      const { devicePicker } = setupSelectedDevice();
      mockBleManager.connectToDevice.mockRejectedValue(firstError);

      const adapter = new RNBleAdapter(devicePicker, 'aurora');
      await expect(adapter.requestAndConnect()).rejects.toBe(firstError);

      expect(mockBleManager.connectToDevice).toHaveBeenCalledOnce();
      expect(mockBleManager.cancelDeviceConnection).not.toHaveBeenCalled();
    });

    it('retries the same selected id once after cleanup and 500ms, then reports recovery diagnostics', async () => {
      vi.useFakeTimers();
      try {
        const firstError = androidConnectError(201, 133);
        const { devicePicker, connectedDevice, deviceWithServices } = setupSelectedDevice();
        mockBleManager.cancelDeviceConnection.mockResolvedValue(undefined);
        mockBleManager.connectToDevice.mockRejectedValueOnce(firstError).mockResolvedValueOnce(connectedDevice);

        const adapter = new RNBleAdapter(devicePicker, 'aurora', { enableAndroidConnectRetry: true });
        const connectionPromise = adapter.requestAndConnect();
        await vi.advanceTimersByTimeAsync(499);
        expect(mockBleManager.connectToDevice).toHaveBeenCalledOnce();

        await vi.advanceTimersByTimeAsync(1);
        const connection = await connectionPromise;

        expect(connection).toMatchObject({ deviceId: 'retry-device', retrySucceeded: true });
        expect(mockBleManager.connectToDevice).toHaveBeenCalledTimes(2);
        // Attempt one gets the whole native timeout; attempt two only what is
        // left of the one 12 s budget after the 500ms backoff (#7038).
        expect(mockBleManager.connectToDevice).toHaveBeenNthCalledWith(1, 'retry-device', { timeout: 12_000 });
        expect(mockBleManager.connectToDevice).toHaveBeenNthCalledWith(2, 'retry-device', { timeout: 11_500 });
        expect(mockBleManager.cancelDeviceConnection).toHaveBeenCalledOnce();
        expect(mockBleManager.startDeviceScan).toHaveBeenCalledOnce();
        expect(devicePicker).toHaveBeenCalledOnce();
        expect(connectedDevice.requestMTU).toHaveBeenCalledOnce();
        expect(connectedDevice.discoverAllServicesAndCharacteristics).toHaveBeenCalledOnce();
        expect(deviceWithServices.characteristicsForService).toHaveBeenCalledOnce();
        expect(mockBleManager.onDeviceDisconnected).toHaveBeenCalledOnce();
        expect(adapter.getLastConnectAttemptCount()).toBe(2);
        expect(adapter.getLastConnectFirstAttemptCode()).toBe(133);
      } finally {
        vi.useRealTimers();
      }
    });

    it('continues to the retry when stale-handle cleanup rejects', async () => {
      vi.useFakeTimers();
      try {
        const { devicePicker, connectedDevice } = setupSelectedDevice();
        mockBleManager.connectToDevice
          .mockRejectedValueOnce(androidConnectError(200))
          .mockResolvedValueOnce(connectedDevice);
        mockBleManager.cancelDeviceConnection.mockRejectedValue(new Error('already disconnected'));

        const connectionPromise = new RNBleAdapter(devicePicker, 'aurora', {
          enableAndroidConnectRetry: true,
        }).requestAndConnect();
        await vi.advanceTimersByTimeAsync(500);

        await expect(connectionPromise).resolves.toMatchObject({ retrySucceeded: true });
        expect(mockBleManager.connectToDevice).toHaveBeenCalledTimes(2);
      } finally {
        vi.useRealTimers();
      }
    });

    it('surfaces the original first error when cleanup hangs through the shared deadline', async () => {
      vi.useFakeTimers();
      try {
        const firstError = androidConnectError(205, 147);
        const { devicePicker } = setupSelectedDevice();
        mockBleManager.connectToDevice.mockRejectedValue(firstError);
        mockBleManager.cancelDeviceConnection.mockImplementation(() => new Promise(() => {}));

        const settled = new RNBleAdapter(devicePicker, 'aurora', { enableAndroidConnectRetry: true })
          .requestAndConnect()
          .catch((error: unknown) => error);
        await vi.advanceTimersByTimeAsync(12_000);

        await expect(settled).resolves.toBe(firstError);
        expect(mockBleManager.connectToDevice).toHaveBeenCalledOnce();
        expect(mockBleManager.cancelDeviceConnection).toHaveBeenCalledOnce();
      } finally {
        vi.useRealTimers();
      }
    });

    // 9_501 leaves 2_499ms: one short of the 500ms backoff plus the 2_000ms
    // minimum window attempt two is owed. 11_000 and 11_400 would fit the
    // backoff alone and hand attempt two a few hundred milliseconds.
    it.each([9_501, 11_000, 11_400, 11_500, 11_750, 11_999])(
      'does not begin attempt two or leak a timer when attempt one fails after %ims',
      async (firstFailureDelayMs) => {
        vi.useFakeTimers();
        try {
          const firstError = androidConnectError(201, 133);
          const { devicePicker } = setupSelectedDevice();
          mockBleManager.connectToDevice
            .mockImplementationOnce(
              () => new Promise((_resolve, reject) => setTimeout(() => reject(firstError), firstFailureDelayMs)),
            )
            // A squeezed-in attempt two would still be connecting at the
            // deadline, so the plain timeout would replace firstError.
            .mockImplementationOnce(() => new Promise(() => {}));
          mockBleManager.cancelDeviceConnection.mockResolvedValue(undefined);

          const adapter = new RNBleAdapter(devicePicker, 'aurora', { enableAndroidConnectRetry: true });
          const settled = adapter.requestAndConnect().catch((error: unknown) => error);
          await vi.advanceTimersByTimeAsync(12_000);

          await expect(settled).resolves.toBe(firstError);
          expect(mockBleManager.connectToDevice).toHaveBeenCalledOnce();
          expect(adapter.getLastConnectAttemptCount()).toBe(1);
          // No retry ran, so there is no code that set one off.
          expect(adapter.getLastConnectFirstAttemptCode()).toBeUndefined();
          expect(vi.getTimerCount()).toBe(0);
        } finally {
          // clearAllMocks keeps queued once-implementations, and the unused
          // hanging attempt two would otherwise hang the next test's connect.
          mockBleManager.connectToDevice.mockReset();
          vi.useRealTimers();
        }
      },
    );

    it('retries when attempt one fails with exactly the backoff plus the minimum window left', async () => {
      vi.useFakeTimers();
      try {
        const { devicePicker, connectedDevice } = setupSelectedDevice();
        mockBleManager.connectToDevice
          .mockImplementationOnce(
            () => new Promise((_resolve, reject) => setTimeout(() => reject(androidConnectError(201, 133)), 9_500)),
          )
          .mockImplementationOnce(() => new Promise((resolve) => setTimeout(() => resolve(connectedDevice), 1_999)));
        mockBleManager.cancelDeviceConnection.mockResolvedValue(undefined);

        const adapter = new RNBleAdapter(devicePicker, 'aurora', { enableAndroidConnectRetry: true });
        const settled = adapter.requestAndConnect().catch((error: unknown) => error);
        await vi.advanceTimersByTimeAsync(12_000);

        // Attempt two starts at 10_000ms and connects at 11_999ms, inside the budget.
        await expect(settled).resolves.toMatchObject({ retrySucceeded: true });
        expect(mockBleManager.connectToDevice).toHaveBeenCalledTimes(2);
        expect(adapter.getLastConnectAttemptCount()).toBe(2);
      } finally {
        vi.useRealTimers();
      }
    });

    it('propagates the exact second error, performs exhausted cleanup, and never makes a third attempt', async () => {
      vi.useFakeTimers();
      try {
        const secondError = androidConnectError(201, 147);
        const { devicePicker } = setupSelectedDevice();
        mockBleManager.connectToDevice
          .mockRejectedValueOnce(androidConnectError(201, 133))
          .mockRejectedValueOnce(secondError);
        mockBleManager.cancelDeviceConnection.mockResolvedValue(undefined);

        const adapter = new RNBleAdapter(devicePicker, 'aurora', { enableAndroidConnectRetry: true });
        const settled = adapter.requestAndConnect().catch((error: unknown) => error);
        await vi.advanceTimersByTimeAsync(500);

        await expect(settled).resolves.toBe(secondError);
        expect(mockBleManager.connectToDevice).toHaveBeenCalledTimes(2);
        expect(mockBleManager.cancelDeviceConnection).toHaveBeenCalledTimes(2);
        expect(adapter.getLastConnectAttemptCount()).toBe(2);
        // The retry genuinely lost — the counterpart to the discovery-failure
        // case below, where the same count of 2 comes with a saved connect.
        expect(adapter.getLastConnectRetrySucceeded()).toBe(false);
        // The code that set the retry off, not the one it lost with.
        expect(adapter.getLastConnectFirstAttemptCode()).toBe(133);
      } finally {
        vi.useRealTimers();
      }
    });

    it('still closes the handle when attempt two fails with a non-retryable error', async () => {
      vi.useFakeTimers();
      try {
        const deniedSecondError = androidConnectError(201, 19);
        const { devicePicker } = setupSelectedDevice();
        mockBleManager.connectToDevice
          .mockRejectedValueOnce(androidConnectError(201, 133))
          .mockRejectedValueOnce(deniedSecondError);
        mockBleManager.cancelDeviceConnection.mockResolvedValue(undefined);

        const adapter = new RNBleAdapter(devicePicker, 'aurora', { enableAndroidConnectRetry: true });
        const settled = adapter.requestAndConnect().catch((error: unknown) => error);
        await vi.advanceTimersByTimeAsync(500);

        await expect(settled).resolves.toBe(deniedSecondError);
        expect(mockBleManager.connectToDevice).toHaveBeenCalledTimes(2);
        // Cleanup is not conditional on the second error being retryable — a
        // denied status strands a native GATT handle just the same.
        expect(mockBleManager.cancelDeviceConnection).toHaveBeenCalledTimes(2);
        expect(adapter.getLastConnectAttemptCount()).toBe(2);
      } finally {
        vi.useRealTimers();
      }
    });

    it('surfaces the second error immediately even when the exhausted cleanup hangs', async () => {
      vi.useFakeTimers();
      try {
        const secondError = androidConnectError(205, 133);
        const { devicePicker } = setupSelectedDevice();
        mockBleManager.connectToDevice
          .mockRejectedValueOnce(androidConnectError(201, 133))
          .mockRejectedValueOnce(secondError);
        mockBleManager.cancelDeviceConnection
          .mockResolvedValueOnce(undefined)
          .mockImplementationOnce(() => new Promise(() => {}));

        const settled = new RNBleAdapter(devicePicker, 'aurora', { enableAndroidConnectRetry: true })
          .requestAndConnect()
          .catch((error: unknown) => error);
        // Only the 500ms backoff, not the 12s ceiling: the exhausted-handle
        // cleanup is fire-and-forget, so it can't hold the alert back.
        await vi.advanceTimersByTimeAsync(500);

        await expect(settled).resolves.toBe(secondError);
        expect(mockBleManager.connectToDevice).toHaveBeenCalledTimes(2);
        expect(mockBleManager.cancelDeviceConnection).toHaveBeenCalledTimes(2);
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });

    it('keeps the existing timeout terminal behavior when attempt two hangs, with no late unhandled rejection', async () => {
      vi.useFakeTimers();
      try {
        let rejectLateAttempt!: (error: Error) => void;
        const { devicePicker } = setupSelectedDevice();
        mockBleManager.connectToDevice.mockRejectedValueOnce(androidConnectError(201, 133)).mockImplementationOnce(
          () =>
            new Promise((_resolve, reject) => {
              rejectLateAttempt = reject;
            }),
        );
        mockBleManager.cancelDeviceConnection.mockResolvedValue(undefined);

        const settled = new RNBleAdapter(devicePicker, 'aurora', { enableAndroidConnectRetry: true })
          .requestAndConnect()
          .catch((error: unknown) => error);
        await vi.advanceTimersByTimeAsync(12_000);
        const error = await settled;

        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toMatch(/timed out/i);
        expect(mockBleManager.connectToDevice).toHaveBeenCalledTimes(2);
        expect(mockBleManager.cancelDeviceConnection).toHaveBeenCalledTimes(2);

        // The deadline race retains a rejection handler after timeout wins.
        rejectLateAttempt(new Error('native operation settled late'));
        await Promise.resolve();
      } finally {
        vi.useRealTimers();
      }
    });

    it('does not retry denied Android statuses', async () => {
      const deniedError = androidConnectError(201, 19);
      const firstSelection = setupSelectedDevice('denied-device');
      mockBleManager.connectToDevice.mockRejectedValue(deniedError);

      const adapter = new RNBleAdapter(firstSelection.devicePicker, 'aurora', { enableAndroidConnectRetry: true });
      await expect(adapter.requestAndConnect()).rejects.toBe(deniedError);
      expect(mockBleManager.connectToDevice).toHaveBeenCalledOnce();
      expect(adapter.getLastConnectAttemptCount()).toBe(1);
      expect(adapter.getLastConnectFirstAttemptCode()).toBeUndefined();
    });

    it('does not retry a post-connect discovery failure', async () => {
      const secondSelection = setupSelectedDevice('discovery-device');
      const discoveryError = new Error('service discovery failed');
      secondSelection.connectedDevice.discoverAllServicesAndCharacteristics.mockRejectedValue(discoveryError);
      mockBleManager.connectToDevice.mockResolvedValue(secondSelection.connectedDevice);

      await expect(
        new RNBleAdapter(secondSelection.devicePicker, 'aurora', {
          enableAndroidConnectRetry: true,
        }).requestAndConnect(),
      ).rejects.toBe(discoveryError);
      expect(mockBleManager.connectToDevice).toHaveBeenCalledOnce();
      expect(secondSelection.connectedDevice.requestMTU).toHaveBeenCalledOnce();
      expect(secondSelection.connectedDevice.discoverAllServicesAndCharacteristics).toHaveBeenCalledOnce();
    });

    it('still reports the retry as a save when the recovered connect fails during discovery', async () => {
      vi.useFakeTimers();
      try {
        const discoveryError = new Error('service discovery failed');
        const { devicePicker, connectedDevice } = setupSelectedDevice('recovered-then-broken');
        connectedDevice.discoverAllServicesAndCharacteristics.mockRejectedValue(discoveryError);
        mockBleManager.cancelDeviceConnection.mockResolvedValue(undefined);
        mockBleManager.connectToDevice
          .mockRejectedValueOnce(androidConnectError(201, 133))
          .mockResolvedValueOnce(connectedDevice);

        const adapter = new RNBleAdapter(devicePicker, 'aurora', { enableAndroidConnectRetry: true });
        const settled = adapter.requestAndConnect().catch((error: unknown) => error);
        await vi.advanceTimersByTimeAsync(500);

        await expect(settled).resolves.toBe(discoveryError);
        // The retry won the GATT connect and discovery broke afterwards. This is
        // the case `connectAttempts: 2` alone can't tell from a retry that lost —
        // the failure event carries the flag so the hit rate isn't undercounted.
        expect(mockBleManager.connectToDevice).toHaveBeenCalledTimes(2);
        expect(adapter.getLastConnectAttemptCount()).toBe(2);
        expect(adapter.getLastConnectRetrySucceeded()).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('requestAndConnect — GATT 133/147 retry once (board connection plan, item 7)', () => {
    type PendingDelay = { ms: number; resolve: () => void };

    // The connect runs through scan, pick, scan stop, attempt one, cleanup and
    // the backoff, each a few promise hops, with no JS timer in between.
    async function flushMicrotasks() {
      for (let tick = 0; tick < 100; tick++) {
        await Promise.resolve();
      }
    }

    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      // clearAllMocks keeps queued once-implementations; a leftover one would
      // leak into the next test's connect.
      mockBleManager.connectToDevice.mockReset();
      mockBleManager.stopDeviceScan.mockReset();
      vi.useRealTimers();
    });

    it.each([133, 147])('connects with exactly one retry after GATT %i', async (gattStatus) => {
      const { devicePicker, connectedDevice } = setupSelectedDevice();
      mockBleManager.cancelDeviceConnection.mockResolvedValue(undefined);
      mockBleManager.connectToDevice
        .mockRejectedValueOnce(androidConnectError(201, gattStatus))
        .mockResolvedValueOnce(connectedDevice);

      const adapter = new RNBleAdapter(devicePicker, 'aurora', { enableAndroidConnectRetry: true });
      const connecting = adapter.requestAndConnect();
      await vi.advanceTimersByTimeAsync(500);

      await expect(connecting).resolves.toMatchObject({ deviceId: 'retry-device', retrySucceeded: true });
      expect(mockBleManager.connectToDevice).toHaveBeenCalledTimes(2);
      expect(devicePicker).toHaveBeenCalledOnce();
      expect(adapter.getLastConnectAttemptCount()).toBe(2);
      expect(adapter.getLastConnectFirstAttemptCode()).toBe(gattStatus);
    });

    it('fails with the second error after GATT 133 twice: one retry, no third attempt', async () => {
      const secondError = androidConnectError(201, 133);
      const { devicePicker } = setupSelectedDevice();
      mockBleManager.cancelDeviceConnection.mockResolvedValue(undefined);
      mockBleManager.connectToDevice
        .mockRejectedValueOnce(androidConnectError(201, 133))
        .mockRejectedValueOnce(secondError);

      const adapter = new RNBleAdapter(devicePicker, 'aurora', { enableAndroidConnectRetry: true });
      const settled = adapter.requestAndConnect().catch((error: unknown) => error);
      // Well past the whole budget: nothing else may start.
      await vi.advanceTimersByTimeAsync(20_000);

      await expect(settled).resolves.toBe(secondError);
      expect(mockBleManager.connectToDevice).toHaveBeenCalledTimes(2);
      expect(adapter.getLastConnectAttemptCount()).toBe(2);
      expect(adapter.getLastConnectRetrySucceeded()).toBe(false);
      expect(adapter.getLastConnectFirstAttemptCode()).toBe(133);
    });

    it('records a null first-attempt code when Android left the GATT status out', async () => {
      const { devicePicker, connectedDevice } = setupSelectedDevice();
      mockBleManager.cancelDeviceConnection.mockResolvedValue(undefined);
      mockBleManager.connectToDevice
        .mockRejectedValueOnce(androidConnectError(205))
        .mockResolvedValueOnce(connectedDevice);

      const adapter = new RNBleAdapter(devicePicker, 'aurora', { enableAndroidConnectRetry: true });
      const connecting = adapter.requestAndConnect();
      await vi.advanceTimersByTimeAsync(500);

      await expect(connecting).resolves.toMatchObject({ retrySucceeded: true });
      expect(adapter.getLastConnectFirstAttemptCode()).toBeNull();
    });

    it.each([
      ['a denied GATT status', androidConnectError(201, 8)],
      ['a native connect timeout', androidConnectError(3)],
      ['a plain error', new Error('Device is not connected')],
    ])('does not retry %s', async (_label, firstError) => {
      const { devicePicker } = setupSelectedDevice();
      mockBleManager.cancelDeviceConnection.mockResolvedValue(undefined);
      mockBleManager.connectToDevice.mockRejectedValueOnce(firstError);

      const adapter = new RNBleAdapter(devicePicker, 'aurora', { enableAndroidConnectRetry: true });
      const settled = adapter.requestAndConnect().catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(12_000);

      await expect(settled).resolves.toBe(firstError);
      expect(mockBleManager.connectToDevice).toHaveBeenCalledOnce();
      expect(mockBleManager.cancelDeviceConnection).not.toHaveBeenCalled();
      expect(adapter.getLastConnectFirstAttemptCode()).toBeUndefined();
    });

    it('waits for the scan to stop before the first connect on Android', async () => {
      const { devicePicker, connectedDevice } = setupSelectedDevice();
      let finishScanStop!: () => void;
      mockBleManager.stopDeviceScan.mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            finishScanStop = resolve;
          }),
      );
      mockBleManager.connectToDevice.mockResolvedValue(connectedDevice);

      const connecting = new RNBleAdapter(devicePicker, 'aurora', {
        enableAndroidConnectRetry: true,
      }).requestAndConnect();
      await flushMicrotasks();

      expect(mockBleManager.stopDeviceScan).toHaveBeenCalled();
      expect(mockBleManager.connectToDevice).not.toHaveBeenCalled();

      finishScanStop();
      await expect(connecting).resolves.toMatchObject({ deviceId: 'retry-device' });
      expect(mockBleManager.connectToDevice).toHaveBeenCalledOnce();
    });

    it('still connects when the scan stop rejects', async () => {
      const { devicePicker, connectedDevice } = setupSelectedDevice();
      mockBleManager.stopDeviceScan.mockRejectedValue(new Error('BluetoothLE is in unknown state'));
      mockBleManager.connectToDevice.mockResolvedValue(connectedDevice);

      const connecting = new RNBleAdapter(devicePicker, 'aurora', {
        enableAndroidConnectRetry: true,
      }).requestAndConnect();

      await expect(connecting).resolves.toMatchObject({ deviceId: 'retry-device' });
      expect(mockBleManager.connectToDevice).toHaveBeenCalledOnce();
    });

    it('times out instead of hanging when the scan stop never answers', async () => {
      const { devicePicker } = setupSelectedDevice();
      mockBleManager.stopDeviceScan.mockImplementation(() => new Promise<void>(() => {}));

      const settled = new RNBleAdapter(devicePicker, 'aurora', { enableAndroidConnectRetry: true })
        .requestAndConnect()
        .catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(12_000);

      const error = await settled;
      expect((error as Error).message).toMatch(/timed out/i);
      expect(mockBleManager.connectToDevice).not.toHaveBeenCalled();
    });

    it('keeps the iOS fire-and-forget scan stop: no wait before the connect', async () => {
      const { devicePicker, connectedDevice } = setupSelectedDevice();
      mockBleManager.stopDeviceScan.mockImplementation(() => new Promise<void>(() => {}));
      mockBleManager.connectToDevice.mockResolvedValue(connectedDevice);

      // No enableAndroidConnectRetry: what createBluetoothAdapter builds on iOS.
      const connecting = new RNBleAdapter(devicePicker, 'aurora').requestAndConnect();

      await expect(connecting).resolves.toMatchObject({ deviceId: 'retry-device' });
      expect(mockBleManager.connectToDevice).toHaveBeenCalledWith('retry-device', { timeout: 12_000 });
    });

    describe('while Android has paused JS timers (#7038)', () => {
      let pendingDelays: PendingDelay[] = [];

      beforeEach(() => {
        pendingDelays = [];
        mockRuntime.platformOs = 'android';
        mockRuntime.appState = 'background';
        mockNativeModules.sessionPresenceNative = {
          delay: vi.fn(
            (ms: number) =>
              new Promise<void>((resolve) => {
                pendingDelays.push({ ms, resolve });
              }),
          ),
        };
      });

      it('runs the retry backoff on the native clock', async () => {
        const { devicePicker, connectedDevice } = setupSelectedDevice();
        mockBleManager.cancelDeviceConnection.mockResolvedValue(undefined);
        mockBleManager.connectToDevice
          .mockRejectedValueOnce(androidConnectError(201, 133))
          .mockResolvedValueOnce(connectedDevice);

        const connecting = new RNBleAdapter(devicePicker, 'aurora', {
          enableAndroidConnectRetry: true,
        }).requestAndConnect();
        await flushMicrotasks();
        expect(mockBleManager.connectToDevice).toHaveBeenCalledOnce();

        // The JS timers never fire. The native backoff does.
        const backoff = pendingDelays.find((pending) => pending.ms === 500);
        expect(backoff).toBeDefined();
        backoff?.resolve();
        await flushMicrotasks();

        expect(mockBleManager.connectToDevice).toHaveBeenCalledTimes(2);
        await expect(connecting).resolves.toMatchObject({ retrySucceeded: true });
      });

      it('ends a hanging retry on the native clock with the plain timeout', async () => {
        const { devicePicker } = setupSelectedDevice();
        mockBleManager.cancelDeviceConnection.mockResolvedValue(undefined);
        mockBleManager.connectToDevice
          .mockRejectedValueOnce(androidConnectError(201, 147))
          .mockImplementationOnce(() => new Promise(() => {}));

        const settled = new RNBleAdapter(devicePicker, 'aurora', { enableAndroidConnectRetry: true })
          .requestAndConnect()
          .catch((error: unknown) => error);
        await flushMicrotasks();
        pendingDelays.find((pending) => pending.ms === 500)?.resolve();
        await flushMicrotasks();
        expect(mockBleManager.connectToDevice).toHaveBeenCalledTimes(2);

        // Every native deadline still pending fires; the JS clock stays put.
        for (const pending of pendingDelays) pending.resolve();
        await flushMicrotasks();

        const error = await settled;
        expect((error as Error).message).toMatch(/timed out/i);
      });
    });
  });

  describe('onDisconnect', () => {
    it('returns an unsubscribe function', () => {
      const adapter = new RNBleAdapter(createMockDevicePicker());
      const callback = vi.fn();

      const unsubscribe = adapter.onDisconnect(callback);

      expect(typeof unsubscribe).toBe('function');
    });

    it('unsubscribe clears the callback', () => {
      const adapter = new RNBleAdapter(createMockDevicePicker());
      const callback = vi.fn();

      const unsubscribe = adapter.onDisconnect(callback);
      unsubscribe();

      // After unsubscribe, the callback reference should be cleared.
      // We can verify by setting another callback and checking it works.
      const secondCallback = vi.fn();
      const unsubscribe2 = adapter.onDisconnect(secondCallback);

      expect(typeof unsubscribe2).toBe('function');
    });

    it('forwards a ble-plx disconnect error as BleDisconnectInfo', async () => {
      const adapter = setupConnectableAdapter(
        'aurora',
        'dev-disc',
        vi.fn().mockResolvedValue([
          {
            uuid: 'uart-write-uuid',
            isWritableWithoutResponse: true,
            writeWithoutResponse: vi.fn().mockResolvedValue(undefined),
          },
        ]),
      );
      await adapter.requestAndConnect();

      const callback = vi.fn();
      adapter.onDisconnect(callback);

      // Fire the handler react-native-ble-plx was handed, shaped like an iOS
      // peer-terminated drop (CBError code 7) — what a takeover looks like.
      const handler = mockBleManager.onDeviceDisconnected.mock.calls.at(-1)?.[1] as
        | ((error: unknown, device: unknown) => void)
        | undefined;
      handler?.(
        { errorCode: 201, iosErrorCode: 7, androidErrorCode: null, reason: 'Peripheral disconnected', message: 'msg' },
        null,
      );

      expect(callback).toHaveBeenCalledWith(
        expect.objectContaining({
          source: 'ble-plx',
          bleErrorCode: 201,
          iosErrorCode: 7,
          description: 'Peripheral disconnected',
        }),
      );
    });

    it.each([5, 8, 19, 133])('forwards patched Android disconnect status %s', async (androidErrorCode) => {
      const adapter = setupConnectableAdapter(
        'moonboard',
        'dev-disc-android',
        vi.fn().mockResolvedValue([{ uuid: 'uart-write-uuid' }]),
      );
      await adapter.requestAndConnect();
      const callback = vi.fn();
      adapter.onDisconnect(callback);
      const handler = mockBleManager.onDeviceDisconnected.mock.calls.at(-1)?.[1] as
        | ((error: unknown, device: unknown) => void)
        | undefined;
      handler?.({ errorCode: 201, androidErrorCode, iosErrorCode: null, reason: 'Link dropped' }, null);
      expect(callback).toHaveBeenCalledOnce();
      expect(callback).toHaveBeenCalledWith(
        expect.objectContaining({
          source: 'ble-plx',
          bleErrorCode: 201,
          androidErrorCode,
          description: 'Link dropped',
        }),
      );
    });

    it('forwards a clean (null-error) ble-plx drop as a source-only BleDisconnectInfo', async () => {
      const adapter = setupConnectableAdapter(
        'aurora',
        'dev-disc-clean',
        vi.fn().mockResolvedValue([
          {
            uuid: 'uart-write-uuid',
            isWritableWithoutResponse: true,
            writeWithoutResponse: vi.fn().mockResolvedValue(undefined),
          },
        ]),
      );
      await adapter.requestAndConnect();

      const callback = vi.fn();
      adapter.onDisconnect(callback);
      const handler = mockBleManager.onDeviceDisconnected.mock.calls.at(-1)?.[1] as
        | ((error: unknown, device: unknown) => void)
        | undefined;
      handler?.(null, null);

      expect(callback).toHaveBeenCalledWith({ source: 'ble-plx' });
    });
  });

  describe('requestAndConnect — original MoonBoard (RedBearLab) fallback', () => {
    it('falls back to the RedBearLab service for moonboard when the UART service exposes no write characteristic', async () => {
      const redbearCharacteristic = {
        uuid: 'redbearlab-write-uuid',
        isWritableWithoutResponse: false,
        writeWithoutResponse: vi.fn().mockResolvedValue(undefined),
        writeWithResponse: vi.fn().mockResolvedValue(undefined),
      };
      // UART service is present but carries no matching write characteristic.
      const characteristicsForService = vi.fn().mockImplementation((serviceUuid: string) => {
        if (serviceUuid === 'uart-uuid') return Promise.resolve([]);
        if (serviceUuid === 'redbearlab-uuid') return Promise.resolve([redbearCharacteristic]);
        return Promise.resolve([]);
      });

      const adapter = setupConnectableAdapter('moonboard', 'redbear-empty-device', characteristicsForService);
      await adapter.requestAndConnect();

      // UART queried first, RedBearLab queried as the fallback.
      expect(characteristicsForService).toHaveBeenCalledWith('uart-uuid');
      expect(characteristicsForService).toHaveBeenCalledWith('redbearlab-uuid');

      const data = new Uint8Array([0x01]);
      vi.mocked(splitMessages).mockReturnValue([data]);
      await adapter.write(data);

      // Subsequent writes target the RedBearLab characteristic.
      expect(redbearCharacteristic.writeWithResponse).toHaveBeenCalledOnce();
    });

    it('falls back to the RedBearLab service for moonboard when the UART service lookup throws', async () => {
      const redbearCharacteristic = {
        uuid: 'redbearlab-write-uuid',
        isWritableWithoutResponse: false,
        writeWithoutResponse: vi.fn().mockResolvedValue(undefined),
        writeWithResponse: vi.fn().mockResolvedValue(undefined),
      };
      // react-native-ble-plx throws when the UART service isn't present at all.
      const characteristicsForService = vi.fn().mockImplementation((serviceUuid: string) => {
        if (serviceUuid === 'uart-uuid') return Promise.reject(new Error('Service not found'));
        if (serviceUuid === 'redbearlab-uuid') return Promise.resolve([redbearCharacteristic]);
        return Promise.resolve([]);
      });

      const adapter = setupConnectableAdapter('moonboard', 'redbear-throw-device', characteristicsForService);
      await adapter.requestAndConnect();

      expect(characteristicsForService).toHaveBeenCalledWith('uart-uuid');
      expect(characteristicsForService).toHaveBeenCalledWith('redbearlab-uuid');

      const data = new Uint8Array([0x01]);
      vi.mocked(splitMessages).mockReturnValue([data]);
      await adapter.write(data);

      expect(redbearCharacteristic.writeWithResponse).toHaveBeenCalledOnce();
    });

    it('does not fall back to RedBearLab on aurora and throws when the UART write characteristic is absent', async () => {
      const redbearCharacteristic = {
        uuid: 'redbearlab-write-uuid',
        writeWithoutResponse: vi.fn().mockResolvedValue(undefined),
        writeWithResponse: vi.fn().mockResolvedValue(undefined),
      };
      // The RedBearLab service WOULD match if queried — proving aurora never asks.
      const characteristicsForService = vi.fn().mockImplementation((serviceUuid: string) => {
        if (serviceUuid === 'uart-uuid') return Promise.resolve([]);
        return Promise.resolve([redbearCharacteristic]);
      });

      const adapter = setupConnectableAdapter('aurora', 'aurora-no-fallback-device', characteristicsForService);

      await expect(adapter.requestAndConnect()).rejects.toThrow('UART write characteristic not found');
      expect(characteristicsForService).toHaveBeenCalledWith('uart-uuid');
      expect(characteristicsForService).not.toHaveBeenCalledWith('redbearlab-uuid');
      // The dead connection is torn down before the error surfaces.
      expect(mockBleManager.cancelDeviceConnection).toHaveBeenCalledExactlyOnceWith('aurora-no-fallback-device');
    });
  });

  describe('write — write-type gating', () => {
    it('uses writeWithResponse for a moonboard characteristic that is not writable without response', async () => {
      const characteristic = {
        uuid: 'uart-write-uuid',
        isWritableWithoutResponse: false,
        writeWithoutResponse: vi.fn().mockResolvedValue(undefined),
        writeWithResponse: vi.fn().mockResolvedValue(undefined),
      };
      const characteristicsForService = vi.fn().mockResolvedValue([characteristic]);
      const adapter = setupConnectableAdapter('moonboard', 'moon-with-response', characteristicsForService);
      await adapter.requestAndConnect();

      const data = new Uint8Array([0x01]);
      vi.mocked(splitMessages).mockReturnValue([data]);
      await adapter.write(data);

      expect(characteristic.writeWithResponse).toHaveBeenCalledOnce();
      expect(characteristic.writeWithoutResponse).not.toHaveBeenCalled();
    });

    it('uses writeWithoutResponse for a moonboard characteristic that is writable without response', async () => {
      const characteristic = {
        uuid: 'uart-write-uuid',
        isWritableWithoutResponse: true,
        writeWithoutResponse: vi.fn().mockResolvedValue(undefined),
        writeWithResponse: vi.fn().mockResolvedValue(undefined),
      };
      const characteristicsForService = vi.fn().mockResolvedValue([characteristic]);
      const adapter = setupConnectableAdapter('moonboard', 'moon-without-response', characteristicsForService);
      await adapter.requestAndConnect();

      const data = new Uint8Array([0x01]);
      vi.mocked(splitMessages).mockReturnValue([data]);
      await adapter.write(data);

      expect(characteristic.writeWithoutResponse).toHaveBeenCalledOnce();
      expect(characteristic.writeWithResponse).not.toHaveBeenCalled();
    });

    it('always uses writeWithoutResponse for aurora even when the characteristic is not writable without response', async () => {
      const characteristic = {
        uuid: 'uart-write-uuid',
        isWritableWithoutResponse: false,
        writeWithoutResponse: vi.fn().mockResolvedValue(undefined),
        writeWithResponse: vi.fn().mockResolvedValue(undefined),
      };
      const characteristicsForService = vi.fn().mockResolvedValue([characteristic]);
      const adapter = setupConnectableAdapter('aurora', 'aurora-no-response-prop', characteristicsForService);
      await adapter.requestAndConnect();

      const data = new Uint8Array([0x01]);
      vi.mocked(splitMessages).mockReturnValue([data]);
      await adapter.write(data);

      // Family gate wins over the characteristic's reported property.
      expect(characteristic.writeWithoutResponse).toHaveBeenCalledOnce();
      expect(characteristic.writeWithResponse).not.toHaveBeenCalled();
    });

    // Woods rides the moonboard scan family but its firmware needs acknowledged
    // writes (protocol spec §8) whatever its UART characteristic advertises.
    it('uses writeWithResponse when the board prefers it, even for a characteristic writable without response', async () => {
      const characteristic = {
        uuid: 'uart-write-uuid',
        isWritableWithoutResponse: true,
        writeWithoutResponse: vi.fn().mockResolvedValue(undefined),
        writeWithResponse: vi.fn().mockResolvedValue(undefined),
      };
      const characteristicsForService = vi.fn().mockResolvedValue([characteristic]);
      const adapter = setupConnectableAdapter('moonboard', 'woods-prefers-response', characteristicsForService, {
        preferWriteWithResponse: true,
      });
      await adapter.requestAndConnect();

      const data = new Uint8Array([0x01]);
      vi.mocked(splitMessages).mockReturnValue([data]);
      await adapter.write(data);

      expect(characteristic.writeWithResponse).toHaveBeenCalledOnce();
      expect(characteristic.writeWithoutResponse).not.toHaveBeenCalled();
    });

    it('reports the board-preference write type in the write diagnostics', async () => {
      const characteristic = {
        uuid: 'uart-write-uuid',
        isWritableWithoutResponse: true,
        writeWithoutResponse: vi.fn().mockResolvedValue(undefined),
        writeWithResponse: vi.fn().mockResolvedValue(undefined),
      };
      const characteristicsForService = vi.fn().mockResolvedValue([characteristic]);
      const adapter = setupConnectableAdapter('moonboard', 'woods-diagnostics', characteristicsForService, {
        preferWriteWithResponse: true,
      });
      await adapter.requestAndConnect();

      const data = new Uint8Array([0x01]);
      vi.mocked(splitMessages).mockReturnValue([data]);
      await adapter.write(data);

      await expect(adapter.getLastWriteDiagnostics()).resolves.toMatchObject({
        writeType: 'withResponse',
        writeTypeSource: 'boardPreference',
      });
    });

    it('leaves the write type alone when the board preference is absent or false', async () => {
      const characteristic = {
        uuid: 'uart-write-uuid',
        isWritableWithoutResponse: true,
        writeWithoutResponse: vi.fn().mockResolvedValue(undefined),
        writeWithResponse: vi.fn().mockResolvedValue(undefined),
      };
      const characteristicsForService = vi.fn().mockResolvedValue([characteristic]);
      const adapter = setupConnectableAdapter('moonboard', 'moon-preference-false', characteristicsForService, {
        preferWriteWithResponse: false,
      });
      await adapter.requestAndConnect();

      const data = new Uint8Array([0x01]);
      vi.mocked(splitMessages).mockReturnValue([data]);
      await adapter.write(data);

      expect(characteristic.writeWithoutResponse).toHaveBeenCalledOnce();
      expect(characteristic.writeWithResponse).not.toHaveBeenCalled();
      // No source key at all — only the board preference names one.
      const diagnostics = await adapter.getLastWriteDiagnostics();
      expect(diagnostics).not.toHaveProperty('writeTypeSource');
    });
  });

  describe('write — MTU-sized chunking and diagnostics (#3230)', () => {
    it('requests ATT MTU 247 on connect (below the iOS-26.5 ATT-512 cliff)', async () => {
      const requestMtuFn = vi.fn().mockResolvedValue({ mtu: 247 });
      const { adapter } = setupWriteDiagnosticsAdapter('aurora', requestMtuFn);

      await adapter.requestAndConnect();

      expect(requestMtuFn).toHaveBeenCalledWith(247);
    });

    it('sizes Aurora write chunks from the negotiated MTU (247 → 244)', async () => {
      const { adapter } = setupWriteDiagnosticsAdapter('aurora', vi.fn().mockResolvedValue({ mtu: 247 }));
      await adapter.requestAndConnect();

      const data = new Uint8Array([0x01, 0x02, 0x03]);
      vi.mocked(splitMessages).mockReturnValue([data]);
      await adapter.write(data);

      expect(splitMessages).toHaveBeenCalledWith(data, 244);
    });

    it('keeps MoonBoard writes on the proven 20-byte chunks and skips MTU negotiation entirely', async () => {
      const requestMtuFn = vi.fn().mockResolvedValue({ mtu: 247 });
      const { adapter } = setupWriteDiagnosticsAdapter('moonboard', requestMtuFn);
      await adapter.requestAndConnect();

      const data = new Uint8Array([0x01, 0x02, 0x03]);
      vi.mocked(splitMessages).mockReturnValue([data]);
      await adapter.write(data);

      // No requestMTU for the moonboard family — chunks are pinned at 20 and
      // the RedBearLab box shouldn't see avoidable GATT ops.
      expect(requestMtuFn).not.toHaveBeenCalled();
      expect(splitMessages).toHaveBeenCalledWith(data, 20);
    });

    it('keeps the 20-byte chunks and MTU skip for an acknowledged-write board (Woods)', async () => {
      // Same family gating as the MoonBoard case above — preferring
      // write-with-response must not disturb chunk size or MTU negotiation.
      const requestMtuFn = vi.fn().mockResolvedValue({ mtu: 247 });
      const { adapter, writeWithResponseFn } = setupWriteDiagnosticsAdapter('moonboard', requestMtuFn, undefined, {
        preferWriteWithResponse: true,
      });
      await adapter.requestAndConnect();

      const data = new Uint8Array([0x01, 0x02, 0x03]);
      vi.mocked(splitMessages).mockReturnValue([data]);
      await adapter.write(data);

      expect(requestMtuFn).not.toHaveBeenCalled();
      expect(splitMessages).toHaveBeenCalledWith(data, 20);
      expect(writeWithResponseFn).toHaveBeenCalledOnce();
      await expect(adapter.getLastWriteDiagnostics()).resolves.toEqual({
        origin: 'js',
        writeType: 'withResponse',
        writeTypeSource: 'boardPreference',
        negotiatedMtu: 23,
        chunkSize: 20,
        chunkCount: 1,
      });
    });

    it('falls back to the default ATT chunk (20) when MTU negotiation rejects', async () => {
      // requestMTU rejects → negotiatedMtu = connected.mtu (23) → chunk clamps to 20.
      const { adapter } = setupWriteDiagnosticsAdapter(
        'aurora',
        vi.fn().mockRejectedValue(new Error('MTU negotiation failed')),
        23,
      );
      await adapter.requestAndConnect();

      const data = new Uint8Array([0x01]);
      vi.mocked(splitMessages).mockReturnValue([data]);
      await adapter.write(data);

      expect(splitMessages).toHaveBeenCalledWith(data, 20);
    });

    it('exposes the last write MTU, chunk size and chunk count via getLastWriteDiagnostics', async () => {
      const { adapter } = setupWriteDiagnosticsAdapter('aurora', vi.fn().mockResolvedValue({ mtu: 247 }));
      await adapter.requestAndConnect();

      const data = new Uint8Array([0x01, 0x02]);
      vi.mocked(splitMessages).mockReturnValue([new Uint8Array([0x01]), new Uint8Array([0x02])]);
      await adapter.write(data);

      await expect(adapter.getLastWriteDiagnostics()).resolves.toEqual({
        origin: 'js',
        writeType: 'withoutResponse',
        negotiatedMtu: 247,
        chunkSize: 244,
        chunkCount: 2,
      });
    });
  });

  // #7025: Android stops firing JS timers while the activity is paused, so a
  // send started from the session notification used to write chunk 1 and then
  // wait in the inter-chunk setTimeout until the app came back. Fake timers
  // that are never advanced stand in for those paused timers.
  describe('write — inter-chunk delay while backgrounded (#7025)', () => {
    // A 48-byte MoonBoard packet goes out as 20/20/8.
    const moonChunks = [new Uint8Array(20).fill(1), new Uint8Array(20).fill(2), new Uint8Array(8).fill(3)];

    async function connectMoonBoard() {
      const harness = setupWriteDiagnosticsAdapter('moonboard', vi.fn().mockResolvedValue({ mtu: 247 }));
      await harness.adapter.requestAndConnect();
      vi.mocked(splitMessages).mockReturnValue(moonChunks);
      return harness;
    }

    async function flushMicrotasks() {
      for (let tick = 0; tick < 20; tick++) {
        await Promise.resolve();
      }
    }

    it('writes every chunk of a backgrounded Android send without waiting on a JS timer', async () => {
      const { adapter, writeFn } = await connectMoonBoard();
      mockRuntime.platformOs = 'android';
      mockRuntime.appState = 'background';
      vi.useFakeTimers();
      try {
        const writePromise = adapter.write(new Uint8Array(48));
        await flushMicrotasks();

        expect(writeFn).toHaveBeenCalledTimes(3);
        expect(vi.getTimerCount()).toBe(0);
        await writePromise;
      } finally {
        await vi.runAllTimersAsync();
        vi.useRealTimers();
      }
    });

    it('writes every chunk of a large Aurora send from the Android background too', async () => {
      const { adapter, writeFn } = setupWriteDiagnosticsAdapter('aurora', vi.fn().mockResolvedValue({ mtu: 247 }));
      await adapter.requestAndConnect();
      vi.mocked(splitMessages).mockReturnValue([new Uint8Array(244), new Uint8Array(56)]);
      mockRuntime.platformOs = 'android';
      mockRuntime.appState = 'background';
      vi.useFakeTimers();
      try {
        const writePromise = adapter.write(new Uint8Array(300));
        await flushMicrotasks();

        expect(writeFn).toHaveBeenCalledTimes(2);
        await writePromise;
      } finally {
        await vi.runAllTimersAsync();
        vi.useRealTimers();
      }
    });

    it('still waits the inter-chunk delay for a foregrounded Android send', async () => {
      const { adapter, writeFn } = await connectMoonBoard();
      mockRuntime.platformOs = 'android';
      mockRuntime.appState = 'active';
      vi.useFakeTimers();
      try {
        const writePromise = adapter.write(new Uint8Array(48));
        await flushMicrotasks();

        expect(writeFn).toHaveBeenCalledTimes(1);

        await vi.runAllTimersAsync();
        await writePromise;
        expect(writeFn).toHaveBeenCalledTimes(3);
      } finally {
        vi.useRealTimers();
      }
    });

    it('still waits the inter-chunk delay on iOS whatever the app state', async () => {
      const { adapter, writeFn } = await connectMoonBoard();
      mockRuntime.platformOs = 'ios';
      mockRuntime.appState = 'background';
      vi.useFakeTimers();
      try {
        const writePromise = adapter.write(new Uint8Array(48));
        await flushMicrotasks();

        expect(writeFn).toHaveBeenCalledTimes(1);

        await vi.runAllTimersAsync();
        await writePromise;
        expect(writeFn).toHaveBeenCalledTimes(3);
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
