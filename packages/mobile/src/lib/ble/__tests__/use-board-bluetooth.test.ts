// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { Alert } from 'react-native';
import { getDiagnosticSnapshot, initializeMobileDiagnostics } from '../../mobile-diagnostics';
import type { HoldPlacement } from '../../../components/board-renderer/types';
import {
  reactNativePermissionHarness,
  resetReactNativePermissionHarness,
} from './react-native-permissions-test-harness';

// ── Mock native modules that use-board-bluetooth.ts imports transitively ──

const mockBluetoothAlert = vi.hoisted(() => ({ alert: vi.fn() }));

const mockBleManager = vi.hoisted(() => ({
  state: vi.fn().mockResolvedValue('PoweredOn'),
  onStateChange: vi.fn(),
  // For the tests that drive the real ble-plx adapter's scan (#5654).
  startDeviceScan: vi.fn(),
  stopDeviceScan: vi.fn(),
  // For the saved-board tests that let the real adapter reach its connect (#5658).
  connectToDevice: vi.fn(),
  cancelDeviceConnection: vi.fn().mockResolvedValue(undefined),
  onDeviceDisconnected: vi.fn(() => ({ remove: vi.fn() })),
}));

// Mutable so a test can put the app in the background and assert what the hook
// tells native about it (`appActive` on configureBoard — see #4499).
const mockAppState = vi.hoisted(() => ({
  currentState: 'active' as 'active' | 'background' | 'inactive',
  addEventListener: vi.fn(() => ({ remove: vi.fn() })),
}));

vi.mock('react-native', async () => {
  const { reactNativePermissionHarness: harness } = await import('./react-native-permissions-test-harness');
  return {
    Alert: mockBluetoothAlert,
    AppState: mockAppState,
    Platform: harness.platform,
    PermissionsAndroid: harness.permissionsAndroid,
  };
});

vi.mock('react-native-ble-plx', () => ({
  State: {
    PoweredOn: 'PoweredOn',
    PoweredOff: 'PoweredOff',
    Unknown: 'Unknown',
  },
}));

vi.mock('../ble-manager', () => ({
  getBleManager: () => mockBleManager,
}));

// bluetooth-authorization reads the iOS-only BoardBle module (and importing the
// real module index loads expo-modules-core). Null is Android, web, or a binary
// without the module: the paths this suite covers, unchanged by the
// ask-at-first-scan work.
vi.mock('../../../../modules/live-activity/src/index', () => ({ boardBleNative: null, sessionPresenceNative: null }));

vi.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: vi.fn().mockResolvedValue(undefined),
  deactivateKeepAwake: vi.fn().mockResolvedValue(undefined),
}));

const mockGetAuroraBluetoothPacket = vi.hoisted(() => vi.fn());
const mockParseApiLevel = vi.hoisted(() => vi.fn());
const mockParseSerialNumber = vi.hoisted(() => vi.fn());
vi.mock('@boardsesh/ble-protocol/aurora', async (importOriginal) => ({
  getAuroraBluetoothPacket: mockGetAuroraBluetoothPacket,
  parseApiLevel: mockParseApiLevel,
  parseBoardTypeFromDeviceName: vi.fn(),
  parseSerialNumber: mockParseSerialNumber,
  // The real rule (a bare Aurora name, no `#serial`): which boxes are
  // remembered by device id is what the Kilter-built tests pin.
  isKilterBuiltBox: (await importOriginal<typeof import('@boardsesh/ble-protocol/aurora')>()).isKilterBuiltBox,
}));

const mockTrack = vi.hoisted(() => vi.fn());
vi.mock('../../analytics', () => ({
  track: mockTrack,
  capture: mockTrack,
}));

const mockGetLedPlacements = vi.hoisted(() => vi.fn());
vi.mock('@boardsesh/board-constants/led-placements', () => ({
  getLedPlacements: mockGetLedPlacements,
}));

const mockGetMoonboardBluetoothPacket = vi.hoisted(() => vi.fn());
vi.mock('@boardsesh/ble-protocol/moonboard', () => ({
  getMoonboardBluetoothPacket: mockGetMoonboardBluetoothPacket,
  isMoonboardDeviceName: vi.fn((name?: string) => !!name && name.startsWith('MoonBoard')),
}));

const mockTranslate = vi.hoisted(() => (key: string) => key);
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: mockTranslate }),
}));

// The serial-recording path imports the GraphQL HTTP client, which transitively
// pulls in expo-secure-store (via the auth interceptor) — unavailable in the
// test environment. Short-circuit it; these tests only exercise the pure helpers.
vi.mock('../../graphql/client', () => ({
  getHttpClient: vi.fn(() => ({ request: vi.fn().mockResolvedValue({ recordBoardSerial: null }) })),
}));

// The serial-recording path also reads the stored auth token to skip the
// mutation when signed out. auth-store imports expo-secure-store directly, which
// is unavailable in the test environment — stub it with a present token.
vi.mock('../../auth-store', () => ({
  getAuthToken: vi.fn().mockResolvedValue('test-token'),
}));

vi.mock('../adapter', () => ({
  RNBleAdapter: vi.fn(),
}));

// Lets a test stand in the web fork's answer (use-ble-permissions.web.ts), which
// the native module this file resolves to never gives. Null = the real module.
const permissionStatusOverride = vi.hoisted(() => ({ status: null as 'unsupported' | 'granted' | null }));
const browserGuidance = vi.hoisted(() => ({ show: null as BrowserBluetoothGuidance | null }));
vi.mock('../use-browser-bluetooth-guidance', () => ({
  useBrowserBluetoothGuidance: () => browserGuidance.show,
}));
vi.mock('../use-ble-permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../use-ble-permissions')>();
  return {
    ...actual,
    requestBleRuntimePermissionStatus: () =>
      permissionStatusOverride.status !== null
        ? Promise.resolve(permissionStatusOverride.status)
        : actual.requestBleRuntimePermissionStatus(),
  };
});

// The remembered-board persistence store pulls in AsyncStorage transitively;
// mock it so the hook's persist/hydrate wiring can be asserted without a native
// module, and so its behaviour is observable via these spies (#3609).
const mockLastConnectedBoardStore = vi.hoisted(() => ({
  getStoredLastConnectedBoard: vi.fn(
    async (): Promise<{ configKey: string; serial?: string; deviceId?: string; forgetAfter?: number } | null> => null,
  ),
  setStoredLastConnectedBoard: vi.fn(async () => {}),
  clearStoredLastConnectedBoard: vi.fn(async () => {}),
}));
vi.mock('../last-connected-board-store', () => mockLastConnectedBoardStore);
// The per-board handles (#7076) persist through the same preference store.
const mockKnownBoardDevicesStore = vi.hoisted(() => ({
  getStoredKnownBoardDevices: vi.fn(
    async (): Promise<Array<{ configKey: string; serial?: string; deviceId?: string; forgetAfter?: number }>> => [],
  ),
  setStoredKnownBoardDevices: vi.fn(async () => {}),
}));
vi.mock('../known-board-devices-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../known-board-devices-store')>()),
  ...mockKnownBoardDevicesStore,
}));
// Which board a serial-less box is, for the board picker's in-range rows.
const mockRecognizedBoardDevicesStore = vi.hoisted(() => ({
  rememberRecognizedBoardDevice: vi.fn(async () => {}),
  forgetRecognizedBoardDevice: vi.fn(async () => {}),
  clearRecognizedBoardDevices: vi.fn(async () => {}),
}));
vi.mock('../recognized-board-devices-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../recognized-board-devices-store')>()),
  ...mockRecognizedBoardDevicesStore,
}));

// Spy on reportHandledError (keep the real noise-policy/other exports) so a
// connect failure's Sentry tags can be asserted (#3480).
vi.mock('../../error-reporting', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../error-reporting')>();
  return { ...actual, reportHandledError: vi.fn() };
});

// adapter-factory pulls in modules/live-activity/src/index, which pulls in
// expo-modules-core, which references the React Native `__DEV__` global at
// import time. Short-circuiting the factory here avoids that chain — the
// tests below only exercise the pure helpers `convertToMirroredFramesString`
// and `dispatchMoonboardPacket`.
vi.mock('../adapter-factory', () => ({
  createBluetoothAdapter: vi.fn(),
  isNativeIosBleAdapter: vi.fn().mockReturnValue(false),
  // Adoption seam: null/absent = platform without native connection adoption.
  subscribeNativeBleConnected: vi.fn(() => null),
  getNativeBleConnectedDevice: vi.fn(async () => null),
  // The #3314 binary-capability probe. Default true = a binary whose Swift
  // layer drives every board; the old-binary tests flip it to false.
  nativeBleSupportsBoard: vi.fn(() => true),
  nativeBleSupportsPreparedConnections: vi.fn(() => false),
  // The native forget of a kept pairing (a hang-up's 10 minutes ran out, a
  // board switch, sign-out). Resolves whether native forgot it.
  forgetNativeKeptBoard: vi.fn(async () => false),
}));

import {
  createBluetoothAdapter,
  forgetNativeKeptBoard,
  getNativeBleConnectedDevice,
  isNativeIosBleAdapter,
  nativeBleSupportsBoard,
  nativeBleSupportsPreparedConnections,
  subscribeNativeBleConnected,
} from '../adapter-factory';
import { parseBoardTypeFromDeviceName, parseSerialNumber } from '@boardsesh/ble-protocol/aurora';
// The Woods encoder is left unmocked (unlike MoonBoard's) — it is pure, and the
// dispatch tests below assert the real ASCII command, so the LED table is read
// here rather than restated as magic numbers.
import { WOODS_LED_MAPS } from '@boardsesh/board-constants/woods';
// Real Woods geometry, for the same reason: the mirror pairs below are read from
// the board config rather than restated, so a geometry change fails these tests
// instead of quietly disagreeing with them.
import { getWoodsBoardDetails } from '@boardsesh/board-config';
import { toFlatFrames } from '@boardsesh/board-constants/hold-states';
import {
  bleConnectReportLevel,
  bleWriteDiagnosticsProperties,
  convertToMirroredFramesString,
  dispatchMoonboardPacket,
  dispatchWoodsPacket,
  moonboardNumRowsForNative,
  resolveWriteSignal,
  useBoardBluetooth,
  type BleConnectionHandle,
} from '../use-board-bluetooth';
import { getBleEncodingSignature } from '../encoding-signature';
import type { BleWriteDiagnostics, DevicePickerFn } from '../types';
import { reportHandledError } from '../../error-reporting';
import { createBleWriteActivityStore } from '../write-activity-store';
import { HANG_UP_REMEMBER_MS } from '../remembered-board-expiry';
import { forgetRememberedBoardsOnSignOut } from '../remembered-boards-sign-out';
import { groupPickerDevices } from '../picker-device-target';
import { SCAN_TIMEOUT_MS, SERIAL_RECONNECT_GRACE_MS } from '@boardsesh/ble-protocol/scan-constants';
import { AURORA_ADVERTISED_SERVICE_UUID } from '@boardsesh/ble-protocol';
import { BleWriteDisconnectedError } from '@boardsesh/ble-protocol/connection-error';
import type { BleDisconnectInfo } from '../types';
import { RECORD_BOARD_SERIAL } from '@boardsesh/graphql/operations';
import { getHttpClient } from '../../graphql/client';
import type { BrowserBluetoothGuidance } from '../use-browser-bluetooth-guidance';

// The #3314 binary-capability probe defaults to "new binary" (drives every
// board) for the whole file; old-binary tests flip it per test and this
// outermost beforeEach undoes that before the next test.
beforeEach(() => {
  vi.mocked(nativeBleSupportsBoard).mockReturnValue(true);
  vi.mocked(nativeBleSupportsPreparedConnections).mockReturnValue(false);
  browserGuidance.show = null;
  permissionStatusOverride.status = null;
});

// ── Factory helpers ────────────────────────────────────────────────────────

function makePlacement(id: number, mirroredHoldId: number | null): HoldPlacement {
  return { id, mirroredHoldId, cx: 0, cy: 0, r: 10 };
}

type FakeAdapterOverrides = Partial<
  Record<'isAvailable' | 'requestAndConnect' | 'disconnect' | 'write' | 'getConnectionDiagnostics', unknown>
>;

/**
 * A `write` spy typed with the adapter's real signature, so a test can decode the
 * bytes that reached the board. `makeFakeAdapter`'s override map is `unknown`-typed
 * (it takes any shape of stub), which erases that on the returned object.
 */
function makeWriteSpy() {
  return vi.fn<(data: Uint8Array, signal?: AbortSignal) => Promise<void>>().mockResolvedValue(undefined);
}

function makeFakeAdapter(overrides: FakeAdapterOverrides = {}) {
  return {
    prepareBoardConnection: vi.fn().mockResolvedValue(undefined),
    isAvailable: vi.fn().mockResolvedValue(true),
    requestAndConnect: vi.fn().mockResolvedValue({ deviceId: 'device-1', deviceName: 'Kilter Board#123@3' }),
    disconnect: vi.fn().mockResolvedValue(undefined),
    write: vi.fn().mockResolvedValue(undefined),
    onDisconnect: vi.fn(() => () => {}),
    ...overrides,
  };
}

// ── Tests ───────────────────────────────────────────────────────────────

describe('useBoardBluetooth', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetReactNativePermissionHarness();
    mockBleManager.state.mockResolvedValue('PoweredOn');
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('binds live picker evidence capability and explicit selection to its own adapter', async () => {
    let capability: 'supported' | 'unsupported' = 'unsupported';
    vi.mocked(createBluetoothAdapter).mockImplementation(
      (devicePicker) =>
        ({
          ...makeFakeAdapter(),
          getControllerEvidence: () => ({
            scan: {
              version: 1,
              scanId: 'picker-scan',
              source: 'native_ios_picker',
              devices: [],
              complete: false,
              droppedCount: 0,
              capability,
            },
          }),
          requestAndConnect: async () => ({ deviceId: await devicePicker(() => {}), deviceName: 'MoonBoard' }),
        }) as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'moonboard', layoutId: 1, sizeId: 1 }));
    let connecting!: Promise<boolean>;
    await act(async () => {
      connecting = result.current.connect();
    });
    const picker = result.current.pickerState;
    expect(picker?.getEvidenceContext?.()).toEqual({ capability: 'unsupported' });
    capability = 'supported';
    await act(async () => {
      picker?.handleSelect('selected-uart');
      await connecting;
    });
    expect(picker?.getEvidenceContext?.()).toEqual({ capability: 'supported', selectedDeviceId: 'selected-uart' });
  });

  it('attaches the selected failed attempt evidence without adding events', async () => {
    const evidence = {
      scan: {
        version: 1 as const,
        scanId: 'failed-scan',
        source: 'test',
        devices: [],
        complete: true,
        droppedCount: 0,
        capability: 'supported' as const,
      },
      selectedDeviceId: 'failed-controller',
      discoveredServices: ['unhandled-controller-service'],
      discoveryMode: 'full' as const,
      discoveryOutcome: 'failed' as const,
    };
    const fakeAdapter = {
      ...makeFakeAdapter({
        requestAndConnect: vi.fn().mockRejectedValue(new Error('UART write characteristic not found')),
      }),
      getControllerEvidence: () => evidence,
    };
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'moonboard', layoutId: 1, sizeId: 1 }));
    await act(async () => {
      await result.current.connect();
    });
    const failures = mockTrack.mock.calls.filter(([event]) => event === 'Bluetooth Connection Failed');
    expect(failures).toHaveLength(1);
    expect(JSON.parse(failures[0][1].bleEvidence)).toMatchObject(evidence);
    const started = mockTrack.mock.calls.find(([event]) => event === 'Bluetooth Scan Started');
    expect(failures[0][1].bleConnectionAttemptId).toBe(started?.[1].bleConnectionAttemptId);
    expect(mockTrack.mock.calls.filter(([event]) => event === 'Bluetooth Connection Success')).toHaveLength(0);
  });

  it('retains connection evidence for its disconnect after adapter diagnostics clear', async () => {
    const evidence = {
      scan: {
        version: 1 as const,
        scanId: 'own-scan',
        source: 'test',
        devices: [],
        complete: true,
        droppedCount: 0,
        capability: 'supported' as const,
      },
      selectedDeviceId: 'own-controller',
    };
    const fakeAdapter = {
      ...makeFakeAdapter(),
      getControllerEvidence: vi.fn(() => evidence),
    };
    const onConnectionEnded = vi.fn();
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    const { result } = renderHook(() =>
      useBoardBluetooth({ boardName: 'moonboard', layoutId: 1, sizeId: 1, onConnectionEnded }),
    );
    await act(async () => {
      await result.current.connect();
    });
    fakeAdapter.getControllerEvidence.mockReturnValue(undefined as unknown as typeof evidence);
    await act(async () => {
      await result.current.disconnect();
    });
    expect(onConnectionEnded).toHaveBeenCalledWith(expect.objectContaining({ controllerEvidence: evidence }));
    const success = mockTrack.mock.calls.find(([event]) => event === 'Bluetooth Connection Success');
    expect(JSON.parse(success?.[1].bleEvidence)).toMatchObject(evidence);
  });

  it.each(['device-1', 'another-controller'])(
    'merges native GATT diagnostics only for the selected controller: %s',
    async (diagnosticDeviceId) => {
      const scanEvidence = {
        scan: {
          version: 1 as const,
          scanId: 'original-native-scan',
          source: 'native_ios_picker',
          devices: [],
          complete: true,
          droppedCount: 0,
          capability: 'supported' as const,
        },
        selectedDeviceId: 'device-1',
      };
      const fakeAdapter = { ...makeFakeAdapter(), getControllerEvidence: () => scanEvidence };
      vi.mocked(createBluetoothAdapter).mockReturnValue(
        fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
      );
      vi.mocked(getNativeBleConnectedDevice).mockResolvedValueOnce({
        deviceId: diagnosticDeviceId,
        controllerEvidence: {
          deviceId: diagnosticDeviceId,
          advertisementStatus: 'not_observed',
          discoveredServices: ['native-write-service'],
          discoveryMode: 'targeted',
          discoveryOutcome: 'complete',
          writeServiceUuid: 'native-write-service',
          writeCharacteristicUuid: 'native-write-characteristic',
        },
      });
      const onConnectionEnded = vi.fn();
      const { result } = renderHook(() =>
        useBoardBluetooth({ boardName: 'moonboard', layoutId: 1, sizeId: 1, onConnectionEnded }),
      );
      await act(async () => {
        await result.current.connect();
      });
      const success = mockTrack.mock.calls.find(([event]) => event === 'Bluetooth Connection Success');
      const reported = JSON.parse(success?.[1].bleEvidence);
      expect(reported.scan.scanId).toBe('original-native-scan');
      expect(reported.selectedDeviceId).toBe('device-1');
      if (diagnosticDeviceId === 'device-1') {
        expect(reported).toMatchObject({
          discoveredServices: ['native-write-service'],
          discoveryMode: 'targeted',
          discoveryOutcome: 'complete',
          writeServiceUuid: 'native-write-service',
          writeCharacteristicUuid: 'native-write-characteristic',
        });
      } else {
        expect(reported).not.toHaveProperty('discoveredServices');
      }
      expect(scanEvidence).not.toHaveProperty('discoveredServices');
      await act(async () => {
        await result.current.disconnect();
      });
      expect(onConnectionEnded).toHaveBeenCalledWith(expect.objectContaining({ controllerEvidence: reported }));
    },
  );

  it('does not reuse a previous selected controller after an unselected failure', async () => {
    const previousEvidence = {
      scan: {
        version: 1 as const,
        scanId: 'previous-scan',
        source: 'test',
        devices: [],
        complete: true,
        droppedCount: 0,
        capability: 'supported' as const,
      },
      selectedDeviceId: 'previous-controller',
    };
    let currentEvidence: typeof previousEvidence | undefined = previousEvidence;
    let requests = 0;
    const fakeAdapter = {
      ...makeFakeAdapter(),
      requestAndConnect: vi.fn(async () => {
        requests += 1;
        if (requests > 1) {
          currentEvidence = undefined;
          throw new Error('Target board not found during scan');
        }
        return { deviceId: 'previous-controller', deviceName: 'MoonBoard' };
      }),
      getControllerEvidence: () => currentEvidence,
    };
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'moonboard', layoutId: 1, sizeId: 1 }));
    await act(async () => {
      await result.current.connect();
    });
    await act(async () => {
      await result.current.disconnect();
    });
    await act(async () => {
      await result.current.connect();
    });
    const failure = mockTrack.mock.calls.find(([event]) => event === 'Bluetooth Connection Failed');
    expect(failure?.[1]).toMatchObject({ bleEvidenceStatus: 'not_observed' });
    expect(failure?.[1]).not.toHaveProperty('bleEvidence');
  });

  it('uses the active Android adapter diagnostics before the first write', async () => {
    const getConnectionDiagnostics = vi.fn().mockResolvedValue({
      negotiatedMtu: 247,
      chunkSize: 244,
      chosenWriteType: 'withoutResponse',
      supportsWriteWithoutResponse: true,
    });
    const fakeAdapter = makeFakeAdapter({ getConnectionDiagnostics });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    initializeMobileDiagnostics({ launchId: 'android-test-launch' });
    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));
    await act(async () => {
      await result.current.connect();
    });
    expect(getConnectionDiagnostics).toHaveBeenCalledOnce();
    const snapshot = getDiagnosticSnapshot();
    expect(snapshot.completed.ble).toMatchObject({
      name: 'connect',
      outcome: 'success',
      attributes: { mtu: 247, chunkSize: 244, writeType: 'withoutResponse' },
    });
    expect(snapshot.active).toEqual([]);
  });

  it('does not send or reconnect after disconnect while diagnostics are pending', async () => {
    let releaseDiagnostics: ((diagnostics: null) => void) | undefined;
    let diagnosticsStarted: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      diagnosticsStarted = resolve;
    });
    const diagnostics = new Promise<null>((resolve) => {
      releaseDiagnostics = resolve;
    });
    const fakeAdapter = makeFakeAdapter({
      getConnectionDiagnostics: vi.fn(() => {
        diagnosticsStarted?.();
        return diagnostics;
      }),
    });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));
    let pending: Promise<boolean> | undefined;
    await act(async () => {
      pending = result.current.connect('p100r12');
      await started;
    });
    await act(async () => {
      await result.current.disconnect();
    });
    let connected: boolean | undefined;
    await act(async () => {
      releaseDiagnostics?.(null);
      connected = await pending;
    });
    expect(connected).toBe(false);
    expect(result.current.isConnected).toBe(false);
    expect(fakeAdapter.write).not.toHaveBeenCalled();
    expect(mockTrack.mock.calls.find(([name]) => name === 'Bluetooth Connection Success')).toBeUndefined();
  });

  it('finishes the diagnostic operation when the picker is cancelled', async () => {
    initializeMobileDiagnostics({ launchId: 'cancel-test-launch' });
    const fakeAdapter = makeFakeAdapter({
      requestAndConnect: vi.fn().mockRejectedValue(new Error('Device selection cancelled')),
    });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));
    await act(async () => {
      await result.current.connect();
    });
    expect(getDiagnosticSnapshot().completed.ble).toMatchObject({ name: 'connect', outcome: 'cancelled' });
    expect(getDiagnosticSnapshot().active).toEqual([]);
  });

  it('shows permission copy and stops before adapter availability when Android BLE permission is denied', async () => {
    reactNativePermissionHarness.permissionsAndroid.requestMultiple.mockResolvedValue({
      BLUETOOTH_SCAN: 'denied',
      BLUETOOTH_CONNECT: 'granted',
    });
    const { result } = renderHook(() =>
      useBoardBluetooth({
        boardName: 'kilter',
        layoutId: 1,
        sizeId: 1,
      }),
    );

    let connected = true;
    await act(async () => {
      connected = await result.current.connect();
    });

    expect(connected).toBe(false);
    expect(Alert.alert).toHaveBeenCalledWith('ble.permissionRequired', 'ble.errorPermissionDenied', [
      { text: 'ble.cancel', style: 'cancel' },
      { text: 'ble.tryAgain', onPress: expect.any(Function) },
    ]);
    expect(createBluetoothAdapter).not.toHaveBeenCalled();
  });

  it('reports a denied BLE permission to analytics — the Alert used to be the only trace', async () => {
    // Before this event existed, a refusal raised a dialog and emitted nothing,
    // so a whole class of "Bluetooth doesn't work" was invisible in telemetry.
    // The location state rides along because on Android 12+ a permission denial
    // and a location-suppressed empty scan look identical from the outside.
    reactNativePermissionHarness.platform.Version = 33;
    reactNativePermissionHarness.permissionsAndroid.requestMultiple.mockResolvedValue({
      BLUETOOTH_SCAN: 'denied',
      BLUETOOTH_CONNECT: 'denied',
    });
    reactNativePermissionHarness.permissionsAndroid.check.mockResolvedValue(false);

    const { result } = renderHook(() =>
      useBoardBluetooth({
        boardName: 'kilter',
        layoutId: 1,
        sizeId: 1,
      }),
    );

    await act(async () => {
      await result.current.connect();
    });

    await waitFor(() => {
      expect(mockTrack).toHaveBeenCalledWith('Bluetooth Permission Denied', {
        surface: 'connect',
        boardName: 'kilter',
        platform: 'android',
        androidApiLevel: 33,
        androidLocationPermissionGranted: false,
        attempt: 1,
        permission_status: 'denied',
      });
    });
  });

  it('ignores a second connect while one is already in flight', async () => {
    let resolveRequest!: (connection: { deviceId: string; deviceName?: string; retrySucceeded?: boolean }) => void;
    const fakeAdapter = makeFakeAdapter({
      requestAndConnect: vi.fn(
        () =>
          new Promise<{ deviceId: string; deviceName?: string; retrySucceeded?: boolean }>((resolve) => {
            resolveRequest = resolve;
          }),
      ),
    });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'moonboard', layoutId: 1, sizeId: 1 }));

    let firstConnect!: Promise<boolean>;
    let secondConnectResult = true;
    await act(async () => {
      firstConnect = result.current.connect();
      // Let the first attempt get past permissions and adapter creation.
      await Promise.resolve();
      secondConnectResult = await result.current.connect();
    });

    expect(secondConnectResult).toBe(false);
    expect(createBluetoothAdapter).toHaveBeenCalledTimes(1);
    expect(createBluetoothAdapter).toHaveBeenCalledWith(expect.any(Function), 'moonboard', {
      onDiagnosticPhase: expect.any(Function),
      preferWriteWithResponse: false,
      boardName: 'moonboard',
    });

    await act(async () => {
      resolveRequest({ deviceId: 'device-1', deviceName: 'MoonBoard', retrySucceeded: true });
      await firstConnect;
    });
    expect(result.current.isConnected).toBe(true);
    const successEvents = mockTrack.mock.calls.filter(([name]) => name === 'Bluetooth Connection Success');
    expect(successEvents).toHaveLength(1);
    expect(successEvents[0]?.[1]).toMatchObject({ retrySucceeded: true });
    expect(mockTrack.mock.calls.find(([name]) => name === 'Bluetooth Connection Failed')).toBeUndefined();
  });

  it('alerts on a "cancelled"-flavoured native failure instead of staying silent', async () => {
    // CoreBluetooth/ble-plx reject with "Operation was cancelled" for real
    // failures. The old bare /cancel/i regex treated this as a user cancel and
    // showed nothing — the headline "tapped connect and nothing happened" bug.
    const fakeAdapter = makeFakeAdapter({
      requestAndConnect: vi.fn().mockRejectedValue(new Error('Operation was cancelled')),
    });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    await act(async () => {
      await result.current.connect();
    });

    expect(createBluetoothAdapter).toHaveBeenCalledWith(expect.any(Function), 'aurora', {
      onDiagnosticPhase: expect.any(Function),
      preferWriteWithResponse: false,
      boardName: 'kilter',
    });
    expect(Alert.alert).toHaveBeenCalledWith('ble.connectionFailedTitle', 'bluetooth.unknownError');
  });

  it('stays silent when the user dismisses the device picker, and counts it as a cancel not a failure', async () => {
    const fakeAdapter = makeFakeAdapter({
      requestAndConnect: vi.fn().mockRejectedValue(new Error('Device selection cancelled')),
    });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    await act(async () => {
      await result.current.connect();
    });

    expect(Alert.alert).not.toHaveBeenCalled();
    // #3088: a dismissal used to fire 'Bluetooth Connection Failed', which was
    // 70% of that event's volume and inflated the reported connect-failure rate.
    expect(mockTrack.mock.calls.find(([name]) => name === 'Bluetooth Connection Failed')).toBeUndefined();
    const cancelled = mockTrack.mock.calls.find(([name]) => name === 'Bluetooth Connection Cancelled');
    expect(cancelled?.[1]).toMatchObject({ boardName: 'kilter', layoutId: 1, sizeId: 1 });
    // A dismissal has no failure cause to report.
    expect(cancelled?.[1]).not.toHaveProperty('failureReason');
    expect(reportHandledError).not.toHaveBeenCalled();
  });

  it('reports zero connect attempts when the flow never reaches the GATT connect', async () => {
    const fakeAdapter = {
      ...makeFakeAdapter({
        // A scan that never finds the board fails before any GATT connect. (A
        // dismissed picker would too, but that is 'Bluetooth Connection
        // Cancelled' since #3088 and carries no attempt count.)
        requestAndConnect: vi.fn().mockRejectedValue(new Error('Target board not found during scan')),
      }),
      getLastConnectAttemptCount: vi.fn(() => 0),
    };
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    await act(async () => {
      await result.current.connect();
    });

    const failure = mockTrack.mock.calls.find(([name]) => name === 'Bluetooth Connection Failed');
    expect(failure?.[1]).toMatchObject({ failureReason: 'board_not_found', connectAttempts: 0 });
  });

  it('maps a connect timeout to the connect-failed copy', async () => {
    const fakeAdapter = makeFakeAdapter({
      requestAndConnect: vi.fn().mockRejectedValue(new Error('Connection timed out — board may be powered off')),
    });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    await act(async () => {
      await result.current.connect();
    });

    expect(Alert.alert).toHaveBeenCalledWith('ble.connectionFailedTitle', 'bluetooth.connectFailed');
  });

  // The #3088 split has to send every connect rejection to exactly one of the
  // two events. The dismissal row is the one that discriminates — before the
  // split it fired 'Bluetooth Connection Failed' like every other shape. The
  // rest guard the split from over-matching: ble-plx's "Operation was
  // cancelled" is our own connect-timeout abort, not a climber backing out.
  it.each([
    ['Device selection cancelled', 'Bluetooth Connection Cancelled', undefined],
    ['Operation was cancelled', 'Bluetooth Connection Failed', 'write_failed'],
    ['Connection timed out — board may be powered off', 'Bluetooth Connection Failed', 'connect_failed'],
  ] as const)('routes a "%s" connect rejection to %s', async (message, expectedEvent, expectedFailureReason) => {
    const fakeAdapter = makeFakeAdapter({
      requestAndConnect: vi.fn().mockRejectedValue(new Error(message)),
    });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    await act(async () => {
      await result.current.connect();
    });

    const outcomes = mockTrack.mock.calls.filter(
      ([name]) => name === 'Bluetooth Connection Cancelled' || name === 'Bluetooth Connection Failed',
    );
    expect(outcomes.map(([name]) => name)).toEqual([expectedEvent]);
    expect((outcomes[0]?.[1] as { failureReason?: unknown } | undefined)?.failureReason).toBe(expectedFailureReason);
  });

  it('emits one final failure with the exhausted retry error raw codes', async () => {
    const finalError = new Error('Device retry-device was disconnected') as Error & {
      errorCode: number;
      androidErrorCode: number;
    };
    finalError.name = 'BleError';
    finalError.errorCode = 201;
    finalError.androidErrorCode = 147;
    const fakeAdapter = {
      // The adapter owns attempt one and its retry; the hook sees only the exact
      // terminal attempt-two error and must emit its existing failure path once.
      ...makeFakeAdapter({ requestAndConnect: vi.fn().mockRejectedValue(finalError) }),
      getLastConnectAttemptCount: vi.fn(() => 2),
      getLastConnectRetrySucceeded: vi.fn(() => false),
    };
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));
    await act(async () => {
      await result.current.connect();
    });

    const failureEvents = mockTrack.mock.calls.filter(([name]) => name === 'Bluetooth Connection Failed');
    expect(failureEvents).toHaveLength(1);
    expect(failureEvents[0]?.[1]).toMatchObject({
      failureReason: 'connect_failed',
      bleErrorCode: 201,
      androidErrorCode: 147,
      connectAttempts: 2,
      retrySucceeded: false,
    });
    expect(mockTrack.mock.calls.find(([name]) => name === 'Bluetooth Connection Success')).toBeUndefined();
    expect(mockTrack.mock.calls.find(([name]) => name === 'Bluetooth Disconnected')).toBeUndefined();
    expect(mockTrack.mock.calls.find(([name]) => name === 'Bluetooth Connection Stolen')).toBeUndefined();
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    expect(Alert.alert).toHaveBeenCalledWith('ble.connectionFailedTitle', 'bluetooth.connectFailed');
    expect(reportHandledError).toHaveBeenCalledTimes(1);
    expect(reportHandledError).toHaveBeenCalledWith(finalError, expect.any(Object));
  });

  it('marks a failure that followed a recovered connect as a retry that saved the GATT connect', async () => {
    // Two attempts and a failure event, but the retry did NOT lose: it recovered
    // the GATT connect and discovery broke afterwards. Counting saves as
    // (success ∧ attempts=2) / (attempts=2) would miss this one.
    const fakeAdapter = {
      ...makeFakeAdapter({
        requestAndConnect: vi.fn().mockRejectedValue(new Error('UART service was not found')),
      }),
      getLastConnectAttemptCount: vi.fn(() => 2),
      getLastConnectRetrySucceeded: vi.fn(() => true),
    };
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));
    await act(async () => {
      await result.current.connect();
    });

    const failure = mockTrack.mock.calls.find(([name]) => name === 'Bluetooth Connection Failed');
    expect(failure?.[1]).toMatchObject({
      failureReason: 'service_missing',
      connectAttempts: 2,
      retrySucceeded: true,
    });
  });

  it('puts retried and the GATT status that set the retry off on the failure event', async () => {
    const finalError = new Error('Android GATT connect failed') as Error & {
      errorCode: number;
      androidErrorCode: number;
    };
    finalError.name = 'BleError';
    finalError.errorCode = 201;
    finalError.androidErrorCode = 133;
    const fakeAdapter = {
      // GATT 133 twice: the adapter retried once and lost the retry too.
      ...makeFakeAdapter({ requestAndConnect: vi.fn().mockRejectedValue(finalError) }),
      getLastConnectAttemptCount: vi.fn(() => 2),
      getLastConnectRetrySucceeded: vi.fn(() => false),
      getLastConnectFirstAttemptCode: vi.fn(() => 133),
    };
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));
    await act(async () => {
      await result.current.connect();
    });

    const failureEvents = mockTrack.mock.calls.filter(([name]) => name === 'Bluetooth Connection Failed');
    expect(failureEvents).toHaveLength(1);
    expect(failureEvents[0]?.[1]).toMatchObject({
      failureReason: 'connect_failed',
      connectAttempts: 2,
      retried: true,
      retrySucceeded: false,
      firstAttemptCode: 133,
      afterBoardSwitch: false,
    });
    // The existing failure path, once: one alert, the ordinary copy.
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    expect(Alert.alert).toHaveBeenCalledWith('ble.connectionFailedTitle', 'bluetooth.connectFailed');
  });

  it('puts retried=false and no first-attempt code on a first-attempt success', async () => {
    const fakeAdapter = {
      ...makeFakeAdapter(),
      getLastConnectAttemptCount: vi.fn(() => 1),
      getLastConnectFirstAttemptCode: vi.fn(() => undefined),
    };
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));
    await act(async () => {
      await result.current.connect();
    });

    const success = mockTrack.mock.calls.find(([name]) => name === 'Bluetooth Connection Success')?.[1];
    expect(success).toMatchObject({ connectAttempts: 1, retried: false, afterBoardSwitch: false });
    expect(success?.firstAttemptCode).toBeUndefined();
  });

  it('leaves the retry keys off where the adapter never retries (native iOS, web)', async () => {
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      makeFakeAdapter() as unknown as ReturnType<typeof createBluetoothAdapter>,
    );

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));
    await act(async () => {
      await result.current.connect();
    });

    const success = mockTrack.mock.calls.find(([name]) => name === 'Bluetooth Connection Success')?.[1];
    expect(success).toBeDefined();
    expect(success).not.toHaveProperty('retried');
    expect(success).not.toHaveProperty('firstAttemptCode');
  });

  describe('a connect that followed a board switch', () => {
    it.each([
      ['a GATT connect failure', new Error('Connection timed out — board may be powered off')],
      ['an unrecognised failure', new Error('something odd happened')],
    ])('says the switch happened after %s', async (_label, error) => {
      vi.mocked(createBluetoothAdapter).mockReturnValue(
        makeFakeAdapter({ requestAndConnect: vi.fn().mockRejectedValue(error) }) as unknown as ReturnType<
          typeof createBluetoothAdapter
        >,
      );

      const { result } = renderHook(() => useBoardBluetooth({ boardName: 'moonboard', layoutId: 1, sizeId: 1 }));
      await act(async () => {
        await result.current.connect(undefined, undefined, undefined, undefined, { afterBoardSwitch: true });
      });

      expect(Alert.alert).toHaveBeenCalledTimes(1);
      expect(Alert.alert).toHaveBeenCalledWith('ble.connectionFailedTitle', 'bluetooth.boardSwitchConnectFailed');
      expect(mockTrack.mock.calls.find(([name]) => name === 'Bluetooth Connection Failed')?.[1]).toMatchObject({
        afterBoardSwitch: true,
      });
    });

    it('keeps the specific copy for a board that was never found', async () => {
      vi.mocked(createBluetoothAdapter).mockReturnValue(
        makeFakeAdapter({
          requestAndConnect: vi.fn().mockRejectedValue(new Error('Target board not found during scan')),
        }) as unknown as ReturnType<typeof createBluetoothAdapter>,
      );

      const { result } = renderHook(() => useBoardBluetooth({ boardName: 'moonboard', layoutId: 1, sizeId: 1 }));
      await act(async () => {
        await result.current.connect(undefined, undefined, undefined, undefined, { afterBoardSwitch: true });
      });

      expect(Alert.alert).toHaveBeenCalledWith('ble.connectionFailedTitle', 'bluetooth.boardNotFound');
    });

    it('stays silent when the climber dismisses the picker', async () => {
      vi.mocked(createBluetoothAdapter).mockReturnValue(
        makeFakeAdapter({
          requestAndConnect: vi.fn().mockRejectedValue(new Error('Device selection cancelled')),
        }) as unknown as ReturnType<typeof createBluetoothAdapter>,
      );

      const { result } = renderHook(() => useBoardBluetooth({ boardName: 'moonboard', layoutId: 1, sizeId: 1 }));
      await act(async () => {
        await result.current.connect(undefined, undefined, undefined, undefined, { afterBoardSwitch: true });
      });

      expect(Alert.alert).not.toHaveBeenCalled();
    });

    it('marks a board-switch connect that succeeds', async () => {
      vi.mocked(createBluetoothAdapter).mockReturnValue(
        makeFakeAdapter() as unknown as ReturnType<typeof createBluetoothAdapter>,
      );

      const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));
      await act(async () => {
        await result.current.connect(undefined, undefined, undefined, undefined, { afterBoardSwitch: true });
      });

      expect(mockTrack.mock.calls.find(([name]) => name === 'Bluetooth Connection Success')?.[1]).toMatchObject({
        afterBoardSwitch: true,
      });
    });
  });

  it('tags a service_missing failure with the services the board exposed (#3480)', async () => {
    const fakeAdapter = makeFakeAdapter({
      requestAndConnect: vi.fn().mockRejectedValue(new Error('UART service was not found')),
    });
    // Newer binary: the adapter can report what the board actually exposed.
    (fakeAdapter as Record<string, unknown>).getLastConnectDiagnostics = vi
      .fn()
      .mockResolvedValue({ discoveredServices: ['180a', '180f'] });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'moonboard', layoutId: 1, sizeId: 1 }));

    await act(async () => {
      await result.current.connect();
    });

    expect(Alert.alert).toHaveBeenCalledWith('ble.connectionFailedTitle', 'bluetooth.serviceMissing');
    expect(reportHandledError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        tags: {
          source: 'ble-connect',
          failure_category: 'service_missing',
          ble_discovered_services: '180a,180f',
        },
      }),
    );
  });

  it('tags service_missing with "none" when the board exposed no services (#3480)', async () => {
    const fakeAdapter = makeFakeAdapter({
      requestAndConnect: vi.fn().mockRejectedValue(new Error('UART service was not found')),
    });
    (fakeAdapter as Record<string, unknown>).getLastConnectDiagnostics = vi
      .fn()
      .mockResolvedValue({ discoveredServices: [] });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'moonboard', layoutId: 1, sizeId: 1 }));

    await act(async () => {
      await result.current.connect();
    });

    expect(reportHandledError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        tags: expect.objectContaining({ ble_discovered_services: 'none' }),
      }),
    );
  });

  it('omits the discovered-services tag on an old binary without the accessor (#3480)', async () => {
    // No getLastConnectDiagnostics on the adapter → no tag, but still reports.
    const fakeAdapter = makeFakeAdapter({
      requestAndConnect: vi.fn().mockRejectedValue(new Error('UART service was not found')),
    });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'moonboard', layoutId: 1, sizeId: 1 }));

    await act(async () => {
      await result.current.connect();
    });

    expect(reportHandledError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        tags: { source: 'ble-connect', failure_category: 'service_missing' },
      }),
    );
  });

  it('serialises overlapping sendFramesToBoard calls so chunks never interleave', async () => {
    const writeActivityStore = createBleWriteActivityStore();
    const writeEvents: string[] = [];
    let releaseFirstWrite!: () => void;
    const write = vi.fn((packet: Uint8Array) => {
      const label = String(packet[0]);
      writeEvents.push(`start-${label}`);
      if (writeEvents.length === 1) {
        return new Promise<void>((resolve) => {
          releaseFirstWrite = () => {
            writeEvents.push(`end-${label}`);
            resolve();
          };
        });
      }
      writeEvents.push(`end-${label}`);
      return Promise.resolve();
    });
    const fakeAdapter = makeFakeAdapter({ write });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockGetMoonboardBluetoothPacket
      .mockReturnValueOnce({ packet: new Uint8Array([1]) })
      .mockReturnValueOnce({ packet: new Uint8Array([2]) });

    const { result } = renderHook(() =>
      useBoardBluetooth({ boardName: 'moonboard', layoutId: 1, sizeId: 1, writeActivityStore }),
    );

    await act(async () => {
      await result.current.connect();
    });

    let firstSend!: Promise<boolean | undefined>;
    let secondSend!: Promise<boolean | undefined>;
    await act(async () => {
      firstSend = result.current.sendFramesToBoard('p1r12');
      secondSend = result.current.sendFramesToBoard('p2r12');
      // Give the second send every chance to start out of order.
      await Promise.resolve();
      await Promise.resolve();
      expect(writeEvents).toEqual(['start-1']);
      expect(writeActivityStore.getSnapshot()).toBe(true);
      releaseFirstWrite();
      await Promise.all([firstSend, secondSend]);
    });

    expect(writeEvents).toEqual(['start-1', 'end-1', 'start-2', 'end-2']);
    expect(writeActivityStore.getSnapshot()).toBe(false);
  });

  it('does not report write activity for the early no-adapter guard', async () => {
    const writeActivityStore = createBleWriteActivityStore();
    const listener = vi.fn();
    writeActivityStore.subscribe(listener);
    const { result } = renderHook(() =>
      useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1, writeActivityStore }),
    );

    let sendResult: boolean | undefined = true;
    await act(async () => {
      sendResult = await result.current.sendFramesToBoard('p1r12');
    });

    expect(sendResult).toBeUndefined();
    expect(writeActivityStore.getSnapshot()).toBe(false);
    expect(listener).not.toHaveBeenCalled();
  });

  it('releases write activity when an adapter write rejects', async () => {
    const writeActivityStore = createBleWriteActivityStore();
    const activityListener = vi.fn();
    writeActivityStore.subscribe(activityListener);
    const fakeAdapter = makeFakeAdapter({ write: vi.fn().mockRejectedValue(new Error('transient write failure')) });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockGetMoonboardBluetoothPacket.mockReturnValue({
      packet: new Uint8Array([1]),
      skippedRoleCount: 0,
      skippedPositionCount: 0,
      totalPlacements: 1,
      isClear: false,
    });
    const { result } = renderHook(() =>
      useBoardBluetooth({ boardName: 'moonboard', layoutId: 1, sizeId: 1, writeActivityStore }),
    );

    await act(async () => {
      await result.current.connect();
    });
    let sendResult: boolean | undefined = true;
    await act(async () => {
      sendResult = await result.current.sendFramesToBoard('p1r12');
    });

    expect(sendResult).toBe(false);
    expect(writeActivityStore.getSnapshot()).toBe(false);
    expect(activityListener).toHaveBeenCalledTimes(2);
  });

  it('uses an updated moonboardLightAdjacentHolds setting on the live connection', async () => {
    const fakeAdapter = makeFakeAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockGetMoonboardBluetoothPacket.mockReturnValue({
      packet: new Uint8Array([1]),
      skippedRoleCount: 0,
      skippedPositionCount: 0,
      totalPlacements: 1,
      isClear: false,
    });
    const { result, rerender } = renderHook(
      ({ lightAdjacentHolds }) =>
        useBoardBluetooth({
          boardName: 'moonboard',
          layoutId: 1,
          sizeId: 1,
          moonboardLightAdjacentHolds: lightAdjacentHolds,
        }),
      { initialProps: { lightAdjacentHolds: false } },
    );

    await act(async () => {
      await result.current.connect();
    });
    await act(async () => {
      await result.current.sendFramesToBoard('p1r12');
    });
    rerender({ lightAdjacentHolds: true });
    await act(async () => {
      await result.current.sendFramesToBoard('p1r12');
    });

    expect(mockGetMoonboardBluetoothPacket).toHaveBeenNthCalledWith(1, 'p1r12', 18, { lightAdjacentHolds: false });
    expect(mockGetMoonboardBluetoothPacket).toHaveBeenNthCalledWith(2, 'p1r12', 18, { lightAdjacentHolds: true });
  });

  it('tracks connect-initial MoonBoard frames until the adapter write settles', async () => {
    const writeActivityStore = createBleWriteActivityStore();
    let resolveWrite!: () => void;
    const fakeAdapter = makeFakeAdapter({
      write: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            resolveWrite = resolve;
          }),
      ),
    });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockGetMoonboardBluetoothPacket.mockReturnValue({
      packet: new Uint8Array([1]),
      skippedRoleCount: 0,
      skippedPositionCount: 0,
      totalPlacements: 1,
      isClear: false,
    });
    const { result } = renderHook(() =>
      useBoardBluetooth({ boardName: 'moonboard', layoutId: 1, sizeId: 1, writeActivityStore }),
    );

    let connectPromise!: Promise<boolean>;
    act(() => {
      connectPromise = result.current.connect('p1r12');
    });
    await waitFor(() => expect(writeActivityStore.getSnapshot()).toBe(true));

    await act(async () => {
      resolveWrite();
      await connectPromise;
    });

    expect(result.current.isConnected).toBe(true);
    expect(writeActivityStore.getSnapshot()).toBe(false);
  });

  it('resets a dropped generation and ignores its late release after a new write begins', async () => {
    const writeActivityStore = createBleWriteActivityStore();
    let resolveOldWrite!: () => void;
    let resolveNewWrite!: () => void;
    const oldAdapter = makeFakeAdapter({
      write: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            resolveOldWrite = resolve;
          }),
      ),
    });
    const newAdapter = makeFakeAdapter({
      write: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            resolveNewWrite = resolve;
          }),
      ),
    });
    vi.mocked(createBluetoothAdapter)
      .mockReturnValueOnce(oldAdapter as unknown as ReturnType<typeof createBluetoothAdapter>)
      .mockReturnValueOnce(newAdapter as unknown as ReturnType<typeof createBluetoothAdapter>);
    mockGetMoonboardBluetoothPacket.mockReturnValue({
      packet: new Uint8Array([1]),
      skippedRoleCount: 0,
      skippedPositionCount: 0,
      totalPlacements: 1,
      isClear: false,
    });
    const { result } = renderHook(() =>
      useBoardBluetooth({ boardName: 'moonboard', layoutId: 1, sizeId: 1, writeActivityStore }),
    );

    await act(async () => {
      await result.current.connect();
    });
    let oldSend!: Promise<boolean | undefined>;
    act(() => {
      oldSend = result.current.sendFramesToBoard('p1r12');
    });
    await waitFor(() => expect(writeActivityStore.getSnapshot()).toBe(true));

    await act(async () => {
      await result.current.disconnect();
    });
    expect(writeActivityStore.getSnapshot()).toBe(false);

    await act(async () => {
      await result.current.connect();
    });
    let newSend!: Promise<boolean | undefined>;
    act(() => {
      newSend = result.current.sendFramesToBoard('p2r12');
    });
    await waitFor(() => expect(writeActivityStore.getSnapshot()).toBe(true));

    await act(async () => {
      resolveOldWrite();
      await oldSend;
    });
    expect(writeActivityStore.getSnapshot()).toBe(true);

    await act(async () => {
      resolveNewWrite();
      await newSend;
    });
    expect(writeActivityStore.getSnapshot()).toBe(false);
  });

  it('resets write activity on hook unmount even when an adapter ignores abort', async () => {
    const writeActivityStore = createBleWriteActivityStore();
    let resolveWrite!: () => void;
    const fakeAdapter = makeFakeAdapter({
      write: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            resolveWrite = resolve;
          }),
      ),
    });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockGetMoonboardBluetoothPacket.mockReturnValue({
      packet: new Uint8Array([1]),
      skippedRoleCount: 0,
      skippedPositionCount: 0,
      totalPlacements: 1,
      isClear: false,
    });
    const { result, unmount } = renderHook(() =>
      useBoardBluetooth({ boardName: 'moonboard', layoutId: 1, sizeId: 1, writeActivityStore }),
    );

    await act(async () => {
      await result.current.connect();
    });
    let send!: Promise<boolean | undefined>;
    act(() => {
      send = result.current.sendFramesToBoard('p1r12');
    });
    await waitFor(() => expect(writeActivityStore.getSnapshot()).toBe(true));

    unmount();
    expect(writeActivityStore.getSnapshot()).toBe(false);

    await act(async () => {
      resolveWrite();
      await send;
    });
    expect(writeActivityStore.getSnapshot()).toBe(false);
  });

  it('refuses a mirrored send on a mirroring board when holdsData is missing (never sends un-mirrored frames)', async () => {
    // Tension layout 1 supports mirroring. holdsData is intentionally omitted —
    // the provider must thread it in; without it we must NOT silently send the
    // un-mirrored frames (which would light the wrong holds on the wall).
    const fakeAdapter = makeFakeAdapter({
      requestAndConnect: vi.fn().mockResolvedValue({ deviceId: 'dev-1', deviceName: 'Tension A1#0042@3' }),
    });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockParseApiLevel.mockReturnValue(3);
    mockParseSerialNumber.mockReturnValue('0042');

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'tension', layoutId: 1, sizeId: 1 }));

    await act(async () => {
      await result.current.connect();
    });

    let sendResult: boolean | undefined;
    await act(async () => {
      sendResult = await result.current.sendFramesToBoard('p1r12', true);
    });

    expect(sendResult).toBe(false);
    expect(Alert.alert).toHaveBeenCalledWith('ble.sendFailedTitle', 'ble.errorIncompatible');
    // The board must never receive the original (un-mirrored) frames.
    expect(fakeAdapter.write).not.toHaveBeenCalled();
    const failureCall = mockTrack.mock.calls.find(([name]) => name === 'Climb Sent to Board Failure');
    expect(failureCall?.[1]).toMatchObject({ failureReason: 'missing_mirror_data', mirrored: true });
  });

  it('mirrors and sends when holdsData is present on a mirroring board', async () => {
    const fakeAdapter = makeFakeAdapter({
      requestAndConnect: vi.fn().mockResolvedValue({ deviceId: 'dev-1', deviceName: 'Tension A1#0042@3' }),
    });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockParseApiLevel.mockReturnValue(3);
    mockParseSerialNumber.mockReturnValue('0042');
    // A non-empty placement map lets the write proceed past the empty-placement guard.
    mockGetLedPlacements.mockReturnValue({ 1: 0, 99: 1 });
    mockGetAuroraBluetoothPacket.mockReturnValue({
      packet: new Uint8Array([0x01]),
      skippedPositionCount: 0,
      skippedRoleCount: 0,
      totalPlacements: 1,
    });

    const holdsData = [makePlacement(1, 99)];
    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'tension', layoutId: 1, sizeId: 1, holdsData }));

    await act(async () => {
      await result.current.connect();
    });

    let sendResult: boolean | undefined;
    await act(async () => {
      sendResult = await result.current.sendFramesToBoard('p1r12', true);
    });

    expect(sendResult).toBe(true);
    expect(fakeAdapter.write).toHaveBeenCalledTimes(1);
    // The mirrored frame (hold 1 -> 99) must have been fed to the packet builder.
    expect(mockGetAuroraBluetoothPacket).toHaveBeenCalledWith('p99r12', expect.anything(), 'tension', 3, undefined);
  });

  // ── Guards on the hoisted mirror block (#5217) ────────────────────────────
  // The mirror step moved above the per-board dispatch so Woods could reach it.
  // These two pin the boards it must NOT have captured on the way past.

  it('does not gate a MoonBoard send on holdsData when mirrored is true', async () => {
    // MoonBoard reports supportsMirroring: false, so a mirrored flag is inert
    // there and must not trip the hoisted holdsData guard.
    const fakeAdapter = makeFakeAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockGetMoonboardBluetoothPacket.mockReturnValue({
      packet: new Uint8Array([1]),
      skippedRoleCount: 0,
      skippedPositionCount: 0,
      totalPlacements: 1,
      isClear: false,
    });

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'moonboard', layoutId: 1, sizeId: 1 }));
    await act(async () => {
      await result.current.connect();
    });
    let sent: boolean | undefined;
    await act(async () => {
      sent = await result.current.sendFramesToBoard('p1r42', true);
    });

    expect(sent).toBe(true);
    // The un-mirrored frames reach the encoder: MoonBoard has no mirror map.
    expect(mockGetMoonboardBluetoothPacket).toHaveBeenCalledWith('p1r42', 18, expect.anything());
    const failureCall = mockTrack.mock.calls.find(([name]) => name === 'Climb Sent to Board Failure');
    expect(failureCall).toBeUndefined();
  });

  it('still clears an Aurora board when a mirrored clear-all arrives with no holdsData', async () => {
    // Empty frames mean "dark the wall", which needs no hold map. Without the
    // `frames !== ''` gate the hoisted guard would refuse this with
    // missing_mirror_data instead of clearing.
    const fakeAdapter = makeFakeAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockGetAuroraBluetoothPacket.mockReturnValue({
      packet: new Uint8Array([0x00]),
      skippedPositionCount: 0,
      skippedRoleCount: 0,
      totalPlacements: 0,
    });

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'tension', layoutId: 1, sizeId: 1 }));
    await act(async () => {
      await result.current.connect();
    });
    let sent: boolean | undefined;
    await act(async () => {
      sent = await result.current.sendFramesToBoard('', true);
    });

    expect(sent).toBe(true);
    expect(fakeAdapter.write).toHaveBeenCalledTimes(1);
    const failureCall = mockTrack.mock.calls.find(([name]) => name === 'Climb Sent to Board Failure');
    expect(failureCall).toBeUndefined();
  });

  it('passes configured Aurora role colours to the packet builder', async () => {
    const fakeAdapter = makeFakeAdapter({
      requestAndConnect: vi.fn().mockResolvedValue({ deviceId: 'dev-1', deviceName: 'Kilter A1#0042@3' }),
    });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockParseApiLevel.mockReturnValue(3);
    mockParseSerialNumber.mockReturnValue('0042');
    mockGetLedPlacements.mockReturnValue({ 100: 7 });
    mockGetAuroraBluetoothPacket.mockReturnValue({
      packet: new Uint8Array([0x01]),
      skippedPositionCount: 0,
      skippedRoleCount: 0,
      totalPlacements: 1,
    });
    const ledColorOverrides = { HAND: '#123456' };

    const { result } = renderHook(() =>
      useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1, ledColorOverrides }),
    );

    await act(async () => {
      await result.current.connect();
    });

    await act(async () => {
      await result.current.sendFramesToBoard('p100r13');
    });

    expect(mockGetAuroraBluetoothPacket).toHaveBeenCalledWith(
      'p100r13',
      expect.anything(),
      'kilter',
      3,
      ledColorOverrides,
    );
  });

  it('aborts queued and in-flight writes on disconnect', async () => {
    const write = vi.fn(
      (_packet: Uint8Array, signal?: AbortSignal) =>
        new Promise<void>((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(new DOMException('Write aborted', 'AbortError')));
        }),
    );
    const fakeAdapter = makeFakeAdapter({ write });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockGetMoonboardBluetoothPacket.mockReturnValue({ packet: new Uint8Array([1]) });

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'moonboard', layoutId: 1, sizeId: 1 }));

    await act(async () => {
      await result.current.connect();
    });

    let pendingSend!: Promise<boolean | undefined>;
    await act(async () => {
      pendingSend = result.current.sendFramesToBoard('p1r12');
      await Promise.resolve();
      await result.current.disconnect();
    });

    // The aborted write resolves as a cancellation (undefined), not a failure.
    await expect(pendingSend).resolves.toBeUndefined();
    expect(fakeAdapter.disconnect).toHaveBeenCalled();
  });

  it('disposes the adapter when a write fails on a dead link', async () => {
    // A write that rejects with a disconnection signature ("Not connected") is
    // often the only signal we get when another device grabs the board — the
    // adapter's disconnect event may never fire. The drop path must dispose the
    // leaked adapter (and its native link / subscriptions), not just flip state.
    const fakeAdapter = makeFakeAdapter({
      write: vi.fn().mockRejectedValue(new Error('Not connected')),
    });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockGetLedPlacements.mockReturnValue({ 100: 7 });
    mockGetAuroraBluetoothPacket.mockReturnValue({
      packet: new Uint8Array([9]),
      skippedPositionCount: 0,
      skippedRoleCount: 0,
      totalPlacements: 1,
    });

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    await act(async () => {
      await result.current.connect();
    });
    expect(result.current.isConnected).toBe(true);

    await act(async () => {
      await result.current.sendFramesToBoard('p100r12');
    });

    expect(fakeAdapter.disconnect).toHaveBeenCalled();
    expect(result.current.isConnected).toBe(false);
  });

  it('tracks incompatible_climb with skip counts and the provided send context', async () => {
    const fakeAdapter = makeFakeAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockGetLedPlacements.mockReturnValue({ 100: 7 });
    // Empty packet + skipped placements = every placement was dropped → incompatible.
    mockGetAuroraBluetoothPacket.mockReturnValue({
      packet: new Uint8Array([]),
      skippedPositionCount: 3,
      skippedRoleCount: 1,
      totalPlacements: 4,
    });

    const { result } = renderHook(() =>
      useBoardBluetooth({
        boardName: 'kilter',
        layoutId: 1,
        sizeId: 1,
        getConnectedViaMismatchOverride: () => true,
      }),
    );
    await act(async () => {
      await result.current.connect();
    });

    let sendResult: boolean | undefined;
    await act(async () => {
      sendResult = await result.current.sendFramesToBoard('p100r12', false, undefined, {
        sendSource: 'auto',
        targetQueueItemUuid: 'q-1',
        climbUuid: 'c-1',
        climbBoardType: 'tension',
        climbLayoutId: 1,
      });
    });

    expect(sendResult).toBe(false);
    expect(Alert.alert).toHaveBeenCalledWith('ble.sendFailedTitle', 'ble.errorIncompatible');
    const failure = mockTrack.mock.calls.find(([name]) => name === 'Climb Sent to Board Failure');
    expect(failure?.[1]).toMatchObject({
      failureReason: 'incompatible_climb',
      skippedPositionCount: 3,
      skippedRoleCount: 1,
      totalPlacements: 4,
      sendSource: 'auto',
      targetQueueItemUuid: 'q-1',
      climbUuid: 'c-1',
      climbBoardType: 'tension',
      climbLayoutId: 1,
      connectedViaMismatchOverride: true,
    });
  });

  it('keeps callbacks stable while using a board id resolved during connect', async () => {
    let resolveRequest: ((connection: { deviceId: string; deviceName: string }) => void) | undefined;
    const fakeAdapter = makeFakeAdapter({
      requestAndConnect: vi.fn(
        () =>
          new Promise<{ deviceId: string; deviceName: string }>((resolve) => {
            resolveRequest = resolve;
          }),
      ),
    });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockGetLedPlacements.mockReturnValue({ 100: 7 });
    mockGetAuroraBluetoothPacket.mockReturnValue({
      packet: new Uint8Array([0x01]),
      skippedPositionCount: 0,
      skippedRoleCount: 0,
      totalPlacements: 1,
    });
    const { result, rerender } = renderHook(
      ({ boardId }: { boardId: number | null }) =>
        useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1, analyticsBoardId: boardId }),
      { initialProps: { boardId: null as number | null } },
    );
    const initialConnect = result.current.connect;
    const initialSend = result.current.sendFramesToBoard;
    let pendingConnect: Promise<boolean> = Promise.resolve(false);
    await act(async () => {
      pendingConnect = initialConnect();
    });
    expect(resolveRequest).toBeDefined();
    rerender({ boardId: 99 });
    expect(result.current.connect).toBe(initialConnect);
    expect(result.current.sendFramesToBoard).toBe(initialSend);
    await act(async () => {
      resolveRequest?.({ deviceId: 'device-1', deviceName: 'Kilter Board#123@3' });
      expect(await pendingConnect).toBe(true);
    });
    expect(mockTrack).toHaveBeenCalledWith('Bluetooth Connection Success', expect.objectContaining({ boardId: 99 }));

    rerender({ boardId: 100 });
    expect(result.current.connect).toBe(initialConnect);
    expect(result.current.sendFramesToBoard).toBe(initialSend);
    await act(async () => {
      await initialSend('p100r12');
    });
    expect(mockTrack).toHaveBeenCalledWith('Climb Sent to Board Success', expect.objectContaining({ boardId: 100 }));
  });

  it('attaches connectedViaMismatchOverride to the connection-success event', async () => {
    const fakeAdapter = makeFakeAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );

    const { result } = renderHook(() =>
      useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1, getConnectedViaMismatchOverride: () => true }),
    );
    await act(async () => {
      await result.current.connect();
    });

    const successCall = mockTrack.mock.calls.find(([name]) => name === 'Bluetooth Connection Success');
    expect(successCall?.[1]).toMatchObject({ connectedViaMismatchOverride: true });
  });

  it('emits apiLevel and deviceNamePresent on the connection-success event', async () => {
    const fakeAdapter = makeFakeAdapter({
      requestAndConnect: vi.fn().mockResolvedValue({ deviceId: 'dev-1', deviceName: 'Kilter A1#0042@3' }),
    });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockParseApiLevel.mockReturnValue(3);
    mockParseSerialNumber.mockReturnValue('0042');

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    await act(async () => {
      await result.current.connect();
    });

    const successCall = mockTrack.mock.calls.find(([name]) => name === 'Bluetooth Connection Success');
    expect(successCall).toBeDefined();
    expect(successCall?.[1]).toMatchObject({ apiLevel: 3, deviceNamePresent: true });
  });

  it('reports deviceNamePresent=false and the v2 fallback level when no name is advertised', async () => {
    const fakeAdapter = makeFakeAdapter({
      requestAndConnect: vi.fn().mockResolvedValue({ deviceId: 'dev-2', deviceName: undefined }),
    });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    // Mirrors parseApiLevel's real default for a missing/unparseable name.
    mockParseApiLevel.mockReturnValue(2);
    mockParseSerialNumber.mockReturnValue(undefined);

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    await act(async () => {
      await result.current.connect();
    });

    const successCall = mockTrack.mock.calls.find(([name]) => name === 'Bluetooth Connection Success');
    expect(successCall).toBeDefined();
    expect(successCall?.[1]).toMatchObject({ apiLevel: 2, deviceNamePresent: false });
  });

  it('always emits a literal retrySucceeded boolean on connection success', async () => {
    const ordinaryAdapter = { ...makeFakeAdapter(), getLastConnectAttemptCount: vi.fn(() => 1) };
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      ordinaryAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    const ordinaryHook = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    await act(async () => {
      await ordinaryHook.result.current.connect();
    });
    expect(mockTrack.mock.calls.find(([name]) => name === 'Bluetooth Connection Success')?.[1]).toMatchObject({
      retrySucceeded: false,
      connectAttempts: 1,
    });

    ordinaryHook.unmount();
    vi.clearAllMocks();
    resetReactNativePermissionHarness();
    mockBleManager.state.mockResolvedValue('PoweredOn');

    const recoveredAdapter = {
      ...makeFakeAdapter({
        requestAndConnect: vi.fn().mockResolvedValue({
          deviceId: 'retry-device',
          deviceName: 'Kilter Board#RETRY@3',
          retrySucceeded: true,
        }),
      }),
      getLastConnectAttemptCount: vi.fn(() => 2),
    };
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      recoveredAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    const recoveredHook = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    await act(async () => {
      await recoveredHook.result.current.connect();
    });

    const recoveredSuccess = mockTrack.mock.calls.find(([name]) => name === 'Bluetooth Connection Success');
    expect(recoveredSuccess?.[1]).toMatchObject({ retrySucceeded: true, connectAttempts: 2 });
    expect(mockTrack.mock.calls.find(([name]) => name === 'Bluetooth Connection Failed')).toBeUndefined();
    expect(mockTrack.mock.calls.find(([name]) => name === 'Bluetooth Disconnected')).toBeUndefined();
    expect(mockTrack.mock.calls.find(([name]) => name === 'Bluetooth Connection Stolen')).toBeUndefined();
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(reportHandledError).not.toHaveBeenCalled();
    recoveredHook.unmount();
  });

  it('attaches per-write transport diagnostics to the send-success event (#3230)', async () => {
    const writeDiagnostics: BleWriteDiagnostics = {
      chunkSize: 244,
      chunkCount: 2,
      negotiatedMtu: 247,
      lastResumeSource: 'poll',
    };
    // The adapter reports getLastWriteDiagnostics — the iOS-native / ble-plx path.
    const fakeAdapter = {
      ...makeFakeAdapter(),
      getLastWriteDiagnostics: vi.fn().mockResolvedValue(writeDiagnostics),
    };
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockGetLedPlacements.mockReturnValue({ 100: 7 });
    mockGetAuroraBluetoothPacket.mockReturnValue({
      packet: new Uint8Array([0x01]),
      skippedPositionCount: 0,
      skippedRoleCount: 0,
      totalPlacements: 1,
    });

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));
    await act(async () => {
      await result.current.connect();
    });
    await act(async () => {
      await result.current.sendFramesToBoard('p100r13');
    });

    expect(fakeAdapter.getLastWriteDiagnostics).toHaveBeenCalled();
    const successCall = mockTrack.mock.calls.find(([name]) => name === 'Climb Sent to Board Success');
    expect(successCall?.[1]).toMatchObject({
      bleChunkSize: 244,
      bleChunkCount: 2,
      bleNegotiatedMtu: 247,
      bleLastResumeSource: 'poll',
    });
  });

  it('attaches write diagnostics to the MoonBoard send-success event too (#3230)', async () => {
    // MoonBoard sends route through dispatchMoonboardPacket rather than the
    // Aurora branch — the diagnostics wiring must reach this track call too.
    const fakeAdapter = {
      ...makeFakeAdapter(),
      getLastWriteDiagnostics: vi.fn().mockResolvedValue({ negotiatedMtu: 23, chunkSize: 20, chunkCount: 3 }),
    };
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockGetMoonboardBluetoothPacket.mockReturnValue({
      packet: new Uint8Array([0x01]),
      skippedRoleCount: 0,
      skippedPositionCount: 0,
      totalPlacements: 1,
    });

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'moonboard', layoutId: 1, sizeId: 1 }));
    await act(async () => {
      await result.current.connect();
    });
    await act(async () => {
      await result.current.sendFramesToBoard('p100r12');
    });

    const successCall = mockTrack.mock.calls.find(([name]) => name === 'Climb Sent to Board Success');
    expect(successCall?.[1]).toMatchObject({
      bleNegotiatedMtu: 23,
      bleChunkSize: 20,
      bleChunkCount: 3,
    });
  });

  it('fires Board Lights Cleared (not Climb Sent to Board Success) on a MoonBoard deliberate clear (#3420)', async () => {
    // Empty frames sends `l##` (isClear), and sendSource 'clear' marks it a
    // user-initiated clear — tracked as a clear, never as a climb send.
    const fakeAdapter = makeFakeAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockGetMoonboardBluetoothPacket.mockReturnValue({
      packet: new TextEncoder().encode('l##'),
      skippedRoleCount: 0,
      skippedPositionCount: 0,
      totalPlacements: 0,
      isClear: true,
    });

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'moonboard', layoutId: 1, sizeId: 1 }));
    await act(async () => {
      await result.current.connect();
    });
    let cleared: boolean | undefined;
    await act(async () => {
      cleared = await result.current.sendFramesToBoard('', false, undefined, { sendSource: 'clear' });
    });

    expect(cleared).toBe(true);
    expect(fakeAdapter.write).toHaveBeenCalled();
    const clearedCall = mockTrack.mock.calls.find(([name]) => name === 'Board Lights Cleared');
    expect(clearedCall?.[1]).toMatchObject({ boardName: 'moonboard', layoutId: 1, sizeId: 1, sendSource: 'clear' });
    expect(mockTrack.mock.calls.find(([name]) => name === 'Climb Sent to Board Success')).toBeUndefined();
  });

  it('fires Board Lights Cleared on an Aurora deliberate clear (#3420)', async () => {
    // The Aurora clear branch is separate from dispatchMoonboardPacket, so its
    // sendSource-gated tracking needs its own pin.
    const writeActivityStore = createBleWriteActivityStore();
    const activityListener = vi.fn();
    writeActivityStore.subscribe(activityListener);
    const fakeAdapter = makeFakeAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockGetAuroraBluetoothPacket.mockReturnValue({ packet: new Uint8Array([0x01, 0x02]) });

    const { result } = renderHook(() =>
      useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1, writeActivityStore }),
    );
    await act(async () => {
      await result.current.connect();
    });
    let cleared: boolean | undefined;
    await act(async () => {
      cleared = await result.current.sendFramesToBoard('', false, undefined, { sendSource: 'clear' });
    });

    expect(cleared).toBe(true);
    expect(fakeAdapter.write).toHaveBeenCalled();
    expect(writeActivityStore.getSnapshot()).toBe(false);
    expect(activityListener).toHaveBeenCalledTimes(2);
    const clearedCall = mockTrack.mock.calls.find(([name]) => name === 'Board Lights Cleared');
    expect(clearedCall?.[1]).toMatchObject({ boardName: 'kilter', sendSource: 'clear' });
    expect(mockTrack.mock.calls.find(([name]) => name === 'Climb Sent to Board Success')).toBeUndefined();
  });

  it('clears the wall silently for auto-sent empty frames — no clear or success event (#3420)', async () => {
    // A queue/presence climb whose frames are empty still overwrites the wall
    // (Aurora parity) but is not a user clear action: the write goes out and
    // neither Board Lights Cleared nor Climb Sent to Board Success fires.
    const fakeAdapter = makeFakeAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockGetMoonboardBluetoothPacket.mockReturnValue({
      packet: new TextEncoder().encode('l##'),
      skippedRoleCount: 0,
      skippedPositionCount: 0,
      totalPlacements: 0,
      isClear: true,
    });

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'moonboard', layoutId: 1, sizeId: 1 }));
    await act(async () => {
      await result.current.connect();
    });
    let sent: boolean | undefined;
    await act(async () => {
      sent = await result.current.sendFramesToBoard('');
    });

    expect(sent).toBe(true);
    expect(fakeAdapter.write).toHaveBeenCalled();
    expect(mockTrack.mock.calls.find(([name]) => name === 'Board Lights Cleared')).toBeUndefined();
    expect(mockTrack.mock.calls.find(([name]) => name === 'Climb Sent to Board Success')).toBeUndefined();
  });

  // ── Woods ─────────────────────────────────────────────────────────────────
  // Mobile is the only surface that drives a Woods board (the web Web-Bluetooth
  // path has no Woods encoder), so the branch is pinned here against the real
  // encoder and the real 8×10 LED map rather than a mocked packet builder.
  // 8×10 maps baseHoldLocation 0 → LED 24 and 1 → LED 25; 485+ has no LED.

  it('encodes a Woods climb as the ASCII led,role command and reports success', async () => {
    const woodsWrite = makeWriteSpy();
    const fakeAdapter = {
      ...makeFakeAdapter({ write: woodsWrite }),
      getLastWriteDiagnostics: vi.fn().mockResolvedValue({ negotiatedMtu: 23, chunkSize: 20, chunkCount: 1 }),
    };
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'woods', layoutId: 1, sizeId: 1 }));
    await act(async () => {
      await result.current.connect();
    });
    let sent: boolean | undefined;
    await act(async () => {
      // p0r4 = Start on LED 24, p1r2 = Hand on LED 25.
      sent = await result.current.sendFramesToBoard('p0r4p1r2');
    });

    expect(sent).toBe(true);
    expect(new TextDecoder().decode(woodsWrite.mock.calls[0]![0])).toBe('24,4,25,2,!');
    const successCall = mockTrack.mock.calls.find(([name]) => name === 'Climb Sent to Board Success');
    expect(successCall?.[1]).toMatchObject({
      boardName: 'woods',
      bleNegotiatedMtu: 23,
      bleChunkSize: 20,
      bleChunkCount: 1,
    });
  });

  it('fires Board Lights Cleared (not a climb send) on a Woods deliberate clear', async () => {
    // Woods encodes "clear" as the bare terminator, so the clear rides the same
    // branch as a climb — the sendSource gate is the only thing separating them.
    const woodsWrite = makeWriteSpy();
    const fakeAdapter = makeFakeAdapter({ write: woodsWrite });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'woods', layoutId: 1, sizeId: 1 }));
    await act(async () => {
      await result.current.connect();
    });
    let cleared: boolean | undefined;
    await act(async () => {
      cleared = await result.current.sendFramesToBoard('', false, undefined, { sendSource: 'clear' });
    });

    expect(cleared).toBe(true);
    expect(new TextDecoder().decode(woodsWrite.mock.calls[0]![0])).toBe(',!');
    const clearedCall = mockTrack.mock.calls.find(([name]) => name === 'Board Lights Cleared');
    expect(clearedCall?.[1]).toMatchObject({ boardName: 'woods', sendSource: 'clear' });
    expect(mockTrack.mock.calls.find(([name]) => name === 'Climb Sent to Board Success')).toBeUndefined();
  });

  it('still lights a partially unmapped Woods climb but records the skip', async () => {
    // Two holds land, one has no LED on the 8×10 board. The wall must still light
    // what it can; the encoder is silent by design, so the skip counts it returns
    // — reported here via reportHandledError — are the only trace of the miss.
    const woodsWrite = makeWriteSpy();
    const fakeAdapter = makeFakeAdapter({ write: woodsWrite });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'woods', layoutId: 1, sizeId: 1 }));
    await act(async () => {
      await result.current.connect();
    });
    let sent: boolean | undefined;
    await act(async () => {
      sent = await result.current.sendFramesToBoard('p0r4p485r2p1r2');
    });

    expect(sent).toBe(true);
    expect(new TextDecoder().decode(woodsWrite.mock.calls[0]![0])).toBe('24,4,25,2,!');
    const [reportedError, reportContext] = vi.mocked(reportHandledError).mock.calls[0] ?? [];
    expect((reportedError as Error).message).toContain('1 of 3 Woods placements skipped');
    expect(reportContext).toMatchObject({
      level: 'warning',
      tags: { board: 'woods' },
      extra: { skippedPositionCount: 1, skippedRoleCount: 0, totalPlacements: 3 },
    });
  });

  it('refuses a Woods climb whose every hold is unmapped instead of darking the wall', async () => {
    // An all-skipped climb would encode to the bare `,!` — the clear command —
    // so sending it would blank the board while reporting success.
    const fakeAdapter = makeFakeAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'woods', layoutId: 1, sizeId: 1 }));
    await act(async () => {
      await result.current.connect();
    });
    let sent: boolean | undefined;
    await act(async () => {
      sent = await result.current.sendFramesToBoard('p485r2p486r4');
    });

    expect(sent).toBe(false);
    expect(fakeAdapter.write).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledWith('ble.sendFailedTitle', 'ble.errorIncompatible');
    const failureCall = mockTrack.mock.calls.find(([name]) => name === 'Climb Sent to Board Failure');
    expect(failureCall?.[1]).toMatchObject({ boardName: 'woods', failureReason: 'incompatible_climb' });
  });

  it('refuses a Woods send when the size id maps to no LED table', async () => {
    const fakeAdapter = makeFakeAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'woods', layoutId: 1, sizeId: 99 }));
    await act(async () => {
      await result.current.connect();
    });
    let sent: boolean | undefined;
    await act(async () => {
      sent = await result.current.sendFramesToBoard('p0r4');
    });

    expect(sent).toBe(false);
    expect(fakeAdapter.write).not.toHaveBeenCalled();
    const failureCall = mockTrack.mock.calls.find(([name]) => name === 'Climb Sent to Board Failure');
    expect(failureCall?.[1]).toMatchObject({ boardName: 'woods', failureReason: 'missing_led_placements' });
  });

  it('asks the factory for acknowledged writes on Woods, naming the board for the binary probe', async () => {
    // Woods firmware takes write requests (protocol spec §8). The factory
    // decides native-vs-ble-plx from the #3314 binary probe (covered in
    // adapter-factory.test.ts); the hook's job is to hand it the preference
    // AND the board name. On a ble-plx adapter (isNativeIosBleAdapter false —
    // an old binary, or Android) there is no configureBoard handoff.
    const fakeAdapter = { ...makeFakeAdapter(), configureBoard: vi.fn().mockResolvedValue(undefined) };
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'woods', layoutId: 1, sizeId: 1 }));
    await act(async () => {
      await result.current.connect();
    });

    expect(createBluetoothAdapter).toHaveBeenCalledWith(expect.any(Function), 'moonboard', {
      onDiagnosticPhase: expect.any(Function),
      preferWriteWithResponse: true,
      boardName: 'woods',
    });
    expect(fakeAdapter.configureBoard).not.toHaveBeenCalled();
  });

  // ── Woods mirroring (#5217) ───────────────────────────────────────────────
  // Woods reports supportsMirroring, so a flip must reach the wall. 8×10 row 0
  // is 11 holds wide, so the mirror of column c is column 10 - c: 0↔10, 1↔9, and
  // 5 (the odd-width centre) maps to itself. `holdsData` is the real board
  // config, the same object the provider hands the hook in the app.
  const woods8x10Holds = getWoodsBoardDetails({ size_id: 1 }).holdsData;
  const woodsLed = (baseHoldLocation: number) => WOODS_LED_MAPS['8x10'][baseHoldLocation];

  it('sends the mirrored Woods packet when the mirror toggle is on', async () => {
    const woodsWrite = makeWriteSpy();
    const fakeAdapter = makeFakeAdapter({ write: woodsWrite });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );

    const { result } = renderHook(() =>
      useBoardBluetooth({ boardName: 'woods', layoutId: 1, sizeId: 1, holdsData: woods8x10Holds }),
    );
    await act(async () => {
      await result.current.connect();
    });
    let sent: boolean | undefined;
    await act(async () => {
      sent = await result.current.sendFramesToBoard('p0r4p1r2', true);
    });

    expect(sent).toBe(true);
    // Start moves 0 → 10, Hand moves 1 → 9.
    expect(new TextDecoder().decode(woodsWrite.mock.calls[0]![0])).toBe(`${woodsLed(10)},4,${woodsLed(9)},2,!`);
    // ...and is emphatically NOT the un-mirrored packet this used to send.
    expect(new TextDecoder().decode(woodsWrite.mock.calls[0]![0])).not.toBe(`${woodsLed(0)},4,${woodsLed(1)},2,!`);
  });

  it('mirrors a Woods hold whose mirror is location 0 (base hold locations are 0-indexed)', async () => {
    // The regression behind the falsy `if (hold.mirroredHoldId)` guard: hold 10
    // mirrors onto hold 0, which a truthy check dropped from the map, throwing
    // and failing the whole send for 8.3% of the 8×10 catalogue.
    const woodsWrite = makeWriteSpy();
    const fakeAdapter = makeFakeAdapter({ write: woodsWrite });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );

    const { result } = renderHook(() =>
      useBoardBluetooth({ boardName: 'woods', layoutId: 1, sizeId: 1, holdsData: woods8x10Holds }),
    );
    await act(async () => {
      await result.current.connect();
    });
    let sent: boolean | undefined;
    await act(async () => {
      sent = await result.current.sendFramesToBoard('p10r4', true);
    });

    expect(sent).toBe(true);
    expect(new TextDecoder().decode(woodsWrite.mock.calls[0]![0])).toBe(`${woodsLed(0)},4,!`);
  });

  it('leaves an odd-row centre Woods hold on itself when mirrored', async () => {
    const woodsWrite = makeWriteSpy();
    const fakeAdapter = makeFakeAdapter({ write: woodsWrite });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );

    const { result } = renderHook(() =>
      useBoardBluetooth({ boardName: 'woods', layoutId: 1, sizeId: 1, holdsData: woods8x10Holds }),
    );
    await act(async () => {
      await result.current.connect();
    });
    await act(async () => {
      await result.current.sendFramesToBoard('p5r2', true);
    });

    // Centre of an 11-wide row: neither dropped nor moved.
    expect(new TextDecoder().decode(woodsWrite.mock.calls[0]![0])).toBe(`${woodsLed(5)},2,!`);
  });

  it('refuses a mirrored Woods send when holdsData is missing (never sends un-mirrored frames)', async () => {
    // Proves the mirror guard now sits ABOVE the Woods dispatch: before #5217
    // the Woods branch returned first and wrote the un-mirrored packet.
    const woodsWrite = makeWriteSpy();
    const fakeAdapter = makeFakeAdapter({ write: woodsWrite });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'woods', layoutId: 1, sizeId: 1 }));
    await act(async () => {
      await result.current.connect();
    });
    let sent: boolean | undefined;
    await act(async () => {
      sent = await result.current.sendFramesToBoard('p0r4p1r2', true);
    });

    expect(sent).toBe(false);
    expect(woodsWrite).not.toHaveBeenCalled();
    const failureCall = mockTrack.mock.calls.find(([name]) => name === 'Climb Sent to Board Failure');
    expect(failureCall?.[1]).toMatchObject({
      boardName: 'woods',
      failureReason: 'missing_mirror_data',
      mirrored: true,
    });
  });

  it('flattens a multi-frame Woods route instead of refusing it', async () => {
    // Woods now takes the collapsed string like every other board. The encoder
    // still throws on a comma, but nothing upstream hands it one any more.
    const woodsWrite = makeWriteSpy();
    const fakeAdapter = makeFakeAdapter({ write: woodsWrite });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );

    const route = 'p0r4,p1r2';
    expect(toFlatFrames(route, 'woods')).toBe('p0r4p1r2');

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'woods', layoutId: 1, sizeId: 1 }));
    await act(async () => {
      await result.current.connect();
    });
    let sent: boolean | undefined;
    await act(async () => {
      sent = await result.current.sendFramesToBoard(route);
    });

    expect(sent).toBe(true);
    expect(new TextDecoder().decode(woodsWrite.mock.calls[0]![0])).toBe(`${woodsLed(0)},4,${woodsLed(1)},2,!`);
  });

  it('asks the factory for acknowledged writes on Woods and never configures the native board', async () => {
    // Woods firmware takes write requests (protocol spec §8); the preference
    // also keeps the board off the native iOS adapter, whose Swift encoder has
    // no Woods support (#3314) — hence no configureBoard handoff.
    const fakeAdapter = { ...makeFakeAdapter(), configureBoard: vi.fn().mockResolvedValue(undefined) };
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'woods', layoutId: 1, sizeId: 1 }));
    await act(async () => {
      await result.current.connect();
    });

    expect(createBluetoothAdapter).toHaveBeenCalledWith(expect.any(Function), 'moonboard', {
      onDiagnosticPhase: expect.any(Function),
      preferWriteWithResponse: true,
      boardName: 'woods',
    });
    expect(fakeAdapter.configureBoard).not.toHaveBeenCalled();
  });

  it('hands the native adapter the Woods config on a binary that drives it (#3314)', async () => {
    // New binary + native routing: the connect flow pushes configureBoard so
    // the widget intent path can encode Woods packets without JS.
    const fakeAdapter = { ...makeFakeAdapter(), configureBoard: vi.fn().mockResolvedValue(undefined) };
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    vi.mocked(isNativeIosBleAdapter).mockReturnValue(true);
    try {
      const { result } = renderHook(() => useBoardBluetooth({ boardName: 'woods', layoutId: 1, sizeId: 1 }));
      await act(async () => {
        await result.current.connect();
      });

      // Preparation invalidates the old pairing before connecting, and only
      // the successful link receives the device-specific configuration.
      const requestAndConnectMock = fakeAdapter.requestAndConnect as ReturnType<typeof vi.fn>;
      expect(fakeAdapter.prepareBoardConnection.mock.invocationCallOrder[0]).toBeLessThan(
        requestAndConnectMock.mock.invocationCallOrder[0],
      );
      expect(fakeAdapter.prepareBoardConnection).toHaveBeenCalledWith(
        expect.objectContaining({ boardName: 'woods', layoutId: 1, sizeId: 1, configKey: 'woods::1::1::' }),
      );
      expect(fakeAdapter.prepareBoardConnection.mock.calls[0][0].deviceName).toBeUndefined();
      expect(fakeAdapter.configureBoard).toHaveBeenLastCalledWith(
        expect.objectContaining({ boardName: 'woods', layoutId: 1, sizeId: 1, deviceName: 'Kilter Board#123@3' }),
      );
    } finally {
      vi.mocked(isNativeIosBleAdapter).mockReturnValue(false);
    }
  });

  it('attaches write diagnostics alongside failureReason on a failed send (#3230)', async () => {
    const writeDiagnostics: BleWriteDiagnostics = {
      chunkSize: 244,
      chunkCount: 2,
      watchdogTripped: true,
      parkCount: 5,
    };
    const fakeAdapter = {
      // A write-resume stall on a still-live link (classifies as write_timeout).
      ...makeFakeAdapter({
        write: vi.fn().mockRejectedValue(new Error('BLE write timed out waiting for the board to accept data')),
      }),
      getLastWriteDiagnostics: vi.fn().mockResolvedValue(writeDiagnostics),
    };
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockGetLedPlacements.mockReturnValue({ 100: 7 });
    mockGetAuroraBluetoothPacket.mockReturnValue({
      packet: new Uint8Array([0x09]),
      skippedPositionCount: 0,
      skippedRoleCount: 0,
      totalPlacements: 1,
    });

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));
    await act(async () => {
      await result.current.connect();
    });
    await act(async () => {
      await result.current.sendFramesToBoard('p100r12');
    });

    const failureCall = mockTrack.mock.calls.find(([name]) => name === 'Climb Sent to Board Failure');
    expect(failureCall?.[1]).toMatchObject({
      failureReason: 'write_timeout',
      bleChunkSize: 244,
      bleChunkCount: 2,
      bleWatchdogTripped: true,
      bleParkCount: 5,
    });
  });

  it('suppresses the failure event when the drop event lands before the write rejection (#3365)', async () => {
    let hookDisconnectCallback: ((info?: unknown) => void) | null = null;
    const fakeAdapter = {
      ...makeFakeAdapter(),
      onDisconnect: vi.fn((callback: (info?: unknown) => void) => {
        hookDisconnectCallback = callback;
        return () => {};
      }),
      getLastWriteDiagnostics: vi.fn().mockResolvedValue({ chunkSize: 20 }),
    };
    // A mid-write link drop where the adapter delivers the disconnect event
    // BEFORE the write rejection reaches performSend's catch. The disconnect
    // handler runs clearConnectionAfterDrop, which aborts the write generation
    // — so the catch classifies this send as aborted and must NOT emit a
    // ClimbSentToBoardFailure event: the drop is reported once, via the
    // Bluetooth Disconnected transition, not double-counted as a send failure.
    // (This is also why the diagnostics fetch reads the captured send adapter,
    // not adapterRef — the ref is already null in this ordering.)
    fakeAdapter.write = vi.fn().mockImplementation(() => {
      hookDisconnectCallback?.({ source: 'ble-plx' });
      return Promise.reject(new Error('Device disconnected during write'));
    });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockGetLedPlacements.mockReturnValue({ 100: 7 });
    mockGetAuroraBluetoothPacket.mockReturnValue({
      packet: new Uint8Array([0x09]),
      skippedPositionCount: 0,
      skippedRoleCount: 0,
      totalPlacements: 1,
    });

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));
    await act(async () => {
      await result.current.connect();
    });
    await act(async () => {
      await result.current.sendFramesToBoard('p100r12');
    });

    const failureCall = mockTrack.mock.calls.find(([name]) => name === 'Climb Sent to Board Failure');
    expect(failureCall).toBeUndefined();
    expect(result.current.isConnected).toBe(false);
  });

  it('drops a MoonBoard only after consecutive dead-link writes so the lightbulb goes out', async () => {
    // A 2016 MoonBoard supervision-timeout drop surfaces as a generic
    // `write_failed` (the native "No board is connected" slips past
    // isDisconnectionError). But a one-off transient write error looks identical,
    // and force-dropping a live MoonBoard is costly — some controllers need a
    // power cycle before a new connection — so a single failure must NOT drop the
    // link; only a genuine drop, which fails every subsequent send, does.
    const fakeAdapter = makeFakeAdapter({
      requestAndConnect: vi.fn().mockResolvedValue({ deviceId: 'moon-1', deviceName: 'MoonBoard' }),
      write: vi.fn().mockRejectedValue(new Error('Write failed')),
    });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockGetMoonboardBluetoothPacket.mockReturnValue({
      packet: new Uint8Array([0x09]),
      skippedRoleCount: 0,
      skippedPositionCount: 0,
      totalPlacements: 1,
      isClear: false,
    });

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'moonboard', layoutId: 1, sizeId: 1 }));
    await act(async () => {
      await result.current.connect();
    });
    expect(result.current.isConnected).toBe(true);

    // First dead-link write: reported, but the link is kept (could be transient).
    await act(async () => {
      await result.current.sendFramesToBoard('p100r12');
    });
    expect(result.current.isConnected).toBe(true);
    expect(fakeAdapter.disconnect).not.toHaveBeenCalled();

    // Second consecutive failure: now treat it as dead and drop so the bulb goes out.
    await act(async () => {
      await result.current.sendFramesToBoard('p101r12');
    });
    expect(result.current.isConnected).toBe(false);
    expect(fakeAdapter.disconnect).toHaveBeenCalled();

    const failures = mockTrack.mock.calls.filter(([name]) => name === 'Climb Sent to Board Failure');
    expect(failures).toHaveLength(2);
    expect(failures[0][1]).toMatchObject({ failureReason: 'write_failed' });
    // A link timeout isn't a steal — don't fire the tug-of-war event.
    expect(mockTrack.mock.calls.find(([name]) => name === 'Bluetooth Connection Stolen')).toBeUndefined();
  });

  it('reports the first ambiguous MoonBoard write_failed as an error, only downgrading once the streak confirms a dead link', async () => {
    // The first `write_failed` could be a genuine write bug unrelated to a dead
    // link — it must still surface at 'error' level so it isn't drowned out.
    // Only the second (streak-confirmed) failure, which drops the connection,
    // downgrades to 'warning' — mirroring the routine-disconnect treatment.
    const fakeAdapter = makeFakeAdapter({
      requestAndConnect: vi.fn().mockResolvedValue({ deviceId: 'moon-1', deviceName: 'MoonBoard' }),
      write: vi.fn().mockRejectedValue(new Error('Write failed')),
    });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockGetMoonboardBluetoothPacket.mockReturnValue({
      packet: new Uint8Array([0x09]),
      skippedRoleCount: 0,
      skippedPositionCount: 0,
      totalPlacements: 1,
      isClear: false,
    });

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'moonboard', layoutId: 1, sizeId: 1 }));
    await act(async () => {
      await result.current.connect();
    });

    await act(async () => {
      await result.current.sendFramesToBoard('p100r12');
    });
    const sendFailureCalls = vi
      .mocked(reportHandledError)
      .mock.calls.filter(([, options]) => options?.tags?.source === 'ble-send');
    expect(sendFailureCalls).toHaveLength(1);
    expect(sendFailureCalls[0][1]).toMatchObject({ level: 'error' });

    await act(async () => {
      await result.current.sendFramesToBoard('p101r12');
    });
    const sendFailureCallsAfterDrop = vi
      .mocked(reportHandledError)
      .mock.calls.filter(([, options]) => options?.tags?.source === 'ble-send');
    expect(sendFailureCallsAfterDrop).toHaveLength(2);
    expect(sendFailureCallsAfterDrop[1][1]).toMatchObject({ level: 'warning' });
  });

  it('resets the MoonBoard dead-link streak after a successful write (no drop on isolated glitches)', async () => {
    // Two write failures with a success between them must not drop the link: the
    // success proves the board is alive, so the streak resets and the second
    // failure is treated as a fresh glitch, not a dead link.
    const write = vi
      .fn()
      .mockRejectedValueOnce(new Error('Write failed'))
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('Write failed'));
    const fakeAdapter = makeFakeAdapter({
      requestAndConnect: vi.fn().mockResolvedValue({ deviceId: 'moon-1', deviceName: 'MoonBoard' }),
      write,
    });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockGetMoonboardBluetoothPacket.mockReturnValue({
      packet: new Uint8Array([0x09]),
      skippedRoleCount: 0,
      skippedPositionCount: 0,
      totalPlacements: 1,
      isClear: false,
    });

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'moonboard', layoutId: 1, sizeId: 1 }));
    await act(async () => {
      await result.current.connect();
    });

    await act(async () => {
      await result.current.sendFramesToBoard('a'); // fail → streak 1
    });
    await act(async () => {
      await result.current.sendFramesToBoard('b'); // success → streak reset to 0
    });
    await act(async () => {
      await result.current.sendFramesToBoard('c'); // fail → streak 1 (not 2)
    });

    expect(result.current.isConnected).toBe(true);
    expect(fakeAdapter.disconnect).not.toHaveBeenCalled();
  });

  it('keeps a MoonBoard connected when a write stalls (write_timeout self-recovers)', async () => {
    // write_timeout is the native layer's own self-recovery path (#3181); it must
    // NOT be torn down here even on a MoonBoard.
    const fakeAdapter = makeFakeAdapter({
      requestAndConnect: vi.fn().mockResolvedValue({ deviceId: 'moon-1', deviceName: 'MoonBoard' }),
      write: vi.fn().mockRejectedValue(new Error('BLE write timed out waiting for the board to accept data')),
    });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockGetMoonboardBluetoothPacket.mockReturnValue({
      packet: new Uint8Array([0x09]),
      skippedRoleCount: 0,
      skippedPositionCount: 0,
      totalPlacements: 1,
      isClear: false,
    });

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'moonboard', layoutId: 1, sizeId: 1 }));
    await act(async () => {
      await result.current.connect();
    });
    await act(async () => {
      await result.current.sendFramesToBoard('p100r12');
    });

    const failureCall = mockTrack.mock.calls.find(([name]) => name === 'Climb Sent to Board Failure');
    expect(failureCall?.[1]).toMatchObject({ failureReason: 'write_timeout' });
    expect(result.current.isConnected).toBe(true);
  });

  it('does not drop a Kilter connection on a generic write_failed (MoonBoard-scoped)', async () => {
    // The dead-link-on-write_failed teardown is scoped to MoonBoard; an Aurora
    // board keeps the existing behaviour (only explicit disconnect signatures
    // tear it down), so a one-off Kilter write hiccup doesn't drop the link.
    const fakeAdapter = makeFakeAdapter({
      write: vi.fn().mockRejectedValue(new Error('Write failed')),
    });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockGetLedPlacements.mockReturnValue({ 100: 7 });
    mockGetAuroraBluetoothPacket.mockReturnValue({
      packet: new Uint8Array([0x09]),
      skippedPositionCount: 0,
      skippedRoleCount: 0,
      totalPlacements: 1,
    });

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));
    await act(async () => {
      await result.current.connect();
    });
    await act(async () => {
      await result.current.sendFramesToBoard('p100r12');
    });

    const failureCall = mockTrack.mock.calls.find(([name]) => name === 'Climb Sent to Board Failure');
    expect(failureCall?.[1]).toMatchObject({ failureReason: 'write_failed' });
    expect(result.current.isConnected).toBe(true);
  });

  it('remembers a MoonBoard by device id and reconnects to it without the picker', async () => {
    // MoonBoards carry no parseable serial, so we remember the BLE peripheral id
    // and pass it back as the reconnect target; the adapter then silently
    // auto-selects that device instead of opening the picker.
    const requestAndConnect = vi.fn().mockResolvedValue({ deviceId: 'moon-abc', deviceName: 'MoonBoard' });
    const fakeAdapter = makeFakeAdapter({ requestAndConnect });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'moonboard', layoutId: 1, sizeId: 1 }));
    await act(async () => {
      await result.current.connect();
    });

    expect(mockLastConnectedBoardStore.setStoredLastConnectedBoard).toHaveBeenCalledWith(
      expect.objectContaining({ deviceId: 'moon-abc' }),
    );
    expect(result.current.reconnectDeviceIdForCurrentBoard).toBe('moon-abc');
    expect(result.current.reconnectSerialForCurrentBoard).toBeNull();

    await act(async () => {
      await result.current.connect(undefined, undefined, undefined, 'moon-abc');
    });
    // The reconnect forwards the device id as the second requestAndConnect arg.
    expect(requestAndConnect.mock.calls.at(-1)).toEqual([undefined, 'moon-abc']);
  });

  it('records a MoonBoard fixture serial without an Aurora API level and reconnects by serial', async () => {
    mockParseSerialNumber.mockReturnValue('99000003');
    const request = vi.fn().mockResolvedValue({ recordBoardSerial: null });
    vi.mocked(getHttpClient).mockReturnValue({ request } as unknown as ReturnType<typeof getHttpClient>);
    const requestAndConnect = vi.fn().mockResolvedValue({
      deviceId: 'moon-fixture',
      deviceName: 'MoonBoard A#99000003',
    });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      makeFakeAdapter({ requestAndConnect }) as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    const { result } = renderHook(() =>
      useBoardBluetooth({ boardName: 'moonboard', layoutId: 3, sizeId: 1, setIds: '5,6,7,8,9,10' }),
    );
    await act(async () => {
      await result.current.connect();
    });
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(RECORD_BOARD_SERIAL, {
        input: {
          serialNumber: '99000003',
          boardName: 'moonboard',
          layoutId: 3,
          sizeId: 1,
          setIds: '5,6,7,8,9,10',
          boardUuid: undefined,
        },
      }),
    );
    expect(result.current.reconnectSerialForCurrentBoard).toBe('99000003');
    expect(result.current.reconnectDeviceIdForCurrentBoard).toBeNull();
    await act(async () => {
      await result.current.connect(undefined, undefined, '99000003');
    });
    expect(requestAndConnect.mock.calls.at(-1)).toEqual(['99000003', undefined]);
    mockParseSerialNumber.mockReturnValue(undefined);
  });

  it('ends an explicitly disconnected generation exactly once', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-01T00:00:00.000Z'));
    const fakeAdapter = makeFakeAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    const onConnectionEnded = vi.fn();
    const { result } = renderHook(() =>
      useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1, onConnectionEnded }),
    );

    await act(async () => {
      await result.current.connect();
    });
    vi.setSystemTime(new Date('2026-08-01T00:00:06.600Z'));
    await act(async () => {
      await Promise.all([result.current.disconnect(), result.current.disconnect()]);
    });

    expect(onConnectionEnded).toHaveBeenCalledOnce();
    expect(onConnectionEnded).toHaveBeenCalledWith(
      expect.objectContaining({
        reason: 'user',
        disconnectTrigger: 'explicit_user',
        connectionDurationSec: 7,
        boardName: 'kilter',
      }),
    );
    expect(fakeAdapter.disconnect).toHaveBeenCalledOnce();
  });

  it('uses the session state current when a pending connect opens its lifetime', async () => {
    let resolveConnect!: (connection: { deviceId: string; deviceName?: string }) => void;
    const fakeAdapter = makeFakeAdapter({
      requestAndConnect: vi.fn(
        () =>
          new Promise<{ deviceId: string; deviceName?: string }>((resolve) => {
            resolveConnect = resolve;
          }),
      ),
    });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    const onConnectionEnded = vi.fn();
    const { result, rerender } = renderHook((props) => useBoardBluetooth(props), {
      initialProps: {
        boardName: 'kilter',
        layoutId: 1,
        sizeId: 1,
        analyticsInSession: false,
        onConnectionEnded,
      },
    });

    let connectPromise!: Promise<boolean>;
    await act(async () => {
      connectPromise = result.current.connect();
      await Promise.resolve();
      await Promise.resolve();
    });

    await act(async () => {
      rerender({
        boardName: 'kilter',
        layoutId: 1,
        sizeId: 1,
        analyticsInSession: true,
        onConnectionEnded,
      });
    });

    await act(async () => {
      resolveConnect({ deviceId: 'device-1', deviceName: 'Kilter Board#123@3' });
      await connectPromise;
      await result.current.disconnect();
    });

    expect(onConnectionEnded).toHaveBeenCalledWith(
      expect.objectContaining({
        reason: 'user',
        disconnectTrigger: 'explicit_user',
        inSession: true,
      }),
    );
  });

  it('numbers connection generations from 1 so 0 stays the "no link yet" sentinel', async () => {
    // BluetoothProvider seeds its connectionGeneration state at 0 and feeds it
    // from this handle. A first connect reported as 0 would set the same value
    // back, the auto-sender's drain effect would not re-fire, and a link change
    // could no longer retire its "already on the wall" caches (#4413).
    const firstAdapter = makeFakeAdapter();
    const secondAdapter = makeFakeAdapter({
      requestAndConnect: vi.fn().mockResolvedValue({ deviceId: 'device-2', deviceName: 'Kilter Board#456@3' }),
    });
    vi.mocked(createBluetoothAdapter)
      .mockReturnValueOnce(firstAdapter as unknown as ReturnType<typeof createBluetoothAdapter>)
      .mockReturnValueOnce(secondAdapter as unknown as ReturnType<typeof createBluetoothAdapter>);
    const generations: number[] = [];
    const onConnectSuccess = vi.fn((_serial: string | null, connection: BleConnectionHandle) => {
      generations.push(connection.generation);
    });

    const { result } = renderHook(() =>
      useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1, onConnectSuccess }),
    );

    await act(async () => {
      await result.current.connect();
      await result.current.connect();
    });

    expect(generations).toEqual([1, 2]);
  });

  it('attributes adapter replacement to the old generation', async () => {
    const firstAdapter = makeFakeAdapter();
    const secondAdapter = makeFakeAdapter({
      requestAndConnect: vi.fn().mockResolvedValue({ deviceId: 'device-2', deviceName: 'Kilter Board#456@3' }),
    });
    vi.mocked(createBluetoothAdapter)
      .mockReturnValueOnce(firstAdapter as unknown as ReturnType<typeof createBluetoothAdapter>)
      .mockReturnValueOnce(secondAdapter as unknown as ReturnType<typeof createBluetoothAdapter>);
    const onConnectionEnded = vi.fn();
    const onConnectSuccess = vi.fn((_serial: string | null, connection: BleConnectionHandle) => {
      connection.setAnalyticsBoardId(41);
    });
    const { result } = renderHook(() =>
      useBoardBluetooth({
        boardName: 'kilter',
        layoutId: 1,
        sizeId: 1,
        onConnectSuccess,
        onConnectionEnded,
      }),
    );

    await act(async () => {
      await result.current.connect();
      await result.current.connect();
    });

    expect(onConnectionEnded).toHaveBeenCalledOnce();
    expect(onConnectionEnded).toHaveBeenCalledWith(
      expect.objectContaining({
        reason: 'user',
        disconnectTrigger: 'connection_replacement',
        boardId: 41,
      }),
    );
    expect(firstAdapter.disconnect).toHaveBeenCalledOnce();
    expect(result.current.isConnected).toBe(true);
  });

  it('captures the saved board UUID for the direct connection and keeps it after a same-layout switch', async () => {
    const adapter = makeFakeAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(adapter as unknown as ReturnType<typeof createBluetoothAdapter>);
    const onConnectSuccess = vi.fn();
    const oldUuid = '33333333-3333-4333-8333-333333333333';
    const newUuid = '44444444-4444-4444-8444-444444444444';
    const { result, rerender } = renderHook((props) => useBoardBluetooth(props), {
      initialProps: {
        boardName: 'kilter',
        layoutId: 1,
        sizeId: 1,
        setIds: '1,20',
        boardUuid: oldUuid,
        onConnectSuccess,
      },
    });

    await act(async () => {
      await result.current.connect();
    });
    const connection = onConnectSuccess.mock.calls[0]?.[1] as BleConnectionHandle;
    expect(connection.config.boardUuid).toBe(oldUuid);

    await act(async () => {
      rerender({ boardName: 'kilter', layoutId: 1, sizeId: 1, setIds: '1,20', boardUuid: newUuid, onConnectSuccess });
    });
    expect(connection.config.boardUuid).toBe(oldUuid);
    expect(connection.setAnalyticsBoardId(41)).toBe(false);
  });

  it('rejects a generation-one board id that resolves during generation two, then accepts generation two', async () => {
    const firstAdapter = makeFakeAdapter();
    const secondAdapter = makeFakeAdapter({
      requestAndConnect: vi.fn().mockResolvedValue({ deviceId: 'device-2', deviceName: 'Kilter Board#456@3' }),
    });
    vi.mocked(createBluetoothAdapter)
      .mockReturnValueOnce(firstAdapter as unknown as ReturnType<typeof createBluetoothAdapter>)
      .mockReturnValueOnce(secondAdapter as unknown as ReturnType<typeof createBluetoothAdapter>);
    const onConnectionEnded = vi.fn();
    const connectionHandles: BleConnectionHandle[] = [];
    const onConnectSuccess = vi.fn((_serial: string | null, connection: BleConnectionHandle) => {
      connectionHandles.push(connection);
    });
    const { result } = renderHook(() =>
      useBoardBluetooth({
        boardName: 'kilter',
        layoutId: 1,
        sizeId: 1,
        setIds: '1,20',
        onConnectSuccess,
        onConnectionEnded,
      }),
    );

    await act(async () => {
      await result.current.connect();
      await result.current.connect();
    });
    expect(connectionHandles).toHaveLength(2);
    expect(connectionHandles[0]?.generation).not.toBe(connectionHandles[1]?.generation);
    expect(connectionHandles[0]?.configIdentity).toBe(connectionHandles[1]?.configIdentity);
    expect(connectionHandles[1]?.config).toEqual({
      boardName: 'kilter',
      layoutId: 1,
      sizeId: 1,
      setIds: '1,20',
    });
    expect(connectionHandles[0]?.setAnalyticsBoardId(41)).toBe(false);
    expect(connectionHandles[1]?.setAnalyticsBoardId(55)).toBe(true);
    await act(async () => {
      await result.current.disconnect();
    });

    expect(onConnectionEnded).toHaveBeenCalledWith(expect.objectContaining({ boardId: 55 }));
  });

  it('consumes a live generation silently on unmount', async () => {
    const fakeAdapter = makeFakeAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    const onConnectionEnded = vi.fn();
    const { result, unmount } = renderHook(() =>
      useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1, onConnectionEnded }),
    );

    await act(async () => {
      await result.current.connect();
    });
    unmount();

    expect(fakeAdapter.disconnect).toHaveBeenCalledOnce();
    expect(onConnectionEnded).not.toHaveBeenCalled();
  });
});

// ── Native connection adoption (iOS) ───────────────────────────────────────

describe('useBoardBluetooth native connection adoption', () => {
  type ConnectedListener = (payload: { deviceId: string; deviceName?: string }) => void;
  let connectedListener: ConnectedListener | null = null;

  function makeAdoptableAdapter() {
    return {
      ...makeFakeAdapter(),
      adoptConnection: vi.fn(),
      configureBoard: vi.fn().mockResolvedValue(undefined),
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    resetReactNativePermissionHarness();
    connectedListener = null;
    mockLastConnectedBoardStore.getStoredLastConnectedBoard.mockReset();
    mockLastConnectedBoardStore.getStoredLastConnectedBoard.mockResolvedValue(null);
    vi.mocked(subscribeNativeBleConnected).mockImplementation((listener) => {
      connectedListener = listener;
      return { remove: vi.fn() };
    });
    vi.mocked(isNativeIosBleAdapter).mockReturnValue(true);
    vi.mocked(parseBoardTypeFromDeviceName).mockImplementation((name?: string) =>
      name?.toLowerCase().startsWith('kilter') ? 'kilter' : undefined,
    );
    vi.mocked(parseSerialNumber).mockImplementation((name?: string) => name?.match(/#([^@]+)/)?.[1]);
  });

  afterEach(() => {
    vi.useRealTimers();
    mockAppState.currentState = 'active';
    vi.mocked(subscribeNativeBleConnected).mockImplementation(() => null);
    vi.mocked(getNativeBleConnectedDevice).mockImplementation(async () => null);
    vi.mocked(isNativeIosBleAdapter).mockReturnValue(false);
    vi.mocked(parseBoardTypeFromDeviceName).mockReset();
    vi.mocked(parseSerialNumber).mockReset();
  });

  // #4499: native re-lights the wall on every configureBoard, and a background
  // BLE wake boots React Native — which adopts and immediately pushes a config.
  // Telling native whether we were actually on screen is what stops that
  // repainting a wall the native connect gate deliberately left dark.
  it('tells native the app was backgrounded when it adopts from a background wake', async () => {
    const adapter = makeAdoptableAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(adapter as unknown as ReturnType<typeof createBluetoothAdapter>);
    mockAppState.currentState = 'background';

    renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    // Finish reconnect-memory hydration before emitting a native connection.
    await act(async () => {});
    await act(async () => {
      connectedListener?.({ deviceId: 'native-dev', deviceName: 'Kilter Board#9@3' });
    });

    await waitFor(() => {
      expect(adapter.configureBoard).toHaveBeenCalledWith(expect.objectContaining({ appActive: false }));
    });
    for (const call of adapter.configureBoard.mock.calls) {
      expect(call[0]).toMatchObject({ appActive: false });
    }
  });

  it('tells native the app was on screen for a deliberate connect, including during a call overlay', async () => {
    const adapter = makeAdoptableAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(adapter as unknown as ReturnType<typeof createBluetoothAdapter>);
    // `inactive` is iOS's "on screen but not receiving events" — a call banner
    // or the app switcher. The user is still looking at the app.
    mockAppState.currentState = 'inactive';

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    // Finish reconnect-memory hydration before emitting a native connection.
    await act(async () => {});
    await act(async () => {
      await result.current.connect();
    });

    expect(adapter.configureBoard).toHaveBeenCalledWith(expect.objectContaining({ appActive: true }));
  });

  it('tells native the app was in the foreground when the user changes colours on screen', async () => {
    const adapter = makeAdoptableAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(adapter as unknown as ReturnType<typeof createBluetoothAdapter>);
    mockAppState.currentState = 'active';

    const { rerender } = renderHook((props) => useBoardBluetooth(props), {
      initialProps: {
        boardName: 'kilter' as const,
        layoutId: 1,
        sizeId: 1,
        ledColorOverrides: { HAND: '#111111' },
      },
    });

    // Finish reconnect-memory hydration before emitting a native connection.
    await act(async () => {});
    await act(async () => {
      connectedListener?.({ deviceId: 'native-dev', deviceName: 'Kilter Board#9@3' });
    });

    rerender({ boardName: 'kilter', layoutId: 1, sizeId: 1, ledColorOverrides: { HAND: '#222222' } });

    await waitFor(() => {
      expect(adapter.configureBoard).toHaveBeenCalledWith(
        expect.objectContaining({ colorOverrides: { HAND: '#222222' }, appActive: true }),
      );
    });
  });

  // #4499, JS half. Native keeps the wall dark on an off-screen wake, but the
  // auto-sender mounts the moment `isConnected` flips and would push the
  // restored queue's current climb over the same link. The gate is what the
  // auto-sender asks before every write.
  it('arms the off-screen-adopt send gate when native reports a suppressed re-light', async () => {
    const adapter = makeAdoptableAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(adapter as unknown as ReturnType<typeof createBluetoothAdapter>);
    vi.mocked(getNativeBleConnectedDevice).mockResolvedValue({
      deviceId: 'native-dev',
      name: 'Kilter Board#9@3',
      connectOrigin: 'restored',
      implicitRelightSuppressed: true,
    });
    mockAppState.currentState = 'background';

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    // Finish reconnect-memory hydration before emitting a native connection.
    await act(async () => {});
    await act(async () => {
      connectedListener?.({ deviceId: 'native-dev', deviceName: 'Kilter Board#9@3' });
    });

    await waitFor(() => {
      expect(result.current.isConnected).toBe(true);
    });
    expect(result.current.consumeBackgroundAdoptSendGate()).toBe(true);
    await waitFor(() => {
      expect(mockTrack).toHaveBeenCalledWith(
        'BLE Implicit Relight Suppressed',
        expect.objectContaining({ surface: 'native_connect', connectOrigin: 'restored' }),
      );
    });
  });

  it('releases the send gate once the app is back on screen', async () => {
    const adapter = makeAdoptableAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(adapter as unknown as ReturnType<typeof createBluetoothAdapter>);
    mockAppState.currentState = 'background';

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    // Finish reconnect-memory hydration before emitting a native connection.
    await act(async () => {});
    await act(async () => {
      connectedListener?.({ deviceId: 'native-dev', deviceName: 'Kilter Board#9@3' });
    });

    await waitFor(() => {
      expect(result.current.isConnected).toBe(true);
    });
    expect(result.current.consumeBackgroundAdoptSendGate()).toBe(true);

    mockAppState.currentState = 'active';
    expect(result.current.consumeBackgroundAdoptSendGate()).toBe(false);
    // One-way: the gate is spent, so a later trip to the background doesn't
    // re-arm it and strand a session the user is actually driving.
    mockAppState.currentState = 'background';
    expect(result.current.consumeBackgroundAdoptSendGate()).toBe(false);
  });

  // A lightbulb reconnect or a #3181 write-stall recovery IS an authorised
  // connection: native re-lit the wall itself, and a phone in a pocket must keep
  // driving it for a party peer. Only the unauthorised wake stays silent.
  it('leaves the send gate open when native authorised the re-light', async () => {
    const adapter = makeAdoptableAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(adapter as unknown as ReturnType<typeof createBluetoothAdapter>);
    vi.mocked(getNativeBleConnectedDevice).mockResolvedValue({
      deviceId: 'native-dev',
      name: 'Kilter Board#9@3',
      connectOrigin: 'liveActivityIntent',
      implicitRelightSuppressed: false,
    });
    mockAppState.currentState = 'background';

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    // Finish reconnect-memory hydration before emitting a native connection.
    await act(async () => {});
    await act(async () => {
      connectedListener?.({ deviceId: 'native-dev', deviceName: 'Kilter Board#9@3' });
    });

    await waitFor(() => {
      expect(result.current.consumeBackgroundAdoptSendGate()).toBe(false);
    });
    expect(mockTrack).not.toHaveBeenCalledWith('BLE Implicit Relight Suppressed', expect.anything());
  });

  it('never arms the send gate for an adopt that happens on screen', async () => {
    const adapter = makeAdoptableAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(adapter as unknown as ReturnType<typeof createBluetoothAdapter>);
    vi.mocked(getNativeBleConnectedDevice).mockResolvedValue({
      deviceId: 'native-dev',
      name: 'Kilter Board#9@3',
      connectOrigin: 'restored',
      implicitRelightSuppressed: true,
    });
    mockAppState.currentState = 'active';

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    // Finish reconnect-memory hydration before emitting a native connection.
    await act(async () => {});
    await act(async () => {
      connectedListener?.({ deviceId: 'native-dev', deviceName: 'Kilter Board#9@3' });
    });

    await waitFor(() => {
      expect(result.current.isConnected).toBe(true);
    });
    expect(result.current.consumeBackgroundAdoptSendGate()).toBe(false);
  });

  it('adopts a natively-connected board matching the active config', async () => {
    const adapter = makeAdoptableAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(adapter as unknown as ReturnType<typeof createBluetoothAdapter>);

    const boardUuid = '33333333-3333-4333-8333-333333333333';
    const onConnectSuccess = vi.fn();
    const { result } = renderHook(() =>
      useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1, boardUuid, onConnectSuccess }),
    );

    // Finish reconnect-memory hydration before emitting a native connection.
    await act(async () => {});
    await act(async () => {
      connectedListener?.({ deviceId: 'native-dev', deviceName: 'Kilter Board#9@3' });
    });

    expect(adapter.adoptConnection).toHaveBeenCalledWith('native-dev');
    expect(result.current.isConnected).toBe(true);
    expect(onConnectSuccess).toHaveBeenCalledWith(
      '9',
      expect.objectContaining({
        config: expect.objectContaining({ boardUuid }),
      }),
    );
  });

  it('remembers an adopted MoonBoard by its device id (no serial)', async () => {
    const adapter = makeAdoptableAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(adapter as unknown as ReturnType<typeof createBluetoothAdapter>);

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'moonboard', layoutId: 1, sizeId: 1 }));

    // Finish reconnect-memory hydration before emitting a native connection.
    await act(async () => {});
    await act(async () => {
      connectedListener?.({ deviceId: 'moon-native-dev', deviceName: 'MoonBoard A1' });
    });

    expect(adapter.adoptConnection).toHaveBeenCalledWith('moon-native-dev');
    expect(result.current.isConnected).toBe(true);
    // A MoonBoard has no serial, so an adopted native connection is remembered by
    // device id — so a later drop can reconnect to the same board on one tap.
    expect(mockLastConnectedBoardStore.setStoredLastConnectedBoard).toHaveBeenCalledWith(
      expect.objectContaining({ deviceId: 'moon-native-dev' }),
    );
    expect(result.current.reconnectDeviceIdForCurrentBoard).toBe('moon-native-dev');
  });

  it('reconfigures adopted native boards when role colour overrides change', async () => {
    const adapter = makeAdoptableAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(adapter as unknown as ReturnType<typeof createBluetoothAdapter>);

    const { rerender } = renderHook((props) => useBoardBluetooth(props), {
      initialProps: {
        boardName: 'kilter' as const,
        layoutId: 1,
        sizeId: 1,
        ledColorOverrides: { HAND: '#111111' },
      },
    });

    // Finish reconnect-memory hydration before emitting a native connection.
    await act(async () => {});
    await act(async () => {
      connectedListener?.({ deviceId: 'native-dev', deviceName: 'Kilter Board#9@3' });
    });

    await waitFor(() => {
      expect(adapter.configureBoard).toHaveBeenCalledWith(
        expect.objectContaining({ colorOverrides: { HAND: '#111111' } }),
      );
    });

    rerender({
      boardName: 'kilter',
      layoutId: 1,
      sizeId: 1,
      ledColorOverrides: { HAND: '#222222' },
    });

    await waitFor(() => {
      expect(adapter.configureBoard).toHaveBeenCalledWith(
        expect.objectContaining({ colorOverrides: { HAND: '#222222' } }),
      );
    });
  });

  it('never arms adoption for Woods on a binary that cannot drive it — no listener, no throwaway adapter', async () => {
    // On an old binary (#3314 probe false) Woods runs on the JS ble-plx
    // adapter, so there is never a native connection to adopt. The effect
    // bails before it subscribes, rather than building an adapter just to
    // discover that.
    vi.mocked(nativeBleSupportsBoard).mockReturnValue(false);
    const adapter = makeAdoptableAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(adapter as unknown as ReturnType<typeof createBluetoothAdapter>);

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'woods', layoutId: 1, sizeId: 1 }));

    expect(subscribeNativeBleConnected).not.toHaveBeenCalled();
    expect(createBluetoothAdapter).not.toHaveBeenCalled();
    expect(adapter.adoptConnection).not.toHaveBeenCalled();
    expect(adapter.configureBoard).not.toHaveBeenCalled();
    expect(result.current.isConnected).toBe(false);
  });

  it('arms adoption for Woods on a binary that drives it (#3314)', async () => {
    // New binary: Woods rides the native adapter, so a native connection
    // (Dynamic Island reconnect, state restoration) is adoptable like any
    // Aurora board's.
    const adapter = makeAdoptableAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(adapter as unknown as ReturnType<typeof createBluetoothAdapter>);

    renderHook(() => useBoardBluetooth({ boardName: 'woods', layoutId: 1, sizeId: 1 }));

    await act(async () => {});
    expect(subscribeNativeBleConnected).toHaveBeenCalledTimes(1);
  });

  it('refuses to adopt a device it cannot positively identify as the active board type', async () => {
    const adapter = makeAdoptableAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(adapter as unknown as ReturnType<typeof createBluetoothAdapter>);

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    // Finish reconnect-memory hydration before emitting a native connection.
    await act(async () => {});
    await act(async () => {
      // Unnamed device ('' from the bridge) — could be anything, e.g. a
      // MoonBoard that would receive Aurora-format packets.
      connectedListener?.({ deviceId: 'mystery-dev', deviceName: '' });
      // Recognisable, but the wrong family for the active config.
      connectedListener?.({ deviceId: 'moon-dev', deviceName: 'MoonBoard A1' });
    });

    expect(adapter.adoptConnection).not.toHaveBeenCalled();
    expect(result.current.isConnected).toBe(false);
  });

  it('clears stale adapters after native disconnects so later native connections can be adopted', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-01T00:00:00.000Z'));
    let firstDisconnectCallback: (() => void) | null = null;
    const firstAdapter = {
      ...makeAdoptableAdapter(),
      onDisconnect: vi.fn((callback: () => void) => {
        firstDisconnectCallback = callback;
        return vi.fn();
      }),
    };
    const secondAdapter = makeAdoptableAdapter();
    vi.mocked(createBluetoothAdapter)
      .mockReturnValueOnce(firstAdapter as unknown as ReturnType<typeof createBluetoothAdapter>)
      .mockReturnValueOnce(secondAdapter as unknown as ReturnType<typeof createBluetoothAdapter>);

    const onConnectionEnded = vi.fn();
    const onConnectSuccess = vi.fn((_serial: string | null, connection: BleConnectionHandle) => {
      connection.setAnalyticsBoardId(99);
    });
    const { result } = renderHook(() =>
      useBoardBluetooth({
        boardName: 'kilter',
        layoutId: 1,
        sizeId: 1,
        setIds: '1,20',
        analyticsInSession: true,
        onConnectSuccess,
        onConnectionEnded,
      }),
    );

    // Finish reconnect-memory hydration before emitting a native connection.
    await act(async () => {});
    await act(async () => {
      connectedListener?.({ deviceId: 'native-dev-1', deviceName: 'Kilter Board#9@3' });
    });
    expect(result.current.isConnected).toBe(true);

    vi.setSystemTime(new Date('2026-08-01T00:00:09.600Z'));
    await act(async () => {
      firstDisconnectCallback?.();
    });
    expect(result.current.isConnected).toBe(false);
    expect(onConnectionEnded).toHaveBeenCalledWith({
      controllerEvidence: expect.objectContaining({
        selectedDeviceId: 'native-dev-1',
        scan: expect.objectContaining({ capability: 'unsupported' }),
      }),
      reason: 'unexpected',
      disconnectTrigger: 'link_drop',
      connectionDurationSec: 10,
      boardName: 'kilter',
      layoutId: 1,
      sizeId: 1,
      setIds: '1,20',
      boardId: 99,
      inSession: true,
    });

    await act(async () => {
      connectedListener?.({ deviceId: 'native-dev-2', deviceName: 'Kilter Board#9@3' });
    });

    expect(secondAdapter.adoptConnection).toHaveBeenCalledWith('native-dev-2');
    expect(result.current.isConnected).toBe(true);

    // A duplicate callback retained by the old native adapter cannot consume or
    // clear the newly adopted generation.
    await act(async () => {
      firstDisconnectCallback?.();
    });
    expect(result.current.isConnected).toBe(true);
    expect(onConnectionEnded).toHaveBeenCalledTimes(1);
  });

  it('adopts a nameless native reconnect when it matches the remembered current-board config', async () => {
    let firstDisconnectCallback: (() => void) | null = null;
    const firstAdapter = {
      ...makeAdoptableAdapter(),
      onDisconnect: vi.fn((callback: () => void) => {
        firstDisconnectCallback = callback;
        return vi.fn();
      }),
    };
    const secondAdapter = makeAdoptableAdapter();
    const onConnectSuccess = vi.fn();
    vi.mocked(createBluetoothAdapter)
      .mockReturnValueOnce(firstAdapter as unknown as ReturnType<typeof createBluetoothAdapter>)
      .mockReturnValueOnce(secondAdapter as unknown as ReturnType<typeof createBluetoothAdapter>);

    const { result } = renderHook(() =>
      useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1, onConnectSuccess }),
    );

    // Finish reconnect-memory hydration before emitting a native connection.
    await act(async () => {});
    await act(async () => {
      connectedListener?.({ deviceId: 'native-dev-1', deviceName: 'Kilter Board#9@3' });
    });
    await act(async () => {
      firstDisconnectCallback?.();
    });

    await act(async () => {
      connectedListener?.({ deviceId: 'native-dev-2', deviceName: '' });
    });

    expect(secondAdapter.adoptConnection).toHaveBeenCalledWith('native-dev-2');
    expect(result.current.isConnected).toBe(true);
    expect(onConnectSuccess).toHaveBeenLastCalledWith(
      '9',
      expect.objectContaining({
        generation: 2,
        config: { boardName: 'kilter', layoutId: 1, sizeId: 1, setIds: undefined },
        setAnalyticsBoardId: expect.any(Function),
      }),
    );
  });

  it('does not re-adopt after an explicit disconnect until the next deliberate connect', async () => {
    const adapter = makeAdoptableAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(adapter as unknown as ReturnType<typeof createBluetoothAdapter>);

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    // Finish reconnect-memory hydration before emitting a native connection.
    await act(async () => {});
    await act(async () => {
      connectedListener?.({ deviceId: 'native-dev', deviceName: 'Kilter Board#9@3' });
    });
    expect(result.current.isConnected).toBe(true);

    await act(async () => {
      await result.current.disconnect();
    });
    expect(result.current.isConnected).toBe(false);

    // The native disconnect can still be in flight when the app foregrounds —
    // a late connected event (or getConnectedDevice poll) must not resurrect
    // the connection the user just closed.
    await act(async () => {
      connectedListener?.({ deviceId: 'native-dev', deviceName: 'Kilter Board#9@3' });
    });

    expect(adapter.adoptConnection).toHaveBeenCalledTimes(1);
    expect(result.current.isConnected).toBe(false);
  });
});

// ── Native controller identity hydration (#5429) ────────────────────────────

describe('useBoardBluetooth native identity hydration', () => {
  type StoredBoard = { configKey: string; serial?: string; deviceId?: string };
  type ConnectedListener = (payload: { deviceId: string; deviceName?: string }) => void;
  let connectedListener: ConnectedListener | null = null;
  const currentConfigKey = 'kilter::1::1::wall-b';
  const currentBoard = { boardName: 'kilter', layoutId: 1, sizeId: 1, boardUuid: 'wall-b' };

  function deferred<Result>() {
    let resolve!: (result: Result) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<Result>((resolvePromise, rejectPromise) => {
      resolve = resolvePromise;
      reject = rejectPromise;
    });
    return { promise, resolve, reject };
  }

  function makeAdoptableAdapter() {
    return {
      ...makeFakeAdapter(),
      adoptConnection: vi.fn(),
      configureBoard: vi.fn().mockResolvedValue(undefined),
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    resetReactNativePermissionHarness();
    mockAppState.currentState = 'active';
    connectedListener = null;
    mockLastConnectedBoardStore.getStoredLastConnectedBoard.mockReset();
    mockLastConnectedBoardStore.getStoredLastConnectedBoard.mockResolvedValue(null);
    mockLastConnectedBoardStore.setStoredLastConnectedBoard.mockReset();
    mockLastConnectedBoardStore.setStoredLastConnectedBoard.mockResolvedValue(undefined);
    mockLastConnectedBoardStore.clearStoredLastConnectedBoard.mockReset();
    mockLastConnectedBoardStore.clearStoredLastConnectedBoard.mockResolvedValue(undefined);
    vi.mocked(getNativeBleConnectedDevice).mockReset();
    vi.mocked(getNativeBleConnectedDevice).mockResolvedValue(null);
    vi.mocked(subscribeNativeBleConnected).mockImplementation((listener) => {
      connectedListener = listener;
      return { remove: vi.fn() };
    });
    vi.mocked(isNativeIosBleAdapter).mockReturnValue(true);
    vi.mocked(parseBoardTypeFromDeviceName).mockImplementation((name?: string) =>
      name?.toLowerCase().startsWith('kilter') ? 'kilter' : undefined,
    );
    vi.mocked(parseSerialNumber).mockImplementation((name?: string) => name?.match(/#([^@]+)/)?.[1]);
  });

  afterEach(() => {
    vi.mocked(subscribeNativeBleConnected).mockImplementation(() => null);
    vi.mocked(getNativeBleConnectedDevice).mockResolvedValue(null);
    vi.mocked(isNativeIosBleAdapter).mockReturnValue(false);
    vi.mocked(parseBoardTypeFromDeviceName).mockReset();
    vi.mocked(parseSerialNumber).mockReset();
  });

  it('waits for stored board B before considering already-ready native board A', async () => {
    const storage = deferred<StoredBoard | null>();
    mockLastConnectedBoardStore.getStoredLastConnectedBoard.mockReturnValueOnce(storage.promise);
    vi.mocked(getNativeBleConnectedDevice).mockResolvedValue({ deviceId: 'native-a', name: 'Kilter Board#A@3' });
    const adapter = makeAdoptableAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(adapter as unknown as ReturnType<typeof createBluetoothAdapter>);
    const onConnectSuccess = vi.fn();
    const onConnectionChange = vi.fn();
    const onConnectionEnded = vi.fn();
    const { result, unmount } = renderHook(() =>
      useBoardBluetooth({ ...currentBoard, onConnectSuccess, onConnectionChange, onConnectionEnded }),
    );

    await act(async () => {});
    expect(subscribeNativeBleConnected).not.toHaveBeenCalled();
    expect(getNativeBleConnectedDevice).not.toHaveBeenCalled();
    expect(createBluetoothAdapter).not.toHaveBeenCalled();

    await act(async () => storage.resolve({ configKey: currentConfigKey, serial: 'B' }));

    expect(getNativeBleConnectedDevice).toHaveBeenCalledOnce();
    expect(result.current.reconnectSerialForCurrentBoard).toBe('B');
    expect(result.current.isConnected).toBe(false);
    expect(createBluetoothAdapter).not.toHaveBeenCalled();
    expect(adapter.adoptConnection).not.toHaveBeenCalled();
    expect(adapter.configureBoard).not.toHaveBeenCalled();
    expect(adapter.onDisconnect).not.toHaveBeenCalled();
    expect(onConnectSuccess).not.toHaveBeenCalled();
    expect(onConnectionChange).not.toHaveBeenCalled();
    expect(mockLastConnectedBoardStore.setStoredLastConnectedBoard).not.toHaveBeenCalled();
    unmount();
    expect(onConnectionEnded).not.toHaveBeenCalled();
  });

  it.each([
    { label: 'remembered contradiction', rememberedSerial: 'B', rosterSerial: undefined, expected: false },
    { label: 'roster-only contradiction', rememberedSerial: undefined, rosterSerial: 'B', expected: false },
    { label: 'poisoned memory contradicted by roster', rememberedSerial: 'A', rosterSerial: 'B', expected: false },
    {
      label: 'remembered contradiction despite matching roster',
      rememberedSerial: 'B',
      rosterSerial: 'A',
      expected: false,
    },
    { label: 'matching identities', rememberedSerial: 'A', rosterSerial: 'A', expected: true },
    { label: 'matching memory only', rememberedSerial: 'A', rosterSerial: undefined, expected: true },
    { label: 'matching roster only', rememberedSerial: undefined, rosterSerial: 'A', expected: true },
    { label: 'both identities unknown', rememberedSerial: undefined, rosterSerial: undefined, expected: true },
    { label: 'empty identities', rememberedSerial: '', rosterSerial: '', expected: true },
    {
      label: 'memory for another UUID',
      rememberedSerial: 'B',
      rosterSerial: undefined,
      otherConfig: true,
      expected: true,
    },
  ])(
    'checks both independent identities: $label',
    async ({ rememberedSerial, rosterSerial, otherConfig, expected }) => {
      mockLastConnectedBoardStore.getStoredLastConnectedBoard.mockResolvedValueOnce(
        rememberedSerial === undefined
          ? null
          : { configKey: otherConfig ? 'kilter::1::1::wall-a' : currentConfigKey, serial: rememberedSerial },
      );
      const adapter = makeAdoptableAdapter();
      vi.mocked(createBluetoothAdapter).mockReturnValue(
        adapter as unknown as ReturnType<typeof createBluetoothAdapter>,
      );
      const onConnectSuccess = vi.fn();
      const onConnectionChange = vi.fn();
      const { result } = renderHook(() =>
        useBoardBluetooth({ ...currentBoard, boardSerialNumber: rosterSerial, onConnectSuccess, onConnectionChange }),
      );
      await act(async () => {});
      await act(async () => connectedListener?.({ deviceId: 'native-a', deviceName: 'Kilter Board#A@3' }));

      expect(result.current.isConnected).toBe(expected);
      if (expected) {
        expect(adapter.adoptConnection).toHaveBeenCalledWith('native-a');
        expect(onConnectSuccess).toHaveBeenCalledWith('A', expect.anything());
        expect(mockLastConnectedBoardStore.setStoredLastConnectedBoard).toHaveBeenCalledWith({
          configKey: currentConfigKey,
          serial: 'A',
        });
      } else {
        expect(createBluetoothAdapter).not.toHaveBeenCalled();
        expect(adapter.adoptConnection).not.toHaveBeenCalled();
        expect(adapter.configureBoard).not.toHaveBeenCalled();
        expect(onConnectSuccess).not.toHaveBeenCalled();
        expect(onConnectionChange).not.toHaveBeenCalled();
        expect(mockLastConnectedBoardStore.setStoredLastConnectedBoard).not.toHaveBeenCalled();
      }
    },
  );

  it('settles rejected storage as ready and refreshes adoption when the roster serial changes', async () => {
    mockLastConnectedBoardStore.getStoredLastConnectedBoard.mockRejectedValueOnce(new Error('Storage is locked'));
    vi.mocked(getNativeBleConnectedDevice).mockResolvedValue({ deviceId: 'native-a', name: 'Kilter Board#A@3' });
    const adapter = makeAdoptableAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(adapter as unknown as ReturnType<typeof createBluetoothAdapter>);
    const { result, rerender } = renderHook((props) => useBoardBluetooth(props), {
      initialProps: { ...currentBoard, boardSerialNumber: 'B' },
    });
    await act(async () => {});
    expect(getNativeBleConnectedDevice).toHaveBeenCalledOnce();
    expect(createBluetoothAdapter).not.toHaveBeenCalled();
    expect(result.current.isConnected).toBe(false);

    rerender({ ...currentBoard, boardSerialNumber: 'A' });
    await act(async () => {});
    expect(adapter.adoptConnection).toHaveBeenCalledWith('native-a');
    expect(result.current.isConnected).toBe(true);
  });

  it('cancels stale native query results and queued subscription callbacks after identity changes', async () => {
    const nativeQuery = deferred<Awaited<ReturnType<typeof getNativeBleConnectedDevice>>>();
    vi.mocked(getNativeBleConnectedDevice).mockReturnValueOnce(nativeQuery.promise);
    const oldSubscriptionRemove = vi.fn();
    vi.mocked(subscribeNativeBleConnected).mockImplementationOnce((listener) => {
      connectedListener = listener;
      return { remove: oldSubscriptionRemove };
    });
    const adapter = makeAdoptableAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(adapter as unknown as ReturnType<typeof createBluetoothAdapter>);
    const { result, rerender } = renderHook((props) => useBoardBluetooth(props), {
      initialProps: { ...currentBoard, boardSerialNumber: 'A' },
    });
    await act(async () => {});
    const oldConnectedListener = connectedListener;
    rerender({ ...currentBoard, boardSerialNumber: 'B' });
    expect(oldSubscriptionRemove).toHaveBeenCalledOnce();
    await act(async () => {
      oldConnectedListener?.({ deviceId: 'native-a', deviceName: 'Kilter Board#A@3' });
      nativeQuery.resolve({ deviceId: 'native-a', name: 'Kilter Board#A@3' });
    });
    expect(createBluetoothAdapter).not.toHaveBeenCalled();
    expect(result.current.isConnected).toBe(false);

    await act(async () => connectedListener?.({ deviceId: 'native-b', deviceName: 'Kilter Board#B@3' }));
    expect(adapter.adoptConnection).toHaveBeenCalledWith('native-b');
    expect(result.current.isConnected).toBe(true);
  });

  it('keeps a deliberate connection when a stale storage read settles before React commits', async () => {
    const storage = deferred<StoredBoard | null>();
    mockLastConnectedBoardStore.getStoredLastConnectedBoard.mockReturnValueOnce(storage.promise);
    const adapter = makeAdoptableAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(adapter as unknown as ReturnType<typeof createBluetoothAdapter>);
    const { result } = renderHook(() => useBoardBluetooth(currentBoard));

    await act(async () => {
      await result.current.connect();
      storage.resolve({ configKey: currentConfigKey, serial: 'stale-B' });
    });

    expect(result.current.isConnected).toBe(true);
    expect(result.current.reconnectSerialForCurrentBoard).toBe('123');
    expect(mockLastConnectedBoardStore.setStoredLastConnectedBoard).toHaveBeenCalledWith({
      configKey: currentConfigKey,
      serial: '123',
    });
    expect(createBluetoothAdapter).toHaveBeenCalledOnce();
  });

  it('does not resurrect a deliberate disconnect when a pending storage read settles', async () => {
    const storage = deferred<StoredBoard | null>();
    mockLastConnectedBoardStore.getStoredLastConnectedBoard.mockReturnValueOnce(storage.promise);
    vi.mocked(getNativeBleConnectedDevice).mockResolvedValue({ deviceId: 'native-b', name: 'Kilter Board#B@3' });
    const adapter = makeAdoptableAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(adapter as unknown as ReturnType<typeof createBluetoothAdapter>);
    const { result } = renderHook(() => useBoardBluetooth(currentBoard));

    await act(async () => {
      await result.current.disconnect();
      storage.resolve({ configKey: currentConfigKey, serial: 'B' });
    });

    expect(result.current.reconnectSerialForCurrentBoard).toBeNull();
    expect(result.current.isConnected).toBe(false);
    expect(mockLastConnectedBoardStore.clearStoredLastConnectedBoard).toHaveBeenCalledOnce();
    expect(mockLastConnectedBoardStore.setStoredLastConnectedBoard).not.toHaveBeenCalled();
    expect(createBluetoothAdapter).not.toHaveBeenCalled();
  });

  it('ignores a storage read that settles after unmount', async () => {
    const storage = deferred<StoredBoard | null>();
    mockLastConnectedBoardStore.getStoredLastConnectedBoard.mockReturnValueOnce(storage.promise);
    vi.mocked(getNativeBleConnectedDevice).mockResolvedValue({ deviceId: 'native-a', name: 'Kilter Board#A@3' });
    const { unmount } = renderHook(() => useBoardBluetooth(currentBoard));
    unmount();
    await act(async () => storage.resolve({ configKey: currentConfigKey, serial: 'B' }));

    expect(subscribeNativeBleConnected).not.toHaveBeenCalled();
    expect(createBluetoothAdapter).not.toHaveBeenCalled();
    expect(mockLastConnectedBoardStore.setStoredLastConnectedBoard).not.toHaveBeenCalled();
  });
});

// ── Config-switch teardown ──────────────────────────────────────────────────

describe('useBoardBluetooth config-switch teardown', () => {
  type ConnectedListener = (payload: { deviceId: string; deviceName?: string }) => void;
  let connectedListener: ConnectedListener | null = null;

  beforeEach(() => {
    vi.clearAllMocks();
    resetReactNativePermissionHarness();
    mockBleManager.state.mockResolvedValue('PoweredOn');
    connectedListener = null;
    vi.mocked(subscribeNativeBleConnected).mockImplementation((listener) => {
      connectedListener = listener;
      return { remove: vi.fn() };
    });
    vi.mocked(isNativeIosBleAdapter).mockReturnValue(true);
    vi.mocked(parseBoardTypeFromDeviceName).mockImplementation((name?: string) =>
      name?.toLowerCase().startsWith('kilter') ? 'kilter' : undefined,
    );
    vi.mocked(parseSerialNumber).mockImplementation((name?: string) => name?.match(/#([^@]+)/)?.[1]);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.mocked(subscribeNativeBleConnected).mockImplementation(() => null);
    vi.mocked(getNativeBleConnectedDevice).mockImplementation(async () => null);
    vi.mocked(isNativeIosBleAdapter).mockReturnValue(false);
    vi.mocked(parseBoardTypeFromDeviceName).mockReset();
    vi.mocked(parseSerialNumber).mockReset();
  });

  it('tears down the live connection when the board config switches', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-01T00:00:00.000Z'));
    const fakeAdapter = makeFakeAdapter({
      requestAndConnect: vi.fn().mockResolvedValue({
        deviceId: 'retry-device',
        deviceName: 'Kilter Board#123@3',
        retrySucceeded: true,
      }),
    });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );

    const onConnectionEnded = vi.fn();
    const onConnectSuccess = vi.fn((_serial: string | null, connection: BleConnectionHandle) => {
      connection.setAnalyticsBoardId(41);
    });
    const { result, rerender } = renderHook((props) => useBoardBluetooth(props), {
      initialProps: {
        boardName: 'kilter',
        layoutId: 1,
        sizeId: 1,
        setIds: '1,20',
        analyticsInSession: true,
        onConnectSuccess,
        onConnectionEnded,
      },
    });

    await act(async () => {
      await result.current.connect();
    });
    expect(result.current.isConnected).toBe(true);

    vi.setSystemTime(new Date('2026-08-01T00:00:04.600Z'));
    await act(async () => {
      rerender({
        boardName: 'tension',
        layoutId: 2,
        sizeId: 1,
        setIds: '9',
        analyticsInSession: false,
        onConnectSuccess,
        onConnectionEnded,
      });
    });

    expect(fakeAdapter.disconnect).toHaveBeenCalled();
    expect(result.current.isConnected).toBe(false);
    expect(onConnectionEnded).toHaveBeenCalledOnce();
    expect(onConnectionEnded).toHaveBeenCalledWith({
      reason: 'user',
      disconnectTrigger: 'config_switch',
      connectionDurationSec: 5,
      boardName: 'kilter',
      layoutId: 1,
      sizeId: 1,
      setIds: '1,20',
      boardId: 41,
      inSession: true,
    });
    const successEvents = mockTrack.mock.calls.filter(([name]) => name === 'Bluetooth Connection Success');
    expect(successEvents).toHaveLength(1);
    expect(successEvents[0]?.[1]).toMatchObject({ retrySucceeded: true });
    expect(mockTrack.mock.calls.find(([name]) => name === 'Bluetooth Connection Failed')).toBeUndefined();
    expect(mockTrack.mock.calls.find(([name]) => name === 'Bluetooth Connection Stolen')).toBeUndefined();
  });

  it('treats a set-ids-only change as a config switch and preserves the old set attribution', async () => {
    const fakeAdapter = makeFakeAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    const onConnectionEnded = vi.fn();
    const onConnectSuccess = vi.fn((_serial: string | null, connection: BleConnectionHandle) => {
      connection.setAnalyticsBoardId(41);
    });
    const { result, rerender } = renderHook((props) => useBoardBluetooth(props), {
      initialProps: {
        boardName: 'kilter',
        layoutId: 1,
        sizeId: 1,
        setIds: '1,20',
        onConnectSuccess,
        onConnectionEnded,
      },
    });

    await act(async () => {
      await result.current.connect();
    });
    await act(async () => {
      rerender({
        boardName: 'kilter',
        layoutId: 1,
        sizeId: 1,
        setIds: '9',
        onConnectSuccess,
        onConnectionEnded,
      });
    });

    expect(result.current.isConnected).toBe(false);
    expect(onConnectionEnded).toHaveBeenCalledWith(
      expect.objectContaining({
        reason: 'user',
        disconnectTrigger: 'config_switch',
        setIds: '1,20',
        boardId: 41,
      }),
    );
  });

  it('restores the silent reconnect serial when the config switches back', async () => {
    const fakeAdapter = makeFakeAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );

    const { result, rerender } = renderHook((props) => useBoardBluetooth(props), {
      initialProps: { boardName: 'kilter', layoutId: 1, sizeId: 1 },
    });

    await act(async () => {
      await result.current.connect();
    });
    // Default device name 'Kilter Board#123@3' parses to serial '123'.
    expect(result.current.reconnectSerialForCurrentBoard).toBe('123');

    await act(async () => {
      rerender({ boardName: 'kilter', layoutId: 2, sizeId: 1 });
    });
    // While on the other config the remembered board can't be silently reconnected.
    expect(result.current.reconnectSerialForCurrentBoard).toBeNull();

    await act(async () => {
      rerender({ boardName: 'kilter', layoutId: 1, sizeId: 1 });
    });
    // Switching back offers the silent reconnect again — lastConnectedBoard was
    // preserved through the config-switch teardown.
    expect(result.current.reconnectSerialForCurrentBoard).toBe('123');
  });

  it('does not tear down when an unrelated re-render keeps the config identical', async () => {
    const fakeAdapter = makeFakeAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );

    const { result, rerender } = renderHook((props) => useBoardBluetooth(props), {
      initialProps: { boardName: 'kilter', layoutId: 1, sizeId: 1 },
    });

    await act(async () => {
      await result.current.connect();
    });

    await act(async () => {
      rerender({ boardName: 'kilter', layoutId: 1, sizeId: 1 });
    });

    expect(fakeAdapter.disconnect).not.toHaveBeenCalled();
    expect(result.current.isConnected).toBe(true);
  });

  it('tears down when the board uuid changes and the rest of the config is identical', async () => {
    // Two Kilter 12x12s on one gym's wall bank: same layout, size and sets, two
    // saved boards. Keyed on the config alone the identity never moved, so the
    // link stayed on wall A while the app rebound to wall B and climbs lit on A
    // landed in B's presence feed.
    const fakeAdapter = makeFakeAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    const onConnectionEnded = vi.fn();

    const { result, rerender } = renderHook((props) => useBoardBluetooth(props), {
      initialProps: {
        boardName: 'kilter',
        layoutId: 1,
        sizeId: 1,
        setIds: '1,20',
        boardUuid: 'wall-a-uuid',
        onConnectionEnded,
      },
    });

    await act(async () => {
      await result.current.connect();
    });
    expect(result.current.isConnected).toBe(true);

    // Re-rendering the same wall leaves the link alone — the uuid segment is
    // stable, not a value that churns every render.
    await act(async () => {
      rerender({
        boardName: 'kilter',
        layoutId: 1,
        sizeId: 1,
        setIds: '1,20',
        boardUuid: 'wall-a-uuid',
        onConnectionEnded,
      });
    });
    expect(fakeAdapter.disconnect).not.toHaveBeenCalled();
    expect(result.current.isConnected).toBe(true);

    await act(async () => {
      rerender({
        boardName: 'kilter',
        layoutId: 1,
        sizeId: 1,
        setIds: '1,20',
        boardUuid: 'wall-b-uuid',
        onConnectionEnded,
      });
    });

    expect(fakeAdapter.disconnect).toHaveBeenCalled();
    expect(result.current.isConnected).toBe(false);
    // Attribution still names the wall the connection actually ran on.
    expect(onConnectionEnded).toHaveBeenCalledWith(
      expect.objectContaining({
        reason: 'user',
        disconnectTrigger: 'config_switch',
        boardName: 'kilter',
        layoutId: 1,
        sizeId: 1,
        setIds: '1,20',
      }),
    );
  });

  it('suppresses adoption after a config-switch teardown until the next deliberate connect', async () => {
    const firstAdapter = makeFakeAdapter();
    const adoptableSecond = {
      ...makeFakeAdapter(),
      adoptConnection: vi.fn(),
      configureBoard: vi.fn().mockResolvedValue(undefined),
    };
    vi.mocked(createBluetoothAdapter)
      .mockReturnValueOnce(firstAdapter as unknown as ReturnType<typeof createBluetoothAdapter>)
      .mockReturnValue(adoptableSecond as unknown as ReturnType<typeof createBluetoothAdapter>);

    const { result, rerender } = renderHook((props) => useBoardBluetooth(props), {
      initialProps: { boardName: 'kilter', layoutId: 1, sizeId: 1 },
    });

    await act(async () => {
      await result.current.connect();
    });
    expect(result.current.isConnected).toBe(true);

    // Config switch tears down and suppresses adoption.
    await act(async () => {
      rerender({ boardName: 'kilter', layoutId: 2, sizeId: 1 });
    });
    expect(result.current.isConnected).toBe(false);

    // A late native connected event for the old wall must not resurrect it.
    await act(async () => {
      connectedListener?.({ deviceId: 'native-dev', deviceName: 'Kilter Board#9@3' });
    });
    expect(adoptableSecond.adoptConnection).not.toHaveBeenCalled();
    expect(result.current.isConnected).toBe(false);

    // A deliberate connect on the new config re-arms adoption and connects.
    await act(async () => {
      await result.current.connect();
    });
    expect(result.current.isConnected).toBe(true);
  });

  it('defers config-switch teardown until after an in-flight connect completes', async () => {
    // Race: config changes WHILE connect is awaiting requestAndConnect.
    // adapterRef and connectedConfigIdentityRef are both null at that point, so the
    // config-switch effect must return early. Once the connect resolves and
    // isConnected flips to true the effect re-runs, finds the mismatch, and
    // calls teardown.
    let resolveConnect!: (connection: { deviceId: string; deviceName?: string }) => void;
    const fakeAdapter = makeFakeAdapter({
      requestAndConnect: vi.fn(
        () =>
          new Promise<{ deviceId: string; deviceName?: string }>((resolve) => {
            resolveConnect = resolve;
          }),
      ),
    });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );

    const { result, rerender } = renderHook((props) => useBoardBluetooth(props), {
      initialProps: { boardName: 'kilter', layoutId: 1, sizeId: 1 },
    });

    // Start connect but do not let it complete — requestAndConnect is pending.
    let connectPromise!: Promise<boolean>;
    await act(async () => {
      connectPromise = result.current.connect();
      // Advance past the synchronous pre-connect awaits (permissions,
      // isAvailable) so the request is truly in-flight.
      await Promise.resolve();
      await Promise.resolve();
    });

    // Config switches while connect is blocked on requestAndConnect.
    // adapterRef.current is still null so the config-switch effect exits early.
    await act(async () => {
      rerender({ boardName: 'kilter', layoutId: 2, sizeId: 1 });
    });
    expect(fakeAdapter.disconnect).not.toHaveBeenCalled();
    expect(result.current.isConnected).toBe(false);

    // Connect resolves against the OLD config (kilter/1/1). isConnected briefly
    // flips to true, which re-triggers the config-switch effect; it sees the
    // mismatch and calls teardown.
    await act(async () => {
      resolveConnect({ deviceId: 'device-1', deviceName: 'Kilter Board#123@3' });
      await connectPromise;
    });
    expect(fakeAdapter.disconnect).toHaveBeenCalled();
    expect(result.current.isConnected).toBe(false);
  });
});

describe('useBoardBluetooth remembered-board persistence (#3609)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetReactNativePermissionHarness();
    mockBleManager.state.mockResolvedValue('PoweredOn');
    // Default device name 'Kilter Board#123@3' parses to serial '123'.
    vi.mocked(parseSerialNumber).mockImplementation((name?: string) => name?.match(/#([^@]+)/)?.[1]);
    // Reset the store spies (including any leftover once-implementations) to a
    // clean "nothing stored" default so each test starts from the same baseline.
    mockLastConnectedBoardStore.getStoredLastConnectedBoard.mockReset();
    mockLastConnectedBoardStore.getStoredLastConnectedBoard.mockResolvedValue(null);
    mockLastConnectedBoardStore.setStoredLastConnectedBoard.mockReset();
    mockLastConnectedBoardStore.setStoredLastConnectedBoard.mockResolvedValue(undefined);
    mockLastConnectedBoardStore.clearStoredLastConnectedBoard.mockReset();
    mockLastConnectedBoardStore.clearStoredLastConnectedBoard.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.mocked(parseSerialNumber).mockReset();
  });

  it.each([
    ['a MoonBoard', 'moonboard', { deviceId: 'real-board', deviceName: 'MoonBoard' }],
    ['an Aurora board with a serial', 'kilter', { deviceId: 'real-board', deviceName: 'Kilter Board#123@3' }],
  ] as const)('remembers %s when both retired screenshot flags are set', async (_label, boardName, connection) => {
    vi.stubEnv('EXPO_PUBLIC_SCREENSHOT_MODE', '1');
    vi.stubEnv('EXPO_PUBLIC_SCREENSHOT_FAKE_BLE', '1');
    try {
      const fakeAdapter = makeFakeAdapter({ requestAndConnect: vi.fn().mockResolvedValue(connection) });
      vi.mocked(createBluetoothAdapter).mockReturnValue(
        fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
      );

      const { result } = renderHook(() => useBoardBluetooth({ boardName, layoutId: 1, sizeId: 1 }));
      await act(async () => {
        await result.current.connect();
      });

      expect(result.current.isConnected).toBe(true);
      expect(mockLastConnectedBoardStore.setStoredLastConnectedBoard).toHaveBeenCalledWith(
        boardName === 'moonboard'
          ? { configKey: 'moonboard::1::1::', deviceId: 'real-board' }
          : { configKey: 'kilter::1::1::', serial: '123' },
      );
      expect(result.current.reconnectSerialForCurrentBoard).toBe(boardName === 'kilter' ? '123' : null);
      expect(result.current.reconnectDeviceIdForCurrentBoard).toBe(boardName === 'moonboard' ? 'real-board' : null);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('persists the board on a successful connect', async () => {
    const fakeAdapter = makeFakeAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    await act(async () => {
      await result.current.connect();
    });

    expect(result.current.reconnectSerialForCurrentBoard).toBe('123');
    expect(mockLastConnectedBoardStore.setStoredLastConnectedBoard).toHaveBeenCalledWith({
      serial: '123',
      configKey: 'kilter::1::1::',
    });
  });

  // A hang-up keeps the board for 10 minutes (the describe on hang-ups below
  // pins the stamp and its expiry); a wrong-box connect still clears it.
  it('stamps the persisted board on a hang-up instead of clearing it', async () => {
    const fakeAdapter = makeFakeAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    await act(async () => {
      await result.current.connect();
    });
    expect(result.current.reconnectSerialForCurrentBoard).toBe('123');

    await act(async () => {
      await result.current.disconnect();
    });

    expect(mockLastConnectedBoardStore.clearStoredLastConnectedBoard).not.toHaveBeenCalled();
    expect(mockLastConnectedBoardStore.setStoredLastConnectedBoard).toHaveBeenLastCalledWith({
      serial: '123',
      configKey: 'kilter::1::1::',
      forgetAfter: expect.any(Number),
    });
    expect(result.current.reconnectSerialForCurrentBoard).toBe('123');
  });

  it('clears the persisted board on a hang-up from a wrong-box connect', async () => {
    const fakeAdapter = makeFakeAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );

    const { result } = renderHook(() =>
      useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1, getConnectedViaMismatchOverride: () => true }),
    );

    await act(async () => {
      await result.current.connect();
    });
    await act(async () => {
      await result.current.disconnect();
    });

    expect(mockLastConnectedBoardStore.clearStoredLastConnectedBoard).toHaveBeenCalled();
    expect(result.current.reconnectSerialForCurrentBoard).toBeNull();
  });

  it('rehydrates a stored board on mount, guarded by the active config', async () => {
    // A board remembered for kilter/2/1 in a previous session (cold start).
    mockLastConnectedBoardStore.getStoredLastConnectedBoard.mockResolvedValueOnce({
      serial: '999',
      configKey: 'kilter::2::1::',
    });
    const fakeAdapter = makeFakeAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );

    const { result, rerender } = renderHook((props) => useBoardBluetooth(props), {
      initialProps: { boardName: 'kilter', layoutId: 1, sizeId: 1 },
    });

    // While looking at a different config the stored board is never offered.
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.reconnectSerialForCurrentBoard).toBeNull();

    // Switching to the stored board's config offers the silent reconnect —
    // hydrated from storage, no connect needed.
    await act(async () => {
      rerender({ boardName: 'kilter', layoutId: 2, sizeId: 1 });
    });
    await waitFor(() => expect(result.current.reconnectSerialForCurrentBoard).toBe('999'));
  });

  // Two walls at one gym, configured identically, told apart only by uuid. Before
  // the uuid was part of the key, the serial remembered against wall A was
  // offered as wall B's silent reconnect target — so the lightbulb lit the wall
  // the climber had just walked away from, with nothing on screen to say so.
  it('does not offer a serial remembered for an identically configured wall', async () => {
    mockLastConnectedBoardStore.getStoredLastConnectedBoard.mockResolvedValueOnce({
      serial: '555',
      configKey: 'kilter::1::1::wall-a-uuid',
    });
    const fakeAdapter = makeFakeAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );

    const { result, rerender } = renderHook((props) => useBoardBluetooth(props), {
      initialProps: { boardName: 'kilter', layoutId: 1, sizeId: 1, boardUuid: 'wall-b-uuid' },
    });

    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.reconnectSerialForCurrentBoard).toBeNull();

    // The wall it really was remembered for still gets the one-tap reconnect.
    await act(async () => {
      rerender({ boardName: 'kilter', layoutId: 1, sizeId: 1, boardUuid: 'wall-a-uuid' });
    });
    await waitFor(() => expect(result.current.reconnectSerialForCurrentBoard).toBe('555'));
  });
});

// At a gym with a Kilter and a MoonBoard the single remembered-board record
// flips on every walk between them. Each board keeps its own handle (#7076), so
// walking back reconnects instead of opening the picker.
describe('useBoardBluetooth per-board remembered devices (#7076)', () => {
  type BluetoothProps = Parameters<typeof useBoardBluetooth>[0];
  const kilterBoard: BluetoothProps = { boardName: 'kilter', layoutId: 1, sizeId: 1 };
  const moonBoard: BluetoothProps = { boardName: 'moonboard', layoutId: 1, sizeId: 1 };
  const kilterKey = 'kilter::1::1::';
  const moonKey = 'moonboard::1::1::';

  let requestAndConnect: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    resetReactNativePermissionHarness();
    mockBleManager.state.mockResolvedValue('PoweredOn');
    vi.mocked(parseSerialNumber).mockImplementation((name?: string) => name?.match(/#([^@]+)/)?.[1]);
    mockLastConnectedBoardStore.getStoredLastConnectedBoard.mockReset();
    mockLastConnectedBoardStore.getStoredLastConnectedBoard.mockResolvedValue(null);
    mockKnownBoardDevicesStore.getStoredKnownBoardDevices.mockReset();
    mockKnownBoardDevicesStore.getStoredKnownBoardDevices.mockResolvedValue([]);
    mockKnownBoardDevicesStore.setStoredKnownBoardDevices.mockReset();
    mockKnownBoardDevicesStore.setStoredKnownBoardDevices.mockResolvedValue(undefined);
    requestAndConnect = vi.fn();
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      makeFakeAdapter({ requestAndConnect }) as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
  });

  afterEach(() => {
    vi.mocked(parseSerialNumber).mockReset();
  });

  function renderBluetooth(initialProps: BluetoothProps) {
    return renderHook((props: BluetoothProps) => useBoardBluetooth(props), { initialProps });
  }

  function nextConnectionIsKilter(serial: string) {
    requestAndConnect.mockResolvedValueOnce({ deviceId: `kilter-${serial}`, deviceName: `Kilter Board#${serial}@3` });
  }

  function nextConnectionIsMoonBoard(deviceId: string) {
    requestAndConnect.mockResolvedValueOnce({ deviceId, deviceName: 'MoonBoard' });
  }

  it('reconnects to the first board after connecting to another one', async () => {
    const { result, rerender } = renderBluetooth(kilterBoard);

    nextConnectionIsKilter('AAA');
    await act(async () => {
      await result.current.connect();
    });
    expect(result.current.reconnectSerialForCurrentBoard).toBe('AAA');

    await act(async () => {
      rerender(moonBoard);
    });
    nextConnectionIsMoonBoard('moon-b');
    await act(async () => {
      await result.current.connect();
    });
    expect(result.current.reconnectDeviceIdForCurrentBoard).toBe('moon-b');

    // The single record now points at the MoonBoard; the Kilter still has its own.
    await act(async () => {
      rerender(kilterBoard);
    });
    expect(result.current.reconnectSerialForCurrentBoard).toBe('AAA');
    expect(result.current.reconnectDeviceIdForCurrentBoard).toBeNull();
    expect(result.current.hasRememberedDeviceForConfigKey(kilterKey)).toBe(true);
    expect(result.current.hasRememberedDeviceForConfigKey(moonKey)).toBe(true);
    expect(mockKnownBoardDevicesStore.setStoredKnownBoardDevices).toHaveBeenLastCalledWith([
      { configKey: moonKey, deviceId: 'moon-b' },
      { configKey: kilterKey, serial: 'AAA' },
    ]);
  });

  it("runs out only the hung-up board's handle, 10 minutes after the hang-up", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-02T10:00:00.000Z'));
    try {
      await hangUpTheKilterAndRunOutItsTenMinutes();
    } finally {
      vi.useRealTimers();
    }
  });

  async function hangUpTheKilterAndRunOutItsTenMinutes() {
    const { result, rerender } = renderBluetooth(kilterBoard);

    nextConnectionIsKilter('AAA');
    await act(async () => {
      await result.current.connect();
    });
    await act(async () => {
      rerender(moonBoard);
    });
    nextConnectionIsMoonBoard('moon-b');
    await act(async () => {
      await result.current.connect();
    });
    await act(async () => {
      rerender(kilterBoard);
    });
    nextConnectionIsKilter('AAA');
    await act(async () => {
      await result.current.connect(undefined, undefined, 'AAA');
    });
    expect(result.current.isConnected).toBe(true);

    await act(async () => {
      await result.current.disconnect();
    });

    // Kept for now, so a slip reconnects with one tap.
    expect(result.current.reconnectSerialForCurrentBoard).toBe('AAA');
    expect(result.current.hasRememberedDeviceForConfigKey(kilterKey)).toBe(true);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(HANG_UP_REMEMBER_MS);
    });

    expect(result.current.reconnectSerialForCurrentBoard).toBeNull();
    expect(result.current.hasRememberedDeviceForConfigKey(kilterKey)).toBe(false);
    expect(result.current.hasRememberedDeviceForConfigKey(moonKey)).toBe(true);
    expect(mockKnownBoardDevicesStore.setStoredKnownBoardDevices).toHaveBeenLastCalledWith([
      { configKey: moonKey, deviceId: 'moon-b' },
    ]);

    await act(async () => {
      rerender(moonBoard);
    });
    expect(result.current.reconnectDeviceIdForCurrentBoard).toBe('moon-b');
  }

  it('offers a board handle stored in an earlier session', async () => {
    mockKnownBoardDevicesStore.getStoredKnownBoardDevices.mockResolvedValueOnce([
      { configKey: moonKey, deviceId: 'moon-b' },
    ]);

    const { result } = renderBluetooth(moonBoard);

    await waitFor(() => expect(result.current.reconnectDeviceIdForCurrentBoard).toBe('moon-b'));
    expect(result.current.hasRememberedDeviceForConfigKey(moonKey)).toBe(true);
    expect(result.current.hasRememberedDeviceForConfigKey(kilterKey)).toBe(false);
  });

  it('keeps a connect made during the stored read and the stored handles for other boards', async () => {
    let resolveStored: (devices: Array<{ configKey: string; serial?: string; deviceId?: string }>) => void = () => {};
    mockKnownBoardDevicesStore.getStoredKnownBoardDevices.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveStored = resolve;
      }),
    );

    const { result, rerender } = renderBluetooth(kilterBoard);

    nextConnectionIsKilter('AAA');
    await act(async () => {
      await result.current.connect();
    });

    // The stored list still holds an older Kilter handle; the connect wins.
    await act(async () => {
      resolveStored([
        { configKey: kilterKey, serial: 'OLD' },
        { configKey: moonKey, deviceId: 'moon-b' },
      ]);
      await Promise.resolve();
    });

    expect(result.current.reconnectSerialForCurrentBoard).toBe('AAA');
    expect(result.current.hasRememberedDeviceForConfigKey(moonKey)).toBe(true);
    expect(mockKnownBoardDevicesStore.setStoredKnownBoardDevices).toHaveBeenLastCalledWith([
      { configKey: kilterKey, serial: 'AAA' },
      { configKey: moonKey, deviceId: 'moon-b' },
    ]);

    await act(async () => {
      rerender(moonBoard);
    });
    expect(result.current.reconnectDeviceIdForCurrentBoard).toBe('moon-b');
  });

  it('keeps a board forgotten before the stored read lands forgotten', async () => {
    let resolveStored: (devices: Array<{ configKey: string; serial?: string; deviceId?: string }>) => void = () => {};
    mockKnownBoardDevicesStore.getStoredKnownBoardDevices.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveStored = resolve;
      }),
    );

    // A wrong-box connect: its hang-up forgets at once.
    const { result } = renderBluetooth({ ...kilterBoard, getConnectedViaMismatchOverride: () => true });
    nextConnectionIsKilter('AAA');
    await act(async () => {
      await result.current.connect();
    });
    // Let go of it before the per-board list has even been read.
    await act(async () => {
      await result.current.disconnect();
    });

    await act(async () => {
      resolveStored([
        { configKey: kilterKey, serial: 'AAA' },
        { configKey: moonKey, deviceId: 'moon-b' },
      ]);
      await Promise.resolve();
    });

    expect(result.current.reconnectSerialForCurrentBoard).toBeNull();
    expect(result.current.hasRememberedDeviceForConfigKey(kilterKey)).toBe(false);
    expect(result.current.hasRememberedDeviceForConfigKey(moonKey)).toBe(true);
  });

  it('keeps every board forgotten by a sign-out during the stored read', async () => {
    let resolveStored: (devices: Array<{ configKey: string; serial?: string; deviceId?: string }>) => void = () => {};
    mockKnownBoardDevicesStore.getStoredKnownBoardDevices.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveStored = resolve;
      }),
    );

    const { result, rerender } = renderBluetooth(kilterBoard);
    nextConnectionIsKilter('AAA');
    await act(async () => {
      await result.current.connect();
    });
    await act(async () => {
      await forgetRememberedBoardsOnSignOut();
    });

    await act(async () => {
      resolveStored([
        { configKey: kilterKey, serial: 'AAA' },
        { configKey: moonKey, deviceId: 'moon-b' },
      ]);
      await Promise.resolve();
    });

    expect(result.current.reconnectSerialForCurrentBoard).toBeNull();
    expect(result.current.hasRememberedDeviceForConfigKey(kilterKey)).toBe(false);
    expect(result.current.hasRememberedDeviceForConfigKey(moonKey)).toBe(false);
    await act(async () => {
      rerender(moonBoard);
    });
    expect(result.current.reconnectDeviceIdForCurrentBoard).toBeNull();
  });
});

// connect() writes initialFrames before declaring success. That write can take
// the link with it. These tests pin the boundary: a lost link fails the connect,
// while a write the board merely refused does not.
//
// Which side of that boundary a test lands on is decided by the rejection
// message, via isDisconnectionError (@boardsesh/ble-protocol/connection-error):
// 'Not connected' matches its "definite drop" pattern and tears the connection
// down; 'GATT write failed' does not and leaves the link alive. Deliberately not
// re-derived in the test bodies — asserting against a locally rebuilt predicate
// is the tautology this repo has already shipped once. If a change to
// isDisconnectionError ever collapsed those two messages to the same verdict,
// the pair below would start agreeing and this comment is the breadcrumb.
describe('useBoardBluetooth connect() initial frame write (#3875)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetReactNativePermissionHarness();
    mockBleManager.state.mockResolvedValue('PoweredOn');
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function mockAuroraSendable() {
    mockGetLedPlacements.mockReturnValue({ 100: 7, 999: 8 });
    mockGetAuroraBluetoothPacket.mockReturnValue({
      packet: new Uint8Array([0x01]),
      skippedPositionCount: 0,
      skippedRoleCount: 0,
      totalPlacements: 1,
    });
  }

  it.each([false, true])('fails the connect when the initial write kills the link (browser: %s)', async (browser) => {
    const showGuidance = vi.fn().mockResolvedValue(undefined);
    if (browser) {
      browserGuidance.show = showGuidance;
      permissionStatusOverride.status = 'granted';
    }
    // The write rejects with a disconnection signature, so sendFramesToBoard tears
    // the connection down. connect() used to sail past that and light the
    // lightbulb over a null adapter: every later send then early-returned with
    // skipReason 'no_adapter' and the wall stayed dark until the climber toggled
    // the connection off and back on.
    const attemptEvidence = {
      scan: {
        version: 1 as const,
        scanId: 'initial-write-scan',
        source: 'test',
        devices: [],
        complete: true,
        droppedCount: 0,
        capability: 'supported' as const,
      },
      selectedDeviceId: 'controller-before-drop',
    };
    let evidenceAvailable = true;
    const fakeAdapter = {
      ...makeFakeAdapter({ write: vi.fn().mockRejectedValue(new Error('Not connected')) }),
      getControllerEvidence: () => (evidenceAvailable ? attemptEvidence : undefined),
      disconnect: vi.fn(async () => {
        evidenceAvailable = false;
      }),
    };
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockAuroraSendable();
    const onConnectSuccess = vi.fn();

    const { result } = renderHook(() =>
      useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1, onConnectSuccess }),
    );

    let connected: boolean | undefined;
    await act(async () => {
      connected = await result.current.connect('p100r12');
    });

    expect(connected).toBe(false);
    expect(result.current.isConnected).toBe(false);
    expect(onConnectSuccess).not.toHaveBeenCalled();
    expect(mockTrack.mock.calls.find(([name]) => name === 'Bluetooth Connection Success')).toBeUndefined();
    const failure = mockTrack.mock.calls.find(([name]) => name === 'Bluetooth Connection Failed');
    expect(failure?.[1]).toMatchObject({ boardName: 'kilter', failureReason: 'dropped_after_connect' });
    expect(JSON.parse(failure?.[1].bleEvidence)).toMatchObject(attemptEvidence);
    expect(mockTrack.mock.calls.filter(([event]) => event === 'Bluetooth Connection Failed')).toHaveLength(1);
    if (browser) {
      expect(showGuidance).toHaveBeenCalledExactlyOnceWith('kilter', {
        category: 'connect_failed',
        afterBoardSwitch: false,
      });
      expect(mockBluetoothAlert.alert).not.toHaveBeenCalled();
    } else {
      expect(Alert.alert).toHaveBeenCalledWith('ble.connectionFailedTitle', 'bluetooth.connectFailed');
    }
    expect(fakeAdapter.disconnect).toHaveBeenCalled();
  });

  it('fails the connect when a drop event lands during the initial write (#3875)', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-01T00:00:00.000Z'));
    // The write itself RESOLVES — the adapter's own disconnect event fires while
    // it is in flight. sendFramesToBoard therefore returns true, so the return
    // value cannot see this at all; only the adapter identity can. If this test
    // is the only failing one, someone replaced the identity check with a check
    // on sendFramesToBoard's boolean.
    let dropLink: (() => void) | undefined;
    const fakeAdapter = {
      ...makeFakeAdapter(),
      onDisconnect: vi.fn((handler: (info?: { source: string }) => void) => {
        dropLink = () => handler({ source: 'adapter-event' });
        return () => {};
      }),
      write: vi.fn(async () => {
        vi.setSystemTime(new Date('2026-08-01T00:00:02.600Z'));
        dropLink?.();
      }),
    };
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockAuroraSendable();

    const onConnectionEnded = vi.fn();
    const { result } = renderHook(() =>
      useBoardBluetooth({
        boardName: 'kilter',
        layoutId: 1,
        sizeId: 1,
        setIds: '1,20',
        analyticsBoardId: 99,
        analyticsInSession: true,
        onConnectionEnded,
      }),
    );

    let connected: boolean | undefined;
    await act(async () => {
      connected = await result.current.connect('p100r12');
    });

    expect(connected).toBe(false);
    expect(result.current.isConnected).toBe(false);
    expect(mockTrack.mock.calls.find(([name]) => name === 'Bluetooth Connection Success')).toBeUndefined();
    // Asserted here too, not just in the test above: this is the arm the boolean
    // return value cannot reach, so it needs its own proof that the climber is
    // told and the failure is recorded.
    expect(Alert.alert).toHaveBeenCalledWith('ble.connectionFailedTitle', 'bluetooth.connectFailed');
    const failure = mockTrack.mock.calls.find(([name]) => name === 'Bluetooth Connection Failed');
    expect(failure?.[1]).toMatchObject({ failureReason: 'dropped_after_connect' });
    // clearConnectionAfterDrop disposes the adapter on BOTH of its callers, not
    // just the write-failure one — the adapter self-cleans after firing its own
    // event, but the explicit disconnect is what stops a half-alive native link
    // and the onDeviceDisconnected subscription leaking.
    expect(fakeAdapter.disconnect).toHaveBeenCalled();
    expect(onConnectionEnded).toHaveBeenCalledOnce();
    expect(onConnectionEnded).toHaveBeenCalledWith({
      reason: 'unexpected',
      disconnectTrigger: 'link_drop',
      connectionDurationSec: 3,
      boardName: 'kilter',
      layoutId: 1,
      sizeId: 1,
      setIds: '1,20',
      inSession: true,
      disconnectInfo: { source: 'adapter-event' },
    });

    // The adapter may deliver the same native drop again after explicit cleanup;
    // the generation has already been consumed.
    await act(async () => {
      dropLink?.();
    });
    expect(onConnectionEnded).toHaveBeenCalledTimes(1);
  });

  it('still connects when the initial climb is incompatible with the board (#3875)', async () => {
    // Every placement skipped → sendFramesToBoard returns false, but the GATT
    // link is untouched. Failing the connect here (the fix the issue asked for)
    // would strand a live adapter behind a dark lightbulb and raise a bogus
    // "couldn't connect" on a board that is connected.
    const fakeAdapter = makeFakeAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockGetLedPlacements.mockReturnValue({ 100: 7 });
    mockGetAuroraBluetoothPacket.mockReturnValue({
      packet: new Uint8Array([]),
      skippedPositionCount: 3,
      skippedRoleCount: 1,
      totalPlacements: 4,
    });

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    let connected: boolean | undefined;
    await act(async () => {
      connected = await result.current.connect('p100r12');
    });

    expect(connected).toBe(true);
    expect(result.current.isConnected).toBe(true);
    expect(mockTrack.mock.calls.find(([name]) => name === 'Bluetooth Connection Success')).toBeDefined();
  });

  it('still connects when the initial write fails on a live link (#3875)', async () => {
    // The far more common flavour: an ordinary write rejection (write_failed /
    // write_timeout / characteristic_unavailable) that isDisconnectionError does
    // not match. The link is alive, so the connect stands.
    const fakeAdapter = makeFakeAdapter({
      write: vi.fn().mockRejectedValue(new Error('GATT write failed')),
    });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockAuroraSendable();

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    let connected: boolean | undefined;
    await act(async () => {
      connected = await result.current.connect('p100r12');
    });

    expect(connected).toBe(true);
    expect(result.current.isConnected).toBe(true);
    expect(mockTrack.mock.calls.find(([name]) => name === 'Bluetooth Connection Success')).toBeDefined();
  });

  it('attributes the initial write to sendSource "connect" (#3875)', async () => {
    // Makes the connect-time send separable in PostHog. Before this, telling a
    // connect-time failure from a mid-session one meant joining on a
    // sub-10ms gap against Bluetooth Connection Success.
    const fakeAdapter = makeFakeAdapter({
      write: vi.fn().mockRejectedValue(new Error('GATT write failed')),
    });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockAuroraSendable();

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    await act(async () => {
      await result.current.connect('p100r12');
    });

    const sendFailure = mockTrack.mock.calls.find(([name]) => name === 'Climb Sent to Board Failure');
    expect(sendFailure?.[1]).toMatchObject({ sendSource: 'connect' });
  });

  it('leaves the AutoSender dedup unseeded when the initial write failed (#3875)', async () => {
    // The seed tells the AutoSender "these frames are already on the wall".
    // Seeding it after a write that never landed made the AutoSender skip the
    // write (connected board, dark wall) and fire onWallConfirmed anyway, so the
    // party feed reported a climb as lit on a dark wall. The link is alive here,
    // so the connect itself must still succeed.
    const fakeAdapter = makeFakeAdapter({
      write: vi.fn().mockRejectedValue(new Error('GATT write failed')),
    });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockAuroraSendable();

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    await act(async () => {
      await result.current.connect('p100r12');
    });

    expect(result.current.isConnected).toBe(true);
    expect(result.current.connectInitialSendRef.current).toBeNull();
  });

  it('seeds the AutoSender dedup when the initial write landed (#3875)', async () => {
    // The mutation guard for the test above: clearing the seed unconditionally
    // would pass it while reintroducing the doubled connect haptic and the
    // redundant full-frame re-write the seed exists to prevent.
    const fakeAdapter = makeFakeAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockAuroraSendable();

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    await act(async () => {
      await result.current.connect('p100r12');
    });

    expect(result.current.connectInitialSendRef.current).toEqual({
      frames: 'p100r12',
      mirrored: false,
      colorSignature: expect.any(String),
      encodingSignature: 'default',
    });
  });

  it('clears a stale dedup seed when connecting without initial frames (#3875)', async () => {
    const fakeAdapter = makeFakeAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockAuroraSendable();

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    await act(async () => {
      await result.current.connect('p100r12');
    });
    expect(result.current.connectInitialSendRef.current).not.toBeNull();

    await act(async () => {
      await result.current.connect();
    });
    expect(result.current.connectInitialSendRef.current).toBeNull();
  });

  it('drops the dedup seed when the link drops (#4413)', async () => {
    // A seed left behind by a dropped link would let the next link's first
    // drain record the climb as already lit on a wall this app never wrote to.
    let dropLink: (() => void) | null = null;
    const fakeAdapter = {
      ...makeFakeAdapter(),
      onDisconnect: vi.fn((callback: () => void) => {
        dropLink = callback;
        return () => {};
      }),
    };
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockAuroraSendable();

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    await act(async () => {
      await result.current.connect('p100r12');
    });
    expect(result.current.connectInitialSendRef.current).not.toBeNull();
    expect(dropLink).not.toBeNull();

    await act(async () => {
      dropLink?.();
    });

    expect(result.current.isConnected).toBe(false);
    expect(result.current.connectInitialSendRef.current).toBeNull();
  });

  it('drops the dedup seed on a deliberate disconnect (#4413)', async () => {
    const fakeAdapter = makeFakeAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockAuroraSendable();

    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    await act(async () => {
      await result.current.connect('p100r12');
    });
    expect(result.current.connectInitialSendRef.current).not.toBeNull();

    await act(async () => {
      await result.current.disconnect();
    });

    expect(result.current.connectInitialSendRef.current).toBeNull();
  });

  it('fails the connect when the board config switches during the initial write (#3875)', async () => {
    // The guard for commit 1 (connectedConfigIdentityRef assigned when the link opens
    // rather than after the initial send). That move is what makes this path
    // reachable at all: the config-switch effect early-returns while the ref is
    // null, so before it, a board switch landing inside the awaited write left
    // the stale connection up. Now the effect tears it down and the identity
    // bail below stops connect() lighting the lightbulb over a dead adapter.
    //
    // The alert asserted here is deliberately the generic "move closer" copy,
    // which does NOT describe what happened — the climber navigated away, the
    // link did not drop. That wart is accepted (see the comment beside the bail);
    // this assertion pins it so a future distinct bail reason updates the test on
    // purpose instead of silently changing what the climber is told.
    let releaseWrite: (() => void) | undefined;
    let writeReached: (() => void) | undefined;
    const writeGate = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    const writeStarted = new Promise<void>((resolve) => {
      writeReached = resolve;
    });
    const fakeAdapter = makeFakeAdapter({
      write: vi.fn(async () => {
        writeReached?.();
        await writeGate;
      }),
    });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockAuroraSendable();

    const { result, rerender } = renderHook((props) => useBoardBluetooth(props), {
      initialProps: { boardName: 'kilter', layoutId: 1, sizeId: 1 },
    });

    // Park connect() on the initial write. Only then is adapterRef (and, thanks
    // to commit 1, connectedConfigIdentityRef) set, which is what stops the
    // config-switch effect early-returning and makes this test non-vacuous.
    let pending: Promise<boolean> | undefined;
    await act(async () => {
      pending = result.current.connect('p100r12');
      await writeStarted;
    });

    // The switch needs its own act: effects queued by rerender only flush when
    // the act scope exits, so doing this inside the block above would release the
    // write before the teardown had run.
    await act(async () => {
      rerender({ boardName: 'kilter', layoutId: 2, sizeId: 1 });
    });
    expect(fakeAdapter.disconnect).toHaveBeenCalled();

    let connected: boolean | undefined;
    await act(async () => {
      releaseWrite?.();
      connected = await pending;
    });

    expect(connected).toBe(false);
    expect(result.current.isConnected).toBe(false);
    expect(mockTrack.mock.calls.find(([name]) => name === 'Bluetooth Connection Success')).toBeUndefined();
    expect(Alert.alert).toHaveBeenCalledWith('ble.connectionFailedTitle', 'bluetooth.connectFailed');
    const failure = mockTrack.mock.calls.find(([name]) => name === 'Bluetooth Connection Failed');
    expect(failure?.[1]).toMatchObject({ failureReason: 'dropped_after_connect' });
    // The switched-away connection must not leave a seed behind for the new
    // board's AutoSender to inherit.
    expect(result.current.connectInitialSendRef.current).toBeNull();
  });
});

describe('useBoardBluetooth Android failed connections', () => {
  const authenticationDisconnect: BleDisconnectInfo = {
    source: 'ble-plx',
    bleErrorCode: 201,
    androidErrorCode: 5,
  };
  const genericGattDisconnect: BleDisconnectInfo = {
    source: 'ble-plx',
    bleErrorCode: 201,
    androidErrorCode: 257,
  };
  const failureCases = [
    {
      label: 'authentication',
      disconnectInfo: authenticationDisconnect,
      notice: { title: 'ble.authenticationFailedTitle', body: 'ble.authenticationFailedBody' },
    },
    {
      label: 'ambiguous GATT status257',
      disconnectInfo: genericGattDisconnect,
      notice: null,
    },
  ];

  function expectFailureNotice(notice: { title: string; body: string } | null) {
    if (notice) {
      expect(mockBluetoothAlert.alert).toHaveBeenCalledExactlyOnceWith(notice.title, notice.body);
    } else {
      expect(mockBluetoothAlert.alert).not.toHaveBeenCalled();
    }
  }

  beforeEach(() => {
    vi.clearAllMocks();
    resetReactNativePermissionHarness();
    mockBleManager.state.mockResolvedValue('PoweredOn');
    mockParseSerialNumber.mockReturnValue(null);
    vi.mocked(getNativeBleConnectedDevice).mockResolvedValue(null);
    mockGetMoonboardBluetoothPacket.mockReturnValue({
      packet: new Uint8Array([0x01]),
      skippedRoleCount: 0,
      skippedPositionCount: 0,
      totalPlacements: 1,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.mocked(getNativeBleConnectedDevice).mockResolvedValue(null);
  });

  function installMoonboardAdapter() {
    const disconnectCallbacks: Array<(info?: BleDisconnectInfo) => void> = [];
    const adapter = {
      ...makeFakeAdapter({
        requestAndConnect: vi.fn().mockResolvedValue({ deviceId: 'moon-device', deviceName: 'MoonBoard' }),
      }),
      onDisconnect: vi.fn((callback: (info?: BleDisconnectInfo) => void) => {
        disconnectCallbacks.push(callback);
        return () => {};
      }),
      getLastWriteDiagnostics: vi.fn<() => Promise<BleWriteDiagnostics | null>>().mockResolvedValue(null),
    };
    vi.mocked(createBluetoothAdapter).mockReturnValue(adapter as unknown as ReturnType<typeof createBluetoothAdapter>);
    return { adapter, disconnectCallbacks };
  }

  it.each(failureCases)(
    'keeps $label feedback bounded after a quick drop and preserves reconnect memory',
    async (failureNotice) => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-11-20T07:51:00.000Z'));
      const { adapter, disconnectCallbacks } = installMoonboardAdapter();
      const onConnectionEnded = vi.fn();
      const { result } = renderHook(() =>
        useBoardBluetooth({ boardName: 'moonboard', layoutId: 3, sizeId: 1, onConnectionEnded }),
      );
      await act(async () => {
        expect(await result.current.connect()).toBe(true);
      });
      expect(result.current.isConnected).toBe(true);

      act(() => {
        vi.advanceTimersByTime(60);
        disconnectCallbacks[0](failureNotice.disconnectInfo);
        disconnectCallbacks[0](failureNotice.disconnectInfo);
      });
      expect(result.current.isConnected).toBe(false);
      expectFailureNotice(failureNotice.notice);
      expect(onConnectionEnded).toHaveBeenCalledOnce();
      expect(onConnectionEnded).toHaveBeenCalledWith(
        expect.objectContaining({ disconnectInfo: failureNotice.disconnectInfo }),
      );
      expect(result.current.reconnectDeviceIdForCurrentBoard).toBe('moon-device');

      await act(async () => {
        expect(
          await result.current.connect(
            undefined,
            undefined,
            undefined,
            result.current.reconnectDeviceIdForCurrentBoard ?? undefined,
          ),
        ).toBe(true);
      });
      expect(adapter.requestAndConnect).toHaveBeenLastCalledWith(undefined, 'moon-device');
      act(() => disconnectCallbacks[0](failureNotice.disconnectInfo));
      expect(result.current.isConnected).toBe(true);
      expectFailureNotice(failureNotice.notice);
      expect(onConnectionEnded).toHaveBeenCalledOnce();
    },
  );

  it.each(failureCases)(
    'keeps the single connect-failure notice when $label happens during the initial write',
    async (failureNotice) => {
      const { adapter, disconnectCallbacks } = installMoonboardAdapter();
      adapter.write = vi.fn(async () => disconnectCallbacks[0](failureNotice.disconnectInfo));
      const onConnectionEnded = vi.fn();
      const { result } = renderHook(() =>
        useBoardBluetooth({ boardName: 'moonboard', layoutId: 3, sizeId: 1, onConnectionEnded }),
      );
      await act(async () => {
        expect(await result.current.connect('p100r12')).toBe(false);
      });
      expect(result.current.isConnected).toBe(false);
      expect(mockBluetoothAlert.alert).toHaveBeenCalledExactlyOnceWith(
        'ble.connectionFailedTitle',
        'bluetooth.connectFailed',
      );
      expect(onConnectionEnded).toHaveBeenCalledOnce();
      expect(mockTrack.mock.calls.filter(([name]) => name === 'Bluetooth Connection Success')).toHaveLength(0);
    },
  );

  it.each(failureCases)(
    'does not report success when $label happens while diagnostics are pending',
    async (failureNotice) => {
      const { disconnectCallbacks } = installMoonboardAdapter();
      const onConnectSuccess = vi.fn();
      const { result } = renderHook(() =>
        useBoardBluetooth({ boardName: 'moonboard', layoutId: 3, sizeId: 1, onConnectSuccess }),
      );
      let resolveDiagnostics!: (snapshot: null) => void;
      const diagnostics = new Promise<null>((resolve) => {
        resolveDiagnostics = resolve;
      });
      vi.mocked(getNativeBleConnectedDevice).mockReturnValueOnce(diagnostics);
      let connectResult!: Promise<boolean>;
      act(() => {
        connectResult = result.current.connect();
      });
      await waitFor(() => expect(onConnectSuccess).toHaveBeenCalledOnce());
      act(() => disconnectCallbacks[0](failureNotice.disconnectInfo));
      await act(async () => {
        resolveDiagnostics(null);
        expect(await connectResult).toBe(false);
      });
      expect(result.current.isConnected).toBe(false);
      expectFailureNotice(failureNotice.notice);
      expect(mockTrack.mock.calls.filter(([name]) => name === 'Bluetooth Connection Success')).toHaveLength(0);
    },
  );

  it.each([
    { errorCode: 201, androidErrorCode: 5, attErrorCode: undefined, notice: failureCases[0].notice },
    { errorCode: 201, androidErrorCode: 257, attErrorCode: undefined, notice: failureCases[1].notice },
    { errorCode: 401, androidErrorCode: undefined, attErrorCode: 5, notice: null },
  ])('retains separate native error domains when write failure wins: $errorCode', async (nativeCodes) => {
    const { adapter, disconnectCallbacks } = installMoonboardAdapter();
    const nativeError = Object.assign(new Error('Native device address must not enter analytics'), {
      name: 'BleError',
      errorCode: nativeCodes.errorCode,
      androidErrorCode: nativeCodes.androidErrorCode,
      attErrorCode: nativeCodes.attErrorCode,
    });
    adapter.write = vi.fn().mockRejectedValue(new BleWriteDisconnectedError(nativeError));
    const onConnectionEnded = vi.fn();
    const { result } = renderHook(() =>
      useBoardBluetooth({ boardName: 'moonboard', layoutId: 3, sizeId: 1, onConnectionEnded }),
    );
    await act(async () => {
      await result.current.connect();
      expect(await result.current.sendFramesToBoard('p100r12')).toBe(false);
    });
    expect(result.current.isConnected).toBe(false);
    const failure = mockTrack.mock.calls.find(([name]) => name === 'Climb Sent to Board Failure')?.[1];
    expect(failure).toMatchObject({ bleErrorCode: nativeCodes.errorCode });
    if (nativeCodes.androidErrorCode !== undefined) {
      expect(failure).toMatchObject({ androidErrorCode: nativeCodes.androidErrorCode });
      expect(failure).not.toHaveProperty('attErrorCode');
      expect(mockTrack.mock.calls.filter(([name]) => name === 'Bluetooth Connection Stolen')).toHaveLength(0);
    } else {
      expect(failure).toMatchObject({ attErrorCode: 5 });
      expect(failure).not.toHaveProperty('androidErrorCode');
    }
    expectFailureNotice(nativeCodes.notice);
    expect(JSON.stringify(failure)).not.toContain('Native device address');
    expect(onConnectionEnded).toHaveBeenCalledOnce();
    expect(onConnectionEnded).toHaveBeenCalledWith(
      expect.objectContaining({
        disconnectInfo: expect.objectContaining({ source: 'write-failure', bleErrorCode: nativeCodes.errorCode }),
      }),
    );
    act(() => disconnectCallbacks[0](authenticationDisconnect));
    expect(onConnectionEnded).toHaveBeenCalledOnce();
    expect(mockBluetoothAlert.alert).toHaveBeenCalledTimes(nativeCodes.notice ? 1 : 0);
  });

  it.each(failureCases)(
    'keeps the native $label verdict when an older write awaits diagnostics',
    async (failureNotice) => {
      const { adapter, disconnectCallbacks } = installMoonboardAdapter();
      const nativeWriteError = Object.assign(new Error('Write failed'), {
        name: 'BleError',
        errorCode: 401,
        attErrorCode: 5,
      });
      adapter.write = vi.fn().mockRejectedValue(new BleWriteDisconnectedError(nativeWriteError));
      let resolveDiagnostics!: (snapshot: null) => void;
      adapter.getLastWriteDiagnostics.mockReturnValueOnce(
        new Promise((resolve) => {
          resolveDiagnostics = resolve;
        }),
      );
      const onConnectionEnded = vi.fn();
      const { result } = renderHook(() =>
        useBoardBluetooth({ boardName: 'moonboard', layoutId: 3, sizeId: 1, onConnectionEnded }),
      );
      await act(async () => {
        await result.current.connect();
      });
      let sendResult!: ReturnType<typeof result.current.sendFramesToBoard>;
      act(() => {
        sendResult = result.current.sendFramesToBoard('p100r12');
      });
      await waitFor(() => expect(adapter.getLastWriteDiagnostics).toHaveBeenCalledOnce());
      act(() => disconnectCallbacks[0](failureNotice.disconnectInfo));
      await act(async () => {
        resolveDiagnostics(null);
        expect(await sendResult).toBeUndefined();
      });

      expect(result.current.isConnected).toBe(false);
      expect(onConnectionEnded).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ disconnectInfo: failureNotice.disconnectInfo }),
      );
      expectFailureNotice(failureNotice.notice);
      expect(mockTrack.mock.calls.filter(([name]) => name === 'Bluetooth Connection Stolen')).toHaveLength(0);
      expect(mockTrack.mock.calls.filter(([name]) => name === 'Climb Sent to Board Failure')).toHaveLength(0);
      expect(reportHandledError).not.toHaveBeenCalled();
    },
  );

  it('does not show a connection-failure notice after a deliberate disconnect', async () => {
    const { disconnectCallbacks } = installMoonboardAdapter();
    const onConnectionEnded = vi.fn();
    const { result } = renderHook(() =>
      useBoardBluetooth({ boardName: 'moonboard', layoutId: 3, sizeId: 1, onConnectionEnded }),
    );
    await act(async () => {
      await result.current.connect();
      await result.current.disconnect();
    });
    act(() => disconnectCallbacks[0](genericGattDisconnect));
    expect(result.current.isConnected).toBe(false);
    expect(mockBluetoothAlert.alert).not.toHaveBeenCalled();
    expect(onConnectionEnded).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ reason: 'user', disconnectTrigger: 'explicit_user' }),
    );
  });

  it.each(['callback', 'write'] as const)(
    'keeps known peer status19 handling unchanged when %s arrives first',
    async (firstFailure) => {
      const { adapter, disconnectCallbacks } = installMoonboardAdapter();
      const peerDisconnect: BleDisconnectInfo = { source: 'ble-plx', bleErrorCode: 201, androidErrorCode: 19 };
      adapter.write = vi.fn().mockRejectedValue(
        new BleWriteDisconnectedError(
          Object.assign(new Error('Peer disconnected'), {
            name: 'BleError',
            errorCode: 201,
            androidErrorCode: 19,
          }),
        ),
      );
      const onConnectionEnded = vi.fn();
      const { result } = renderHook(() =>
        useBoardBluetooth({ boardName: 'moonboard', layoutId: 3, sizeId: 1, onConnectionEnded }),
      );
      await act(async () => {
        await result.current.connect();
      });
      if (firstFailure === 'callback') {
        act(() => disconnectCallbacks[0](peerDisconnect));
      } else {
        await act(async () => {
          expect(await result.current.sendFramesToBoard('p100r12')).toBe(false);
        });
      }
      expect(result.current.isConnected).toBe(false);
      expect(mockBluetoothAlert.alert).not.toHaveBeenCalled();
      expect(onConnectionEnded).toHaveBeenCalledOnce();
      expect(mockTrack.mock.calls.filter(([name]) => name === 'Bluetooth Connection Stolen')).toHaveLength(
        firstFailure === 'write' ? 1 : 0,
      );
    },
  );

  it('does not add an old write failure to a replacement connection while diagnostics are pending', async () => {
    const { adapter } = installMoonboardAdapter();
    adapter.write = vi.fn().mockRejectedValue(new Error('Write failed'));
    let resolveDiagnostics!: (snapshot: null) => void;
    adapter.getLastWriteDiagnostics.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveDiagnostics = resolve;
      }),
    );
    const onConnectionEnded = vi.fn();
    const { result } = renderHook(() =>
      useBoardBluetooth({ boardName: 'moonboard', layoutId: 3, sizeId: 1, onConnectionEnded }),
    );
    await act(async () => {
      await result.current.connect();
    });
    let oldSendResult!: ReturnType<typeof result.current.sendFramesToBoard>;
    act(() => {
      oldSendResult = result.current.sendFramesToBoard('p100r12');
    });
    await waitFor(() => expect(adapter.getLastWriteDiagnostics).toHaveBeenCalledOnce());
    // Reuse the adapter object so the generation check must distinguish links.
    await act(async () => {
      expect(await result.current.connect()).toBe(true);
    });
    await act(async () => {
      resolveDiagnostics(null);
      expect(await oldSendResult).toBeUndefined();
    });
    expect(mockTrack.mock.calls.filter(([name]) => name === 'Climb Sent to Board Failure')).toHaveLength(0);
    expect(reportHandledError).not.toHaveBeenCalled();

    await act(async () => {
      expect(await result.current.sendFramesToBoard('p100r12')).toBe(false);
    });
    // A live MoonBoard survives its first ambiguous write failure. A stale
    // increment would count this as its second failure and drop the new link.
    expect(result.current.isConnected).toBe(true);
    expect(onConnectionEnded).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ reason: 'user', disconnectTrigger: 'connection_replacement' }),
    );
    expect(mockBluetoothAlert.alert).not.toHaveBeenCalled();
    expect(mockTrack.mock.calls.filter(([name]) => name === 'Bluetooth Connection Stolen')).toHaveLength(0);
  });
});

describe('convertToMirroredFramesString', () => {
  it('correctly maps hold IDs to mirrored IDs', () => {
    const holdsData: HoldPlacement[] = [makePlacement(100, 200), makePlacement(101, 201)];

    const frames = 'p100r12p101r14';
    const result = convertToMirroredFramesString(frames, holdsData);

    expect(result).toBe('p200r12p201r14');
  });

  it('handles a single hold', () => {
    const holdsData: HoldPlacement[] = [makePlacement(42, 84)];

    const frames = 'p42r5';
    const result = convertToMirroredFramesString(frames, holdsData);

    expect(result).toBe('p84r5');
  });

  it('maps a hold whose mirroredHoldId is 0 (Woods hold ids are 0-indexed)', () => {
    const holdsData: HoldPlacement[] = [makePlacement(10, 0)];

    expect(convertToMirroredFramesString('p10r4', holdsData)).toBe('p0r4');
  });

  it('handles multiple holds with different state codes', () => {
    const holdsData: HoldPlacement[] = [makePlacement(1, 10), makePlacement(2, 20), makePlacement(3, 30)];

    const frames = 'p1r1p2r2p3r3';
    const result = convertToMirroredFramesString(frames, holdsData);

    expect(result).toBe('p10r1p20r2p30r3');
  });

  it('handles empty frames string', () => {
    const holdsData: HoldPlacement[] = [makePlacement(1, 10)];

    const frames = '';
    const result = convertToMirroredFramesString(frames, holdsData);

    expect(result).toBe('');
  });

  it('throws when mirroredHoldId is undefined for a hold', () => {
    // Hold 42 has no mirrored ID (null)
    const holdsData: HoldPlacement[] = [makePlacement(42, null)];

    const frames = 'p42r5';

    expect(() => convertToMirroredFramesString(frames, holdsData)).toThrow(
      'Mirrored hold ID is not defined for hold ID 42.',
    );
  });

  it('throws when hold ID is not present in holdsData at all', () => {
    // holdsData is empty — no mapping exists for hold 99
    const holdsData: HoldPlacement[] = [];

    const frames = 'p99r7';

    expect(() => convertToMirroredFramesString(frames, holdsData)).toThrow(
      'Mirrored hold ID is not defined for hold ID 99.',
    );
  });

  it('preserves state codes exactly', () => {
    const holdsData: HoldPlacement[] = [makePlacement(500, 600)];

    const frames = 'p500r255';
    const result = convertToMirroredFramesString(frames, holdsData);

    expect(result).toBe('p600r255');
  });

  it('uses only holds with mirroredHoldId set in the map', () => {
    // Two holds: one with mirror, one without. Only the one with mirror is in frames.
    const holdsData: HoldPlacement[] = [
      makePlacement(10, 20),
      makePlacement(30, null), // no mirror
    ];

    // Only hold 10 is in frames, which has a valid mirror
    const frames = 'p10r1';
    const result = convertToMirroredFramesString(frames, holdsData);

    expect(result).toBe('p20r1');
  });
});

// ── dispatchMoonboardPacket ─────────────────────────────────────────────────

describe('dispatchMoonboardPacket', () => {
  beforeEach(() => {
    mockGetMoonboardBluetoothPacket.mockReset();
  });

  it('calls write() with the packet bytes, not the full packet object', async () => {
    const fakePacket = new Uint8Array([0x01, 0x02, 0x03]);
    mockGetMoonboardBluetoothPacket.mockReturnValue({
      packet: fakePacket,
      totalPlacements: 2,
      skippedRoleCount: 0,
      skippedPositionCount: 0,
      isClear: false,
    });
    const write = vi.fn().mockResolvedValue(undefined);

    await dispatchMoonboardPacket('p1r12p2r14', write);

    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith(fakePacket, undefined);
    // Confirm the full object was NOT passed (catches the `.packet` omission regression)
    expect(write).not.toHaveBeenCalledWith({ packet: fakePacket }, undefined);
  });

  it('returns true on success', async () => {
    mockGetMoonboardBluetoothPacket.mockReturnValue({
      packet: new Uint8Array([0x00]),
      totalPlacements: 1,
      skippedRoleCount: 0,
      skippedPositionCount: 0,
      isClear: false,
    });
    const write = vi.fn().mockResolvedValue(undefined);

    const result = await dispatchMoonboardPacket('p1r12', write);

    expect(result).toBe(true);
  });

  it('writes the deliberate clear-all `l##` packet and returns true for empty frames (#3420)', async () => {
    // getMoonboardBluetoothPacket('') returns the clear-all packet with
    // totalPlacements 0, so the all-skipped guard never trips and the clear is
    // written — MoonBoard's deliberate clear path (web parity).
    const clearPacket = new TextEncoder().encode('l##');
    mockGetMoonboardBluetoothPacket.mockReturnValue({
      packet: clearPacket,
      totalPlacements: 0,
      skippedRoleCount: 0,
      skippedPositionCount: 0,
      isClear: true,
    });
    const write = vi.fn().mockResolvedValue(undefined);

    const result = await dispatchMoonboardPacket('', write);

    expect(result).toBe(true);
    expect(write).toHaveBeenCalledWith(clearPacket, undefined);
  });

  it('forwards the AbortSignal to write()', async () => {
    const fakePacket = new Uint8Array([0xaa]);
    mockGetMoonboardBluetoothPacket.mockReturnValue({
      packet: fakePacket,
      totalPlacements: 1,
      skippedRoleCount: 0,
      skippedPositionCount: 0,
      isClear: false,
    });
    const write = vi.fn().mockResolvedValue(undefined);
    const controller = new AbortController();

    await dispatchMoonboardPacket('p5r3', write, controller.signal);

    expect(write).toHaveBeenCalledWith(fakePacket, controller.signal);
  });

  it('returns false and never writes when every placement is skipped (board would go dark)', async () => {
    // getMoonboardBluetoothPacket emits the "clear all" packet `l##` with
    // skippedRoleCount === totalPlacements when no hold maps to a known role.
    // Writing that would silently dark the board while reporting success.
    mockGetMoonboardBluetoothPacket.mockReturnValue({
      packet: new TextEncoder().encode('l##'),
      totalPlacements: 2,
      skippedRoleCount: 2,
      skippedPositionCount: 0,
      isClear: false,
    });
    const write = vi.fn().mockResolvedValue(undefined);

    const result = await dispatchMoonboardPacket('p1r99p2r98', write);

    expect(result).toBe(false);
    expect(write).not.toHaveBeenCalled();
  });

  it('returns false and never writes for a degenerate non-empty frames string (#3420)', async () => {
    // A corrupt frames string like 'p' parses to zero placements, so the
    // builder emits `l##` with isClear false — writing it would dark the wall
    // on a climb send, so the zero-encodable guard must refuse.
    mockGetMoonboardBluetoothPacket.mockReturnValue({
      packet: new TextEncoder().encode('l##'),
      totalPlacements: 0,
      skippedRoleCount: 0,
      skippedPositionCount: 0,
      isClear: false,
    });
    const write = vi.fn().mockResolvedValue(undefined);

    const result = await dispatchMoonboardPacket('p', write);

    expect(result).toBe(false);
    expect(write).not.toHaveBeenCalled();
  });

  it('writes and returns true when only some placements are skipped', async () => {
    const fakePacket = new TextEncoder().encode('l#S0#');
    mockGetMoonboardBluetoothPacket.mockReturnValue({
      packet: fakePacket,
      totalPlacements: 2,
      skippedRoleCount: 1,
      skippedPositionCount: 0,
      isClear: false,
    });
    const write = vi.fn().mockResolvedValue(undefined);

    const result = await dispatchMoonboardPacket('p1r42p2r99', write);

    expect(result).toBe(true);
    expect(write).toHaveBeenCalledTimes(1);
  });
});

// ── dispatchWoodsPacket ─────────────────────────────────────────────────────

describe('dispatchWoodsPacket', () => {
  // Woods size ids: 1 = 8x10, 2 = 12x12 (WOODS_SIZES).
  const TWELVE_BY_TWELVE_SIZE_ID = 2;
  const ledMap = WOODS_LED_MAPS['12x12'];
  const [litPlacement, litLedIndex] = Object.entries(ledMap)[0];
  // A placement id far past the top of the table has no LED on either size, so
  // the encoder skips it as a position miss.
  const unlitPlacement = 99999;

  const decode = (packet: Uint8Array) => new TextDecoder().decode(packet);

  it('encodes the lit holds and writes the ASCII command bytes', async () => {
    const write = makeWriteSpy();

    const result = await dispatchWoodsPacket(`p${litPlacement}r2`, TWELVE_BY_TWELVE_SIZE_ID, write);

    expect(result).toEqual({
      kind: 'sent',
      size: '12x12',
      skippedRoleCount: 0,
      skippedPositionCount: 0,
      totalPlacements: 1,
    });
    expect(write).toHaveBeenCalledTimes(1);
    expect(decode(write.mock.calls[0][0])).toBe(`${litLedIndex},2,!`);
  });

  it('writes the bare `,!` clear command and reports it as a clear for empty frames', async () => {
    const write = makeWriteSpy();

    const result = await dispatchWoodsPacket('', TWELVE_BY_TWELVE_SIZE_ID, write);

    // 'cleared' is what tells the hook this was a deliberate wall-clear rather
    // than a climb send, so only a user-initiated clear is counted as one.
    expect(result).toEqual({
      kind: 'cleared',
      size: '12x12',
      skippedRoleCount: 0,
      skippedPositionCount: 0,
      totalPlacements: 0,
    });
    expect(decode(write.mock.calls[0][0])).toBe(',!');
  });

  it('forwards the AbortSignal to write()', async () => {
    const write = makeWriteSpy();
    const controller = new AbortController();

    await dispatchWoodsPacket(`p${litPlacement}r4`, TWELVE_BY_TWELVE_SIZE_ID, write, controller.signal);

    expect(write.mock.calls[0][1]).toBe(controller.signal);
  });

  it('returns unknown_size and never writes when the size id maps to no LED table', async () => {
    const write = makeWriteSpy();

    const result = await dispatchWoodsPacket(`p${litPlacement}r2`, 99, write);

    expect(result).toEqual({ kind: 'unknown_size' });
    expect(write).not.toHaveBeenCalled();
  });

  it('returns incompatible and never writes when every placement is skipped (board would go dark)', async () => {
    // Woods encodes "clear" as an empty hold list, so a climb whose holds all
    // miss the LED table produces the same bare `,!` — writing it would silently
    // dark the wall while the send reported success.
    const write = makeWriteSpy();

    const result = await dispatchWoodsPacket(
      `p${unlitPlacement}r2p${unlitPlacement}r4`,
      TWELVE_BY_TWELVE_SIZE_ID,
      write,
    );

    expect(result).toEqual({ kind: 'incompatible' });
    expect(write).not.toHaveBeenCalled();
  });

  it('returns incompatible for a frames string whose every role is unrecognised', async () => {
    const write = makeWriteSpy();

    const result = await dispatchWoodsPacket(`p${litPlacement}r99`, TWELVE_BY_TWELVE_SIZE_ID, write);

    expect(result).toEqual({ kind: 'incompatible' });
    expect(write).not.toHaveBeenCalled();
  });

  it('returns incompatible and writes nothing for Aurora multi-frame input', async () => {
    const write = makeWriteSpy();

    const result = await dispatchWoodsPacket(`p${litPlacement}r2,p${litPlacement}r4`, TWELVE_BY_TWELVE_SIZE_ID, write);

    expect(result).toEqual({ kind: 'incompatible' });
    expect(write).not.toHaveBeenCalled();
  });

  it('does not swallow unrelated write failures', async () => {
    const writeFailure = new Error('unrelated write failure');
    const write = makeWriteSpy();
    write.mockRejectedValue(writeFailure);

    await expect(dispatchWoodsPacket(`p${litPlacement}r2`, TWELVE_BY_TWELVE_SIZE_ID, write)).rejects.toBe(writeFailure);
  });

  it('writes and reports the skip counts when only some placements are skipped', async () => {
    // A partial miss still lights what it can — the counts are what the hook
    // reports to Sentry so a wall missing two holds is diagnosable from the field.
    const write = makeWriteSpy();

    const result = await dispatchWoodsPacket(
      `p${litPlacement}r2p${unlitPlacement}r2p${litPlacement}r99`,
      TWELVE_BY_TWELVE_SIZE_ID,
      write,
    );

    expect(result).toEqual({
      kind: 'sent',
      size: '12x12',
      skippedRoleCount: 1,
      skippedPositionCount: 1,
      totalPlacements: 3,
    });
    expect(decode(write.mock.calls[0][0])).toBe(`${litLedIndex},2,!`);
  });
});

describe('moonboardNumRowsForNative', () => {
  // The row count native re-encodes use to address the serpentine grid —
  // Mini layouts (6 = 2020, 7 = 2025) are 12 rows, everything else 18.
  it('resolves 12 rows for Mini layouts and 18 for standard walls', () => {
    expect(moonboardNumRowsForNative('moonboard', 6)).toBe(12);
    expect(moonboardNumRowsForNative('moonboard', 7)).toBe(12);
    expect(moonboardNumRowsForNative('moonboard', 1)).toBe(18);
    expect(moonboardNumRowsForNative('moonboard', 3)).toBe(18);
  });

  it('falls back to the standard 18-row wall for an unknown layout id', () => {
    // getMoonBoardGeometryByLayoutId returns STANDARD_MOONBOARD_GEOMETRY when
    // the layout lookup misses, so this never throws.
    expect(moonboardNumRowsForNative('moonboard', 999)).toBe(18);
  });

  it('is undefined for non-MoonBoard boards (Aurora has no grid maths)', () => {
    expect(moonboardNumRowsForNative('kilter', 6)).toBeUndefined();
    expect(moonboardNumRowsForNative(undefined, 6)).toBeUndefined();
  });
});

describe('bleConnectReportLevel', () => {
  it('does not report a user-cancelled picker dismissal (null)', () => {
    expect(bleConnectReportLevel('user_cancelled')).toBeNull();
  });

  it('downgrades environmental failures to warning', () => {
    expect(bleConnectReportLevel('board_not_found')).toBe('warning');
    expect(bleConnectReportLevel('connect_failed')).toBe('warning');
    expect(bleConnectReportLevel('permission_denied')).toBe('warning');
  });

  it('keeps genuine faults at error level', () => {
    expect(bleConnectReportLevel('unavailable')).toBe('error');
    expect(bleConnectReportLevel('service_missing')).toBe('error');
    expect(bleConnectReportLevel('unknown')).toBe('error');
  });
});

describe('getBleEncodingSignature', () => {
  it('changes when MoonBoard adjacent-hold encoding is enabled', () => {
    expect(getBleEncodingSignature('moonboard', false)).toBe('default');
    expect(getBleEncodingSignature('moonboard', true)).toBe('moonboard:adjacent-holds');
  });

  it('ignores the MoonBoard-only preference for Aurora boards', () => {
    expect(getBleEncodingSignature('kilter', false)).toBe('default');
    expect(getBleEncodingSignature('kilter', true)).toBe('default');
  });
});

describe('bleWriteDiagnosticsProperties', () => {
  it('returns an empty object for null or undefined diagnostics', () => {
    expect(bleWriteDiagnosticsProperties(null)).toEqual({});
    expect(bleWriteDiagnosticsProperties(undefined)).toEqual({});
  });

  it('drops unreported fields instead of spreading undefined keys (Android reports only MTU/chunking)', () => {
    expect(bleWriteDiagnosticsProperties({ origin: 'js', negotiatedMtu: 247, chunkSize: 244, chunkCount: 2 })).toEqual({
      bleWriteOrigin: 'js',
      bleNegotiatedMtu: 247,
      bleChunkSize: 244,
      bleChunkCount: 2,
    });
  });

  it('maps every field to its ble*-prefixed analytics prop', () => {
    const diagnostics: BleWriteDiagnostics = {
      origin: 'native',
      writeType: 'withoutResponse',
      initialWriteType: 'withoutResponse',
      finalWriteType: 'withResponse',
      writeTypeSource: 'watchdogFallback',
      chunkSize: 244,
      chunkCount: 3,
      negotiatedMaxWriteWithoutResponse: 244,
      negotiatedMtu: 247,
      parkCount: 2,
      peripheralIsReadyFired: true,
      lastResumeSource: 'poll',
      maxParkMs: 30,
      totalParkMs: 45,
      watchdogTripped: false,
      canSendAtTrip: true,
      durationMs: 88,
    };

    expect(bleWriteDiagnosticsProperties(diagnostics)).toEqual({
      bleWriteOrigin: 'native',
      bleWriteType: 'withResponse',
      bleInitialWriteType: 'withoutResponse',
      bleFinalWriteType: 'withResponse',
      bleWriteTypeSource: 'watchdogFallback',
      bleChunkSize: 244,
      bleChunkCount: 3,
      bleMaxWriteWithoutResponse: 244,
      bleNegotiatedMtu: 247,
      bleParkCount: 2,
      blePeripheralIsReadyFired: true,
      bleLastResumeSource: 'poll',
      bleMaxParkMs: 30,
      bleTotalParkMs: 45,
      bleWatchdogTripped: false,
      bleCanSendAtTrip: true,
      bleWriteDurationMs: 88,
    });
  });
});

describe('resolveWriteSignal', () => {
  // The Expo-web relight regression: after the connect-time first send (which
  // carries no caller signal), every AutoSender send passed a caller signal
  // through the native generation-signal merge. Web now bypasses that merge and
  // passes the caller signal straight through, mirroring the proven Next.js web
  // app. These lock in that platform split.

  it('web: passes the caller signal straight through (no merge wrapper)', () => {
    const caller = new AbortController();
    const generation = new AbortController();
    const { combinedSignal } = resolveWriteSignal(caller.signal, generation.signal, 'web');
    // Same object — not a merged wrapper — so nothing the app does to the
    // generation controller can touch this write.
    expect(combinedSignal).toBe(caller.signal);
  });

  it('web: aborting the generation controller does NOT abort the write signal', () => {
    const caller = new AbortController();
    const generation = new AbortController();
    const { combinedSignal } = resolveWriteSignal(caller.signal, generation.signal, 'web');

    generation.abort();

    // The whole point of the fix: a generation-controller abort can no longer
    // silently no-op a web relight the way the merged signal could.
    expect(combinedSignal.aborted).toBe(false);
  });

  it('web: falls back to the generation signal when there is no caller signal (connect-time send)', () => {
    const generation = new AbortController();
    const { combinedSignal } = resolveWriteSignal(undefined, generation.signal, 'web');
    expect(combinedSignal).toBe(generation.signal);
  });

  it('web: a caller signal already aborted before the call stays aborted (no silent swallow)', () => {
    const caller = new AbortController();
    caller.abort();
    const generation = new AbortController();
    const { combinedSignal } = resolveWriteSignal(caller.signal, generation.signal, 'web');
    // Passed straight through — an already-aborted caller signal must read as
    // aborted immediately, not get lost in a merge wrapper.
    expect(combinedSignal).toBe(caller.signal);
    expect(combinedSignal.aborted).toBe(true);
  });

  it('native: merges caller + generation so a reconnect (generation abort) cancels the write', () => {
    const caller = new AbortController();
    const generation = new AbortController();
    const { combinedSignal } = resolveWriteSignal(caller.signal, generation.signal, 'ios');

    // A distinct merged signal, not either input by identity.
    expect(combinedSignal).not.toBe(caller.signal);
    expect(combinedSignal).not.toBe(generation.signal);
    expect(combinedSignal.aborted).toBe(false);

    generation.abort();
    expect(combinedSignal.aborted).toBe(true);
  });

  it('native: the merged signal also aborts when the caller signal aborts', () => {
    const caller = new AbortController();
    const generation = new AbortController();
    const { combinedSignal } = resolveWriteSignal(caller.signal, generation.signal, 'android');

    caller.abort();
    expect(combinedSignal.aborted).toBe(true);
  });

  it('native: dispose detaches the merge listeners so a later abort is inert', () => {
    const caller = new AbortController();
    const generation = new AbortController();
    const { combinedSignal, dispose } = resolveWriteSignal(caller.signal, generation.signal, 'android');

    dispose();
    generation.abort();
    // Detached before the abort — the merged controller never saw it.
    expect(combinedSignal.aborted).toBe(false);
  });

  it('native: falls back to the generation signal when there is no caller signal', () => {
    const generation = new AbortController();
    const { combinedSignal } = resolveWriteSignal(undefined, generation.signal, 'ios');
    expect(combinedSignal).toBe(generation.signal);
  });
});

// #4634 — every JS wall write funnels through sendFramesToBoard, so the
// flat-single-frame invariant the packet builders require is enforced there.
describe('useBoardBluetooth multi-frame route collapse (#4634)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetReactNativePermissionHarness();
    mockBleManager.state.mockResolvedValue('PoweredOn');
  });

  const auroraPacket = (overrides: Record<string, unknown> = {}) => ({
    packet: new Uint8Array([9]),
    skippedPositionCount: 0,
    skippedRoleCount: 0,
    totalPlacements: 4,
    allLedsDark: false,
    ledsWritten: 4,
    ledsWithColour: 4,
    ...overrides,
  });

  async function connectedHook(props: Parameters<typeof useBoardBluetooth>[0], adapter = makeFakeAdapter()) {
    vi.mocked(createBluetoothAdapter).mockReturnValue(adapter as unknown as ReturnType<typeof createBluetoothAdapter>);
    const { result } = renderHook(() => useBoardBluetooth(props));
    await act(async () => {
      await result.current.connect();
    });
    return { result, adapter };
  }

  it('hands the packet builder the union of every frame, not the raw route', async () => {
    mockGetLedPlacements.mockReturnValue({ 100: 1, 200: 2, 300: 3, 400: 4 });
    mockGetAuroraBluetoothPacket.mockReturnValue(auroraPacket());

    const { result } = await connectedHook({ boardName: 'kilter', layoutId: 1, sizeId: 1 });
    await act(async () => {
      // Frame 1 turns hold 100 off and adds 400. Raw, `split('p')` would light
      // 100 (which frame 1 cleared) and drop 200 (its role parses as NaN).
      await result.current.sendFramesToBoard('p100r42p200r43p300r44,"x100p400r43');
    });

    expect(mockGetAuroraBluetoothPacket).toHaveBeenCalledWith(
      'p100r42p200r43p300r44p400r43',
      expect.anything(),
      'kilter',
      expect.anything(),
      undefined,
    );
  });

  it('leaves a single-frame climb byte-identical', async () => {
    mockGetLedPlacements.mockReturnValue({ 100: 1, 200: 2 });
    mockGetAuroraBluetoothPacket.mockReturnValue(auroraPacket({ totalPlacements: 2 }));

    const { result } = await connectedHook({ boardName: 'kilter', layoutId: 1, sizeId: 1 });
    await act(async () => {
      await result.current.sendFramesToBoard('p100r42p200r43');
    });

    expect(mockGetAuroraBluetoothPacket).toHaveBeenCalledWith(
      'p100r42p200r43',
      expect.anything(),
      'kilter',
      expect.anything(),
      undefined,
    );
  });

  it('reports the dim residual on a successful v2 send so it can be sized in the field', async () => {
    // `allLedsDark` refuses only the all-or-nothing cliff. A wall where the power
    // ladder dimmed SOME holds to nothing still writes — these counts are how we
    // find out whether that population exists before picking a threshold.
    mockGetLedPlacements.mockReturnValue({ 100: 1, 200: 2 });
    mockGetAuroraBluetoothPacket.mockReturnValue(
      auroraPacket({ totalPlacements: 90, ledsWritten: 90, ledsWithColour: 61 }),
    );

    const { result } = await connectedHook({ boardName: 'kilter', layoutId: 1, sizeId: 1 });
    await act(async () => {
      await result.current.sendFramesToBoard('p100r42p200r43');
    });

    const success = mockTrack.mock.calls.find(([name]) => name === 'Climb Sent to Board Success');
    expect(success?.[1]).toMatchObject({ ledsWritten: 90, ledsWithColour: 61 });
  });

  it('still treats an empty string as the deliberate clear-all', async () => {
    mockGetAuroraBluetoothPacket.mockReturnValue(auroraPacket({ packet: new Uint8Array([84]), totalPlacements: 0 }));

    const { result, adapter } = await connectedHook({ boardName: 'kilter', layoutId: 1, sizeId: 1 });
    let sendResult: boolean | undefined;
    await act(async () => {
      sendResult = await result.current.sendFramesToBoard('');
    });

    expect(sendResult).toBe(true);
    expect(adapter.write).toHaveBeenCalled();
    expect(mockGetAuroraBluetoothPacket).toHaveBeenCalledWith('', {}, 'kilter', expect.anything());
  });

  it('mirrors the collapsed union, so no rNaN reaches the packet builder', async () => {
    mockGetLedPlacements.mockReturnValue({ 900: 1, 901: 2, 902: 3 });
    mockGetAuroraBluetoothPacket.mockReturnValue(auroraPacket({ totalPlacements: 3 }));

    const { result } = await connectedHook({
      boardName: 'tension',
      layoutId: 1,
      sizeId: 1,
      holdsData: [makePlacement(100, 900), makePlacement(200, 901), makePlacement(300, 902)],
    });
    await act(async () => {
      await result.current.sendFramesToBoard('p100r1p200r2,"p300r2', true);
    });

    const mirroredFrames = mockGetAuroraBluetoothPacket.mock.calls.at(-1)?.[0] as string;
    expect(mirroredFrames).not.toContain('NaN');
    expect(mirroredFrames).toBe('p900r1p901r2p902r2');
  });

  it('refuses a route that collapses to zero holds instead of darking the wall', async () => {
    // MoonBoard FOOT (45) and AUX (46) have no canonical code, so the whole
    // route re-emits as ''. Letting that through would write the clear-all
    // packet and return success over a dark wall.
    const { result, adapter } = await connectedHook({ boardName: 'moonboard', layoutId: 1, sizeId: 1 });

    let sendResult: boolean | undefined;
    await act(async () => {
      sendResult = await result.current.sendFramesToBoard('p1r45p2r46,"p3r45');
    });

    expect(sendResult).toBe(false);
    expect(adapter.write).not.toHaveBeenCalled();
    expect(mockGetMoonboardBluetoothPacket).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledWith('ble.sendFailedTitle', 'ble.errorIncompatible');
    const failure = mockTrack.mock.calls.find(([name]) => name === 'Climb Sent to Board Failure');
    expect(failure?.[1]).toMatchObject({ failureReason: 'incompatible_climb' });
  });

  it('refuses end to end: a dense route collapses to a union the v2 ladder cannot light', async () => {
    // The two failure modes meet here — a multi-frame route is flattened to its
    // union, the union is dense enough for the v2 power ladder to zero every
    // colour channel, and the wall must not be written.
    const holdCount = 160;
    const placements: Record<number, number> = {};
    for (let index = 1; index <= holdCount; index += 1) placements[index] = index;
    const frameOne = Array.from({ length: holdCount - 1 }, (_, index) => `p${index + 1}r43`).join('');
    const route = `${frameOne},"p${holdCount}r43`;

    mockGetLedPlacements.mockReturnValue(placements);
    mockGetAuroraBluetoothPacket.mockReturnValue(
      auroraPacket({ totalPlacements: holdCount, allLedsDark: true, packet: new Uint8Array([9]) }),
    );

    const { result, adapter } = await connectedHook({ boardName: 'kilter', layoutId: 1, sizeId: 1 });

    let sendResult: boolean | undefined;
    await act(async () => {
      sendResult = await result.current.sendFramesToBoard(route);
    });

    // The builder saw the flattened union — every hold, no route syntax.
    const framesSeen = mockGetAuroraBluetoothPacket.mock.calls.at(-1)?.[0] as string;
    expect(framesSeen).not.toMatch(/[,"x]/);
    expect(framesSeen.split('p').filter(Boolean)).toHaveLength(holdCount);
    // ...and the write was refused rather than darking the wall with a success.
    expect(sendResult).toBe(false);
    expect(adapter.write).not.toHaveBeenCalled();
  });

  it('refuses a v2 packet whose power ladder zeroed every colour channel', async () => {
    mockGetLedPlacements.mockReturnValue({ 100: 1, 200: 2 });
    mockGetAuroraBluetoothPacket.mockReturnValue(auroraPacket({ totalPlacements: 160, allLedsDark: true }));

    // connect() without initialFrames never writes, so any write below is this send.
    const { result, adapter } = await connectedHook({ boardName: 'kilter', layoutId: 1, sizeId: 1 });

    let sendResult: boolean | undefined;
    await act(async () => {
      sendResult = await result.current.sendFramesToBoard('p100r42p200r43');
    });

    expect(sendResult).toBe(false);
    expect(adapter.write).not.toHaveBeenCalled();
    // Its own copy, not the generic "wrong board" line — hold count is the cause
    // and the user can act on that.
    expect(Alert.alert).toHaveBeenCalledWith('ble.sendFailedTitle', 'ble.errorTooManyHolds');
    const failure = mockTrack.mock.calls.find(([name]) => name === 'Climb Sent to Board Failure');
    expect(failure?.[1]).toMatchObject({ failureReason: 'power_budget_dark', totalPlacements: 160 });
  });
});

// #5654: a connect that can't use Bluetooth used to say "Bluetooth is off" for
// every cause, so a climber who had denied the iOS prompt (shown at launch) was
// told to switch on a radio that was already on, with no way to the real fix.
describe('useBoardBluetooth when Bluetooth is unavailable (#5654)', () => {
  beforeEach(() => {
    permissionStatusOverride.status = null;
    browserGuidance.show = null;
    vi.clearAllMocks();
    resetReactNativePermissionHarness();
    mockBleManager.state.mockResolvedValue('PoweredOn');
  });

  function alertTitles(): unknown[] {
    return vi.mocked(Alert.alert).mock.calls.map(([title]) => title);
  }

  it('sends an Android climber to Settings once the dialog stops appearing (never_ask_again)', async () => {
    reactNativePermissionHarness.permissionsAndroid.requestMultiple.mockResolvedValue({
      BLUETOOTH_SCAN: 'never_ask_again',
      BLUETOOTH_CONNECT: 'never_ask_again',
    });
    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    let connected = true;
    await act(async () => {
      connected = await result.current.connect();
    });

    expect(connected).toBe(false);
    expect(Alert.alert).toHaveBeenCalledWith('ble.blockedTitle', 'ble.blockedBodyNearbyDevices', [
      { text: 'ble.cancel', style: 'cancel' },
      { text: 'ble.openSettings', onPress: expect.any(Function) },
    ]);
    // Not the "allow permissions" copy: re-asking from the app is a dead tap now.
    expect(alertTitles()).not.toContain('ble.permissionRequired');
    expect(createBluetoothAdapter).not.toHaveBeenCalled();
    expect(mockTrack).toHaveBeenCalledWith('Bluetooth Unavailable', {
      reason: 'unauthorized',
      surface: 'connect',
      platform: 'android',
      boardName: 'kilter',
    });
    // The existing denial event keeps firing, so its dashboards don't break.
    await waitFor(() => {
      expect(mockTrack).toHaveBeenCalledWith(
        'Bluetooth Permission Denied',
        expect.objectContaining({ surface: 'connect' }),
      );
    });
  });

  it('keeps the "allow permissions" copy for a denial the next tap can re-ask', async () => {
    reactNativePermissionHarness.permissionsAndroid.requestMultiple.mockResolvedValue({
      BLUETOOTH_SCAN: 'denied',
      BLUETOOTH_CONNECT: 'granted',
    });
    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    await act(async () => {
      await result.current.connect();
    });

    expect(Alert.alert).toHaveBeenCalledWith('ble.permissionRequired', 'ble.errorPermissionDenied', [
      { text: 'ble.cancel', style: 'cancel' },
      { text: 'ble.tryAgain', onPress: expect.any(Function) },
    ]);
    expect(mockTrack.mock.calls.map(([eventName]) => eventName)).not.toContain('Bluetooth Unavailable');
  });

  describe('Try again on a plain denial (#6003)', () => {
    type AlertButtonArg = { text?: string; onPress?: () => void };

    function pressTryAgain(alertIndex: number): void {
      const buttons = vi.mocked(Alert.alert).mock.calls[alertIndex]?.[2] as AlertButtonArg[] | undefined;
      const tryAgain = buttons?.find((button) => button.text === 'ble.tryAgain');
      if (!tryAgain?.onPress) throw new Error(`alert ${alertIndex} has no Try again button`);
      tryAgain.onPress();
    }

    function permissionDeniedEvents(): unknown[] {
      return mockTrack.mock.calls
        .filter(([eventName]) => eventName === 'Bluetooth Permission Denied')
        .map(([, properties]) => properties);
    }

    function denyOnce(): void {
      reactNativePermissionHarness.permissionsAndroid.requestMultiple.mockResolvedValueOnce({
        BLUETOOTH_SCAN: 'denied',
        BLUETOOTH_CONNECT: 'denied',
      });
    }

    function grantFromNowOn(): void {
      reactNativePermissionHarness.permissionsAndroid.requestMultiple.mockResolvedValue({
        BLUETOOTH_SCAN: 'granted',
        BLUETOOTH_CONNECT: 'granted',
      });
    }

    it('asks Android again and connects with the arguments of the first tap', async () => {
      denyOnce();
      grantFromNowOn();
      const fakeAdapter = makeFakeAdapter();
      vi.mocked(createBluetoothAdapter).mockReturnValue(
        fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
      );
      const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

      let connected = true;
      await act(async () => {
        connected = await result.current.connect(undefined, undefined, 'SERIAL1');
      });
      // The first tap still ends as a failed connect for whoever awaited it.
      expect(connected).toBe(false);
      expect(createBluetoothAdapter).not.toHaveBeenCalled();

      await act(async () => {
        pressTryAgain(0);
      });

      await waitFor(() => {
        expect(result.current.isConnected).toBe(true);
      });
      expect(reactNativePermissionHarness.permissionsAndroid.requestMultiple).toHaveBeenCalledTimes(2);
      expect(fakeAdapter.requestAndConnect).toHaveBeenCalledTimes(1);
      expect(fakeAdapter.requestAndConnect).toHaveBeenCalledWith('SERIAL1', undefined);
      expect(permissionDeniedEvents()).toEqual([expect.objectContaining({ attempt: 1, permission_status: 'denied' })]);
    });

    it('offers the retry only once the in-flight guard has cleared', async () => {
      // If the alert went up before the guard dropped, a fast tap on Try again
      // would be swallowed as a second concurrent connect.
      denyOnce();
      grantFromNowOn();
      vi.mocked(createBluetoothAdapter).mockReturnValue(
        makeFakeAdapter() as unknown as ReturnType<typeof createBluetoothAdapter>,
      );
      // Press the button from inside Alert.alert itself: the earliest a tap can land.
      vi.mocked(Alert.alert).mockImplementationOnce((_title, _message, buttons) => {
        buttons?.find((button) => button.text === 'ble.tryAgain')?.onPress?.();
      });
      const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

      await act(async () => {
        await result.current.connect();
      });

      await waitFor(() => {
        expect(result.current.isConnected).toBe(true);
      });
      expect(createBluetoothAdapter).toHaveBeenCalledTimes(1);
    });

    it('counts each retry, then starts over at 1 for the next bulb tap', async () => {
      reactNativePermissionHarness.permissionsAndroid.requestMultiple.mockResolvedValue({
        BLUETOOTH_SCAN: 'denied',
        BLUETOOTH_CONNECT: 'denied',
      });
      const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

      await act(async () => {
        await result.current.connect();
      });
      await act(async () => {
        pressTryAgain(0);
      });
      await waitFor(() => {
        expect(Alert.alert).toHaveBeenCalledTimes(2);
      });
      await act(async () => {
        pressTryAgain(1);
      });
      await waitFor(() => {
        expect(Alert.alert).toHaveBeenCalledTimes(3);
      });
      // The climber gives up on the alert and taps the bulb again later.
      await act(async () => {
        await result.current.connect();
      });

      await waitFor(() => {
        expect(permissionDeniedEvents()).toHaveLength(4);
      });
      expect(permissionDeniedEvents()).toEqual([
        expect.objectContaining({ attempt: 1, permission_status: 'denied' }),
        expect.objectContaining({ attempt: 2, permission_status: 'denied' }),
        expect.objectContaining({ attempt: 3, permission_status: 'denied' }),
        expect.objectContaining({ attempt: 1, permission_status: 'denied' }),
      ]);
    });

    it('lands on Open Settings, with no further retry, once Android stops asking', async () => {
      denyOnce();
      reactNativePermissionHarness.permissionsAndroid.requestMultiple.mockResolvedValue({
        BLUETOOTH_SCAN: 'never_ask_again',
        BLUETOOTH_CONNECT: 'never_ask_again',
      });
      const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

      await act(async () => {
        await result.current.connect();
      });
      await act(async () => {
        pressTryAgain(0);
      });

      await waitFor(() => {
        expect(alertTitles()).toEqual(['ble.permissionRequired', 'ble.blockedTitle']);
      });
      await waitFor(() => {
        expect(permissionDeniedEvents()).toEqual([
          expect.objectContaining({ attempt: 1, permission_status: 'denied' }),
          expect.objectContaining({ attempt: 2, permission_status: 'blocked' }),
        ]);
      });
      expect(createBluetoothAdapter).not.toHaveBeenCalled();
    });

    it('drops a retry for a board the climber has since left', async () => {
      // The frames and the reconnect handle belong to the board that was in view
      // when the alert went up.
      denyOnce();
      grantFromNowOn();
      const { result, rerender } = renderHook(
        ({ sizeId }: { sizeId: number }) => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId }),
        { initialProps: { sizeId: 1 } },
      );

      await act(async () => {
        await result.current.connect();
      });
      rerender({ sizeId: 2 });
      await act(async () => {
        pressTryAgain(0);
      });

      expect(reactNativePermissionHarness.permissionsAndroid.requestMultiple).toHaveBeenCalledTimes(1);
      expect(createBluetoothAdapter).not.toHaveBeenCalled();
    });

    it('leaves a link that came up behind the alert alone', async () => {
      denyOnce();
      grantFromNowOn();
      const fakeAdapter = makeFakeAdapter();
      vi.mocked(createBluetoothAdapter).mockReturnValue(
        fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
      );
      const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

      await act(async () => {
        await result.current.connect();
      });
      // The climber connects another way while the alert is still up.
      await act(async () => {
        await result.current.connect();
      });
      expect(result.current.isConnected).toBe(true);

      await act(async () => {
        pressTryAgain(0);
      });

      expect(reactNativePermissionHarness.permissionsAndroid.requestMultiple).toHaveBeenCalledTimes(2);
      expect(fakeAdapter.requestAndConnect).toHaveBeenCalledTimes(1);
      expect(fakeAdapter.disconnect).not.toHaveBeenCalled();
      expect(result.current.isConnected).toBe(true);
    });

    it('does nothing when the hook has unmounted behind the alert', async () => {
      denyOnce();
      grantFromNowOn();
      const { result, unmount } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

      await act(async () => {
        await result.current.connect();
      });
      unmount();
      pressTryAgain(0);

      expect(reactNativePermissionHarness.permissionsAndroid.requestMultiple).toHaveBeenCalledTimes(1);
      expect(createBluetoothAdapter).not.toHaveBeenCalled();
    });
  });

  it('says Bluetooth is blocked, not off, when iOS reports Unauthorized', async () => {
    reactNativePermissionHarness.platform.OS = 'ios';
    mockBleManager.state.mockResolvedValue('Unauthorized');
    const fakeAdapter = makeFakeAdapter({ isAvailable: vi.fn().mockResolvedValue(false) });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'tension', layoutId: 9, sizeId: 1 }));

    let connected = true;
    await act(async () => {
      connected = await result.current.connect();
    });

    expect(connected).toBe(false);
    expect(Alert.alert).toHaveBeenCalledWith('ble.blockedTitle', 'ble.blockedBody', expect.any(Array));
    expect(Alert.alert).not.toHaveBeenCalledWith('ble.connectionFailedTitle', 'bluetooth.unavailable');
    expect(fakeAdapter.requestAndConnect).not.toHaveBeenCalled();
    expect(mockTrack).toHaveBeenCalledWith('Bluetooth Unavailable', {
      reason: 'unauthorized',
      surface: 'connect',
      platform: 'ios',
      boardName: 'tension',
    });
  });

  it('keeps "Bluetooth is off" when the radio really is off', async () => {
    reactNativePermissionHarness.platform.OS = 'ios';
    mockBleManager.state.mockResolvedValue('PoweredOff');
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      makeFakeAdapter({ isAvailable: vi.fn().mockResolvedValue(false) }) as unknown as ReturnType<
        typeof createBluetoothAdapter
      >,
    );
    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    await act(async () => {
      await result.current.connect();
    });

    expect(Alert.alert).toHaveBeenCalledWith('ble.connectionFailedTitle', 'bluetooth.unavailable');
    expect(alertTitles()).not.toContain('ble.blockedTitle');
    expect(mockTrack).toHaveBeenCalledWith(
      'Bluetooth Unavailable',
      expect.objectContaining({ reason: 'powered_off', surface: 'connect' }),
    );
  });

  it('reads the radio again when the connect itself fails as unavailable', async () => {
    // A native "not available" failure mid-connect classifies as 'unavailable',
    // which used to land on the same "Bluetooth is off" line whatever the cause.
    reactNativePermissionHarness.platform.OS = 'ios';
    mockBleManager.state.mockResolvedValue('Unauthorized');
    const unauthorizedError = new Error('Bluetooth is not available');
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      makeFakeAdapter({ requestAndConnect: vi.fn().mockRejectedValue(unauthorizedError) }) as unknown as ReturnType<
        typeof createBluetoothAdapter
      >,
    );
    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    await act(async () => {
      await result.current.connect();
    });

    expect(Alert.alert).toHaveBeenCalledWith('ble.blockedTitle', 'ble.blockedBody', expect.any(Array));
    expect(mockTrack).toHaveBeenCalledWith(
      'Bluetooth Connection Failed',
      expect.objectContaining({ failureReason: 'unavailable' }),
    );
  });

  it('says Bluetooth is unavailable, not "allow permissions", in a browser with no Web Bluetooth', async () => {
    permissionStatusOverride.status = 'unsupported';
    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    let connected = true;
    await act(async () => {
      connected = await result.current.connect();
    });

    expect(connected).toBe(false);
    expect(Alert.alert).toHaveBeenCalledWith('ble.connectionFailedTitle', 'bluetooth.unavailable');
    expect(alertTitles()).not.toContain('ble.permissionRequired');
    expect(createBluetoothAdapter).not.toHaveBeenCalled();
    expect(mockTrack).toHaveBeenCalledWith(
      'Bluetooth Unavailable',
      expect.objectContaining({ reason: 'unsupported', surface: 'connect', boardName: 'kilter' }),
    );
    // Nothing was refused, so it isn't counted as a denial.
    expect(mockTrack.mock.calls.map(([eventName]) => eventName)).not.toContain('Bluetooth Permission Denied');
  });

  it('shows browser setup guidance without opening a board picker when Web Bluetooth is absent', async () => {
    permissionStatusOverride.status = 'unsupported';
    const showGuidance = vi.fn().mockResolvedValue(undefined);
    browserGuidance.show = showGuidance;
    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    let connected = true;
    await act(async () => {
      connected = await result.current.connect();
    });

    expect(connected).toBe(false);
    expect(showGuidance).toHaveBeenCalledWith('kilter');
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(createBluetoothAdapter).not.toHaveBeenCalled();
  });

  it('connects normally when Web Bluetooth is available instead of showing setup guidance', async () => {
    permissionStatusOverride.status = 'granted';
    const showGuidance = vi.fn().mockResolvedValue(undefined);
    browserGuidance.show = showGuidance;
    const adapter = makeFakeAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(adapter as unknown as ReturnType<typeof createBluetoothAdapter>);
    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    let connected = false;
    await act(async () => {
      connected = await result.current.connect();
    });

    expect(connected).toBe(true);
    expect(adapter.requestAndConnect).toHaveBeenCalledOnce();
    expect(showGuidance).not.toHaveBeenCalled();
  });

  it.each([
    [new DOMException('Web Bluetooth API globally disabled.', 'NotFoundError'), 'permission_denied'],
    [new DOMException('Permission denied.', 'NotAllowedError'), 'permission_denied'],
    [new DOMException('Bluetooth adapter not available.', 'NotFoundError'), 'unavailable'],
    [new DOMException('UART service was not found.', 'NotFoundError'), 'service_missing'],
    [new Error('Failed to connect to device'), 'connect_failed'],
    [new DOMException('Unexpected lookup failure', 'NotFoundError'), 'unknown'],
  ] as const)('shows rendered browser guidance for %s', async (connectionError, category) => {
    permissionStatusOverride.status = 'granted';
    const showGuidance = vi.fn().mockResolvedValue(undefined);
    browserGuidance.show = showGuidance;
    const adapter = makeFakeAdapter({ requestAndConnect: vi.fn().mockRejectedValue(connectionError) });
    vi.mocked(createBluetoothAdapter).mockReturnValue(adapter as unknown as ReturnType<typeof createBluetoothAdapter>);
    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    await act(async () => {
      expect(await result.current.connect()).toBe(false);
    });

    expect(showGuidance).toHaveBeenCalledExactlyOnceWith('kilter', { category, afterBoardSwitch: false });
    expect(mockBluetoothAlert.alert).not.toHaveBeenCalled();
    expect(result.current.isConnected).toBe(false);
    expect(result.current.loading).toBe(false);
    expect(mockTrack).toHaveBeenCalledWith(
      'Bluetooth Connection Failed',
      expect.objectContaining({ failureReason: category === 'unknown' ? 'dom_NotFoundError' : category }),
    );
    expect(mockTrack.mock.calls.map(([eventName]) => eventName)).not.toContain('Bluetooth Connection Cancelled');
    if (category === 'permission_denied') {
      expect(reportHandledError).toHaveBeenCalledWith(
        connectionError,
        expect.objectContaining({ level: 'warning', tags: expect.objectContaining({ failure_category: category }) }),
      );
    }
  });

  it('lets the climber retry after closing blocked browser guidance', async () => {
    permissionStatusOverride.status = 'granted';
    let closeGuidance!: () => void;
    const showGuidance = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          closeGuidance = resolve;
        }),
    );
    browserGuidance.show = showGuidance;
    const requestAndConnect = vi
      .fn()
      .mockRejectedValueOnce(new DOMException('Web Bluetooth API globally disabled.', 'NotFoundError'))
      .mockResolvedValue({ deviceId: 'device-1', deviceName: 'Kilter Board#123@3' });
    vi.mocked(createBluetoothAdapter).mockImplementation(
      () => makeFakeAdapter({ requestAndConnect }) as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    let failedConnect!: Promise<boolean>;
    act(() => {
      failedConnect = result.current.connect();
    });
    await waitFor(() => expect(showGuidance).toHaveBeenCalledOnce());
    expect(mockTrack).toHaveBeenCalledWith(
      'Bluetooth Connection Failed',
      expect.objectContaining({ failureReason: 'permission_denied' }),
    );
    expect(requestAndConnect).toHaveBeenCalledOnce();
    await act(async () => {
      closeGuidance();
      expect(await failedConnect).toBe(false);
    });
    expect(result.current.loading).toBe(false);
    await act(async () => {
      expect(await result.current.connect()).toBe(true);
    });
    expect(requestAndConnect).toHaveBeenCalledTimes(2);
    expect(result.current.isConnected).toBe(true);
    expect(showGuidance).toHaveBeenCalledOnce();
  });

  it('keeps an explicitly cancelled browser chooser silent', async () => {
    permissionStatusOverride.status = 'granted';
    const showGuidance = vi.fn();
    browserGuidance.show = showGuidance;
    const adapter = makeFakeAdapter({
      requestAndConnect: vi
        .fn()
        .mockRejectedValue(new DOMException('User cancelled the requestDevice() chooser.', 'NotFoundError')),
    });
    vi.mocked(createBluetoothAdapter).mockReturnValue(adapter as unknown as ReturnType<typeof createBluetoothAdapter>);
    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    await act(async () => {
      expect(await result.current.connect()).toBe(false);
    });

    expect(showGuidance).not.toHaveBeenCalled();
    expect(mockBluetoothAlert.alert).not.toHaveBeenCalled();
    expect(reportHandledError).not.toHaveBeenCalled();
    expect(mockTrack).toHaveBeenCalledWith('Bluetooth Connection Cancelled', expect.any(Object));
    expect(result.current.loading).toBe(false);
  });

  it('asks for Android 13 notifications after the board connects, not in front of the scan', async () => {
    reactNativePermissionHarness.platform.Version = 33;
    const requestAndConnect = vi.fn().mockResolvedValue({ deviceId: 'device-1', deviceName: 'Kilter Board#123@3' });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      makeFakeAdapter({ requestAndConnect }) as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    await act(async () => {
      await result.current.connect();
    });

    const notificationRequest = reactNativePermissionHarness.permissionsAndroid.request;
    expect(notificationRequest).toHaveBeenCalledWith('POST_NOTIFICATIONS');
    expect(notificationRequest.mock.invocationCallOrder[0]).toBeGreaterThan(
      requestAndConnect.mock.invocationCallOrder[0],
    );
  });

  it('does not ask for notifications when the connect never gets a board', async () => {
    reactNativePermissionHarness.platform.Version = 33;
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      makeFakeAdapter({
        requestAndConnect: vi.fn().mockRejectedValue(new Error('Device selection cancelled')),
      }) as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    await act(async () => {
      await result.current.connect();
    });

    expect(reactNativePermissionHarness.permissionsAndroid.request).not.toHaveBeenCalled();
  });
});

// #5654: a picker scan that found nothing used to fail the connect at the 30 s
// scan timeout, which tore the sheet down and showed an OK-only "Couldn't find
// your board" alert. The sheet's empty state (tips, Scan again, the location
// hints and the no-lights offer) was built for that moment but never rendered.
// Drives the real ble-plx adapter so the adapter-to-hook contract is covered.
describe('useBoardBluetooth when the picker scan finds nothing (#5654)', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    resetReactNativePermissionHarness();
    mockBleManager.state.mockResolvedValue('PoweredOn');
    const { RNBleAdapter: RealRNBleAdapter } = await vi.importActual<typeof import('../adapter')>('../adapter');
    vi.mocked(createBluetoothAdapter).mockImplementation(
      (devicePicker, scanFamily, options) => new RealRNBleAdapter(devicePicker, scanFamily, options),
    );
    mockAppState.currentState = 'active';
    vi.useFakeTimers();
  });

  afterEach(() => {
    mockAppState.currentState = 'active';
    vi.useRealTimers();
  });

  it('keeps the picker up in its empty state, where Scan again lives, instead of failing', async () => {
    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    let connectPromise: Promise<boolean> = Promise.resolve(true);
    await act(async () => {
      connectPromise = result.current.connect();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mockBleManager.startDeviceScan).toHaveBeenCalledOnce();
    expect(result.current.pickerState).toMatchObject({ devices: [], isScanning: true });

    // The scan window closes with nothing heard.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SCAN_TIMEOUT_MS);
    });

    // DevicePickerSheet renders "No boards found nearby", the tips and Scan
    // again for exactly this state.
    expect(result.current.pickerState).toMatchObject({ devices: [], isScanning: false });
    expect(mockBleManager.stopDeviceScan).toHaveBeenCalled();
    expect(result.current.loading).toBe(true);
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(mockTrack.mock.calls.map(([eventName]) => eventName)).not.toContain('Bluetooth Connection Failed');

    // Closing the empty sheet ends the connect quietly, like any picker cancel.
    await act(async () => {
      result.current.pickerState?.handleCancel();
      await vi.advanceTimersByTimeAsync(0);
    });
    await expect(connectPromise).resolves.toBe(false);
    expect(result.current.pickerState).toBeNull();
    expect(result.current.loading).toBe(false);
    expect(Alert.alert).not.toHaveBeenCalled();
    // A cancel is not a failure (#4547): it reports as 'Bluetooth Connection
    // Cancelled', never as a 'Bluetooth Connection Failed' with a cancel reason.
    expect(mockTrack).toHaveBeenCalledWith(
      'Bluetooth Connection Cancelled',
      expect.objectContaining({ boardName: 'kilter' }),
    );
    expect(mockTrack.mock.calls.map(([eventName]) => eventName)).not.toContain('Bluetooth Connection Failed');
  });

  // The Android session notification's bulb connects with the app in the
  // background. With the board off, nobody is there to close the picker, and the
  // in-flight connect would swallow every later bulb tap. It ends with the
  // standard "board not found" alert, which Android holds until the app is back
  // on screen (#7038).
  it('ends a connect nobody is looking at with board not found when its scan finds nothing', async () => {
    mockAppState.currentState = 'background';
    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    let connectPromise: Promise<boolean> = Promise.resolve(true);
    await act(async () => {
      connectPromise = result.current.connect(undefined, undefined, 'SN-1');
      await vi.advanceTimersByTimeAsync(SCAN_TIMEOUT_MS);
    });

    await expect(connectPromise).resolves.toBe(false);
    expect(result.current.pickerState).toBeNull();
    expect(result.current.loading).toBe(false);
    expect(Alert.alert).toHaveBeenCalledOnce();
    expect(Alert.alert).toHaveBeenCalledWith('ble.connectionFailedTitle', 'bluetooth.boardNotFound');
    expect(mockTrack).toHaveBeenCalledWith(
      'Bluetooth Connection Failed',
      expect.objectContaining({ boardName: 'kilter', failureReason: 'board_not_found' }),
    );

    // The next bulb tap scans again instead of being swallowed.
    await act(async () => {
      void result.current.connect(undefined, undefined, 'SN-1');
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mockBleManager.startDeviceScan).toHaveBeenCalledTimes(2);
  });

  // The grace window would put the list up on a paused activity, where nobody
  // can pick from it, and it would also turn a hidden search into a "seen" one.
  it('keeps a background connect off screen for the whole scan (#7038)', async () => {
    mockAppState.currentState = 'background';
    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    await act(async () => {
      void result.current.connect(undefined, undefined, 'SN-1');
      await vi.advanceTimersByTimeAsync(SERIAL_RECONNECT_GRACE_MS + 1);
    });

    expect(result.current.pickerState).toMatchObject({ mode: 'searching', presented: false });
    expect(result.current.loading).toBe(true);
  });

  // Opening the app mid-search shows the bulb spinner, not a sheet, and the
  // search still ends with the alert when the scan does (#7038).
  it('still ends a background connect with board not found when the app opens mid-search', async () => {
    mockAppState.currentState = 'background';
    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    let connectPromise: Promise<boolean> = Promise.resolve(true);
    await act(async () => {
      connectPromise = result.current.connect(undefined, undefined, 'SN-1');
      await vi.advanceTimersByTimeAsync(15_000);
    });
    mockAppState.currentState = 'active';
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SCAN_TIMEOUT_MS - 15_000);
    });

    expect(Alert.alert).toHaveBeenCalledWith('ble.connectionFailedTitle', 'bluetooth.boardNotFound');
    expect(result.current.pickerState).toBeNull();
    await expect(connectPromise).resolves.toBe(false);
  });

  // The gate is whether the climber ever saw the sheet, not where the app is
  // when the scan ends: a sheet they saw waits for them with its empty state.
  it('keeps a picker the climber saw when the app goes to the background before the scan ends', async () => {
    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    await act(async () => {
      void result.current.connect();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.pickerState).toMatchObject({ presented: true });

    mockAppState.currentState = 'background';
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SCAN_TIMEOUT_MS);
    });

    expect(result.current.pickerState).toMatchObject({ devices: [], isScanning: false, presented: true });
    expect(result.current.loading).toBe(true);
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('keeps the empty picker up behind an iOS call banner, where the climber can still see it', async () => {
    mockAppState.currentState = 'inactive';
    const { result } = renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 }));

    let connectPromise: Promise<boolean> = Promise.resolve(true);
    await act(async () => {
      connectPromise = result.current.connect();
      await vi.advanceTimersByTimeAsync(SCAN_TIMEOUT_MS);
    });

    expect(result.current.pickerState).toMatchObject({ devices: [], isScanning: false });
    expect(result.current.loading).toBe(true);

    // The climber can still close the sheet from `inactive`, and that ends the
    // connect the same quiet way.
    await act(async () => {
      result.current.pickerState?.handleCancel();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.pickerState).toBeNull();
    expect(result.current.loading).toBe(false);
    await expect(connectPromise).resolves.toBe(false);
    expect(Alert.alert).not.toHaveBeenCalled();
  });
});

// The connect sheet opens at the tap for a saved board (#5658), driven through
// the real ble-plx adapter so the adapter → picker signals are the real ones.
describe('useBoardBluetooth connect sheet for a saved board (#5658)', () => {
  let scanCallbacks: Array<(error: unknown, device: unknown) => void> = [];

  const advert = (serial: string, id: string) => ({
    id,
    localName: `Kilter Board#${serial}@3`,
    name: `Kilter Board#${serial}@3`,
    rssi: -45,
    serviceUUIDs: [AURORA_ADVERTISED_SERVICE_UUID],
  });

  beforeEach(async () => {
    vi.clearAllMocks();
    resetReactNativePermissionHarness();
    mockBleManager.state.mockResolvedValue('PoweredOn');
    const { RNBleAdapter: RealRNBleAdapter } = await vi.importActual<typeof import('../adapter')>('../adapter');
    vi.mocked(createBluetoothAdapter).mockImplementation(
      (devicePicker, scanFamily, options) => new RealRNBleAdapter(devicePicker, scanFamily, options),
    );
    scanCallbacks = [];
    mockBleManager.startDeviceScan.mockImplementation(
      (_uuids: unknown, _opts: unknown, callback: (error: unknown, device: unknown) => void) => {
        scanCallbacks.push(callback);
      },
    );
    mockParseSerialNumber.mockImplementation((name?: string) => name?.match(/#([^@]+)/)?.[1]);
    mockAppState.currentState = 'active';
    vi.useFakeTimers();
  });

  afterEach(() => {
    mockParseSerialNumber.mockReset();
    mockBleManager.connectToDevice.mockReset();
    mockAppState.currentState = 'active';
    vi.useRealTimers();
  });

  function renderBluetooth(boardUuid?: string) {
    return renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1, boardUuid }));
  }

  it('opens the sheet at the tap searching for the saved board, and lists nothing until the list starts', async () => {
    const { result } = renderBluetooth();
    await act(async () => {
      void result.current.connect(undefined, undefined, 'NEEDLE');
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(result.current.pickerState).toMatchObject({
      mode: 'searching',
      presented: true,
      closing: false,
      devices: [],
    });
    expect(result.current.pickerState?.handleSearchAnyBoard).toBeInstanceOf(Function);

    // Another board advertises while we search: held back, not listed.
    act(() => scanCallbacks[0](null, advert('OTHER', 'other-device')));
    expect(result.current.pickerState?.devices).toEqual([]);

    // The grace window ends: the list takes over with what was heard.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SERIAL_RECONNECT_GRACE_MS);
    });
    expect(result.current.pickerState).toMatchObject({ mode: 'list', presented: true });
    expect(result.current.pickerState?.handleSearchAnyBoard).toBeUndefined();
    expect(result.current.pickerState?.devices.map((device) => device.deviceId)).toEqual(['other-device']);
  });

  it('switches to the list at once on "Search for any board"', async () => {
    const { result } = renderBluetooth();
    await act(async () => {
      void result.current.connect(undefined, undefined, 'NEEDLE');
      await vi.advanceTimersByTimeAsync(0);
    });

    act(() => result.current.pickerState?.handleSearchAnyBoard?.());
    expect(result.current.pickerState).toMatchObject({ mode: 'list', presented: true });

    // The saved board advertising now is listed, not auto-selected.
    act(() => scanCallbacks[0](null, advert('NEEDLE', 'needle-device')));
    expect(result.current.pickerState?.devices.map((device) => device.deviceId)).toEqual(['needle-device']);
    expect(mockBleManager.connectToDevice).not.toHaveBeenCalled();
  });

  it('keeps the known-board filter through saved-search grace expiry, with an explicit escape', async () => {
    const { result } = renderBluetooth('qa-kilter');
    await act(async () => {
      void result.current.connect(undefined, undefined, 'NEEDLE');
      await vi.advanceTimersByTimeAsync(SERIAL_RECONNECT_GRACE_MS);
    });
    expect(result.current.pickerState).toMatchObject({
      mode: 'list',
      targetBoard: { boardUuid: 'qa-kilter', boardName: 'kilter' },
      showAllBoards: false,
    });
    expect(result.current.pickerState?.handleSearchAnyBoard).toBeInstanceOf(Function);
    act(() => result.current.pickerState?.handleSearchAnyBoard?.());
    expect(result.current.pickerState?.showAllBoards).toBe(true);
  });

  it('makes the saved-search escape reveal all boards as it ends auto-selection', async () => {
    const { result } = renderBluetooth('qa-kilter');
    await act(async () => {
      void result.current.connect(undefined, undefined, 'NEEDLE');
      await vi.advanceTimersByTimeAsync(0);
    });
    act(() => result.current.pickerState?.handleSearchAnyBoard?.());
    expect(result.current.pickerState).toMatchObject({ mode: 'list', showAllBoards: true });
    act(() => scanCallbacks[0](null, advert('NEEDLE', 'needle-device')));
    expect(result.current.pickerState?.showAllBoards).toBe(true);
    expect(mockBleManager.connectToDevice).not.toHaveBeenCalled();
  });

  it('keeps first-connect raw results for resolution and preserves the escape on later scan updates', async () => {
    const { result } = renderBluetooth('qa-kilter');
    await act(async () => {
      void result.current.connect();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.pickerState).toMatchObject({
      mode: 'list',
      targetBoard: { boardUuid: 'qa-kilter', boardName: 'kilter' },
      showAllBoards: false,
    });
    act(() => scanCallbacks[0](null, advert('OTHER', 'other-device')));
    expect(result.current.pickerState?.devices.map((device) => device.deviceId)).toEqual(['other-device']);
    act(() => result.current.pickerState?.handleSearchAnyBoard?.());
    act(() => scanCallbacks[0](null, advert('LATER', 'later-device')));
    expect(result.current.pickerState?.showAllBoards).toBe(true);
    expect(result.current.pickerState?.devices.map((device) => device.deviceId)).toEqual([
      'other-device',
      'later-device',
    ]);
  });

  it('snapshots the target and resets escape for a new session, ignoring an old escape callback', async () => {
    const { result, rerender } = renderHook(
      ({ boardUuid }) => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1, boardUuid }),
      { initialProps: { boardUuid: 'first-board' } },
    );
    let firstConnect: Promise<boolean> = Promise.resolve(true);
    await act(async () => {
      firstConnect = result.current.connect();
      await vi.advanceTimersByTimeAsync(0);
    });
    const oldEscape = result.current.pickerState?.handleSearchAnyBoard;
    rerender({ boardUuid: 'second-board' });
    expect(result.current.pickerState?.targetBoard?.boardUuid).toBe('first-board');
    act(() => oldEscape?.());
    expect(result.current.pickerState?.showAllBoards).toBe(true);
    await act(async () => {
      result.current.pickerState?.handleCancel();
      await vi.advanceTimersByTimeAsync(0);
    });
    await expect(firstConnect).resolves.toBe(false);
    await act(async () => {
      void result.current.connect();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.pickerState).toMatchObject({
      targetBoard: { boardUuid: 'second-board', boardName: 'kilter' },
      showAllBoards: false,
    });
    act(() => oldEscape?.());
    expect(result.current.pickerState?.showAllBoards).toBe(false);
  });

  it('does not constrain an anonymous first connect', async () => {
    const { result } = renderBluetooth('');
    await act(async () => {
      void result.current.connect();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.pickerState?.targetBoard).toBeUndefined();
    expect(result.current.pickerState?.handleSearchAnyBoard).toBeUndefined();
  });

  // #7038: nobody can pick from a list in the background, so the grace window
  // leaves a background tap searching off screen, and a board that turns up later
  // in the scan still connects without the app being opened.
  it('keeps a background tap (Android notification bulb) silent and auto-selecting for the whole scan', async () => {
    mockAppState.currentState = 'background';
    // The link itself is out of scope here: hold it open so only the auto-select
    // is under test.
    mockBleManager.connectToDevice.mockImplementation(() => new Promise(() => {}));
    const { result } = renderBluetooth();
    await act(async () => {
      void result.current.connect(undefined, undefined, 'NEEDLE');
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(result.current.pickerState).toMatchObject({ mode: 'searching', presented: false });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SERIAL_RECONNECT_GRACE_MS + 10_000);
    });
    expect(result.current.pickerState).toMatchObject({ mode: 'searching', presented: false });

    await act(async () => {
      scanCallbacks[0](null, advert('NEEDLE', 'needle-device'));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mockBleManager.connectToDevice).toHaveBeenCalledWith('needle-device', { timeout: 12_000 });
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  // #7038 review: the background decision is made once, at the tap. Opening the
  // app mid-search must not let the grace window end auto-select behind a list
  // nobody can see, or a board that shows up at 12 s reads as "not found".
  it('keeps auto-selecting a background tap after the app opens mid-search', async () => {
    mockAppState.currentState = 'background';
    mockBleManager.connectToDevice.mockImplementation(() => new Promise(() => {}));
    const { result } = renderBluetooth();
    await act(async () => {
      void result.current.connect(undefined, undefined, 'NEEDLE');
      await vi.advanceTimersByTimeAsync(5_000);
    });

    mockAppState.currentState = 'active';
    await act(async () => {
      await vi.advanceTimersByTimeAsync(7_000);
    });

    await act(async () => {
      scanCallbacks[0](null, advert('NEEDLE', 'needle-device'));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mockBleManager.connectToDevice).toHaveBeenCalledWith('needle-device', { timeout: 12_000 });
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('keeps a manually selected picker mounted until its dismissal settles', async () => {
    let failConnection: (error: Error) => void = () => {};
    mockBleManager.connectToDevice.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          failConnection = reject;
        }),
    );
    const { result } = renderBluetooth();
    let connectPromise: Promise<boolean> = Promise.resolve(true);
    await act(async () => {
      connectPromise = result.current.connect();
      await vi.advanceTimersByTimeAsync(0);
    });
    act(() => scanCallbacks[0](null, advert('CHOSEN', 'chosen-device')));
    const picker = result.current.pickerState;
    expect(picker).toMatchObject({ mode: 'list', closing: false });

    await act(async () => {
      picker?.handleSelect('chosen-device');
      picker?.handleSelect('chosen-device');
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.pickerState).toMatchObject({ sessionId: picker?.sessionId, closing: true });
    expect(mockBleManager.connectToDevice).toHaveBeenCalledExactlyOnceWith('chosen-device', { timeout: 12_000 });

    // A connection failure must not interrupt the native dismissal either.
    await act(async () => {
      failConnection(new Error('Connection timed out — board may be powered off'));
      await vi.advanceTimersByTimeAsync(0);
    });
    await expect(connectPromise).resolves.toBe(false);
    expect(result.current.pickerState).toMatchObject({ sessionId: picker?.sessionId, closing: true });
    act(() => picker?.handleClosed());
    expect(result.current.pickerState).toBeNull();
  });

  it('closes the sheet by dismissal, not by unmount, when the saved board is found', async () => {
    // The found board's link fails, so the catch in connect() runs against a
    // sheet that is already closing: it must leave that dismissal alone.
    mockBleManager.connectToDevice.mockRejectedValue(new Error('Connection timed out — board may be powered off'));
    const { result } = renderBluetooth();
    let connectPromise: Promise<boolean> = Promise.resolve(true);
    await act(async () => {
      connectPromise = result.current.connect(undefined, undefined, 'NEEDLE');
      await vi.advanceTimersByTimeAsync(0);
    });

    await act(async () => {
      scanCallbacks[0](null, advert('NEEDLE', 'needle-device'));
      await vi.advanceTimersByTimeAsync(0);
    });
    await expect(connectPromise).resolves.toBe(false);
    expect(mockBleManager.connectToDevice).toHaveBeenCalledOnce();
    expect(mockBleManager.connectToDevice).toHaveBeenCalledWith('needle-device', { timeout: 12_000 });

    // Still mounted and closing: the host clears it once the dismissal settled.
    expect(result.current.pickerState).toMatchObject({ closing: true, mode: 'searching' });
    act(() => result.current.pickerState?.handleClosed());
    expect(result.current.pickerState).toBeNull();
    expect(result.current.loading).toBe(false);
  });

  it('treats a swipe-down while searching as a quiet cancel', async () => {
    const { result } = renderBluetooth();
    let connectPromise: Promise<boolean> = Promise.resolve(true);
    await act(async () => {
      connectPromise = result.current.connect(undefined, undefined, 'NEEDLE');
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.loading).toBe(true);

    await act(async () => {
      result.current.pickerState?.handleCancel();
      await vi.advanceTimersByTimeAsync(0);
    });
    await expect(connectPromise).resolves.toBe(false);
    expect(result.current.pickerState).toBeNull();
    expect(result.current.loading).toBe(false);
    expect(Alert.alert).not.toHaveBeenCalled();
    // A cancel is not a failure (#4547): it reports as 'Bluetooth Connection
    // Cancelled', never as a 'Bluetooth Connection Failed' with a cancel reason.
    expect(mockTrack).toHaveBeenCalledWith(
      'Bluetooth Connection Cancelled',
      expect.objectContaining({ boardName: 'kilter' }),
    );
    expect(mockTrack.mock.calls.map(([eventName]) => eventName)).not.toContain('Bluetooth Connection Failed');

    // The saved board advertising after the cancel connects nothing.
    act(() => scanCallbacks[0](null, advert('NEEDLE', 'needle-device')));
    expect(mockBleManager.connectToDevice).not.toHaveBeenCalled();
  });

  it('keeps searching out of sight when another sheet displaces it, and connects the saved board', async () => {
    mockBleManager.connectToDevice.mockRejectedValue(new Error('Connection timed out — board may be powered off'));
    const { result } = renderBluetooth();
    let connectPromise: Promise<boolean> = Promise.resolve(true);
    await act(async () => {
      connectPromise = result.current.connect(undefined, undefined, 'NEEDLE');
      await vi.advanceTimersByTimeAsync(0);
    });

    act(() => result.current.pickerState?.handleDisplaced());
    expect(result.current.pickerState).toMatchObject({ mode: 'searching', presented: false });
    expect(result.current.loading).toBe(true);

    // The scan is still running: the saved board still gets auto-selected.
    await act(async () => {
      scanCallbacks[0](null, advert('NEEDLE', 'needle-device'));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mockBleManager.connectToDevice).toHaveBeenCalledWith('needle-device', { timeout: 12_000 });
    await expect(connectPromise).resolves.toBe(false);
  });

  it('brings a displaced searching sheet back as the list when the search ends', async () => {
    const { result } = renderBluetooth();
    await act(async () => {
      void result.current.connect(undefined, undefined, 'NEEDLE');
      await vi.advanceTimersByTimeAsync(0);
    });

    act(() => result.current.pickerState?.handleDisplaced());
    expect(result.current.pickerState).toMatchObject({ presented: false });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SERIAL_RECONNECT_GRACE_MS);
    });
    expect(result.current.pickerState).toMatchObject({ mode: 'list', presented: true });
    expect(result.current.loading).toBe(true);
  });

  it("never lets a stale connect's failure settle or close a newer picker", async () => {
    let capturedPicker: DevicePickerFn | null = null;
    let failConnect: (error: Error) => void = () => {};
    vi.mocked(createBluetoothAdapter).mockImplementation(
      (devicePicker) =>
        ({
          ...makeFakeAdapter(),
          requestAndConnect: vi.fn(() => {
            capturedPicker = devicePicker;
            // This connect's own picker; the climber picks from it below.
            void devicePicker(() => {}).catch(() => {});
            return new Promise((_resolve, reject) => {
              failConnect = reject;
            });
          }),
        }) as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    const { result } = renderBluetooth();
    let connectPromise: Promise<boolean> = Promise.resolve(true);
    await act(async () => {
      connectPromise = result.current.connect();
      await vi.advanceTimersByTimeAsync(0);
    });
    const ownSessionId = result.current.pickerState?.sessionId;
    const closeOwnPicker = result.current.pickerState?.handleClosed;
    act(() => result.current.pickerState?.handleSelect('device-1'));
    expect(result.current.pickerState).toMatchObject({ sessionId: ownSessionId, closing: true });

    // A newer picker opens while that connect is still unwinding. Connects can't
    // overlap today (connectInFlightRef), so it is opened through the same picker
    // function; the failure path must still leave it alone.
    let newerPickerSettled = false;
    act(() => {
      void capturedPicker?.(() => {}).then(
        () => (newerPickerSettled = true),
        () => (newerPickerSettled = true),
      );
    });
    const newerSessionId = result.current.pickerState?.sessionId;
    expect(newerSessionId).not.toBe(ownSessionId);
    act(() => closeOwnPicker?.());
    expect(result.current.pickerState).toMatchObject({ sessionId: newerSessionId, closing: false });

    await act(async () => {
      failConnect(new Error('Connection timed out — board may be powered off'));
      await vi.advanceTimersByTimeAsync(0);
    });
    await expect(connectPromise).resolves.toBe(false);
    expect(result.current.pickerState).toMatchObject({ sessionId: newerSessionId, closing: false });
    expect(newerPickerSettled).toBe(false);
  });

  it('still cancels a displaced list, as before', async () => {
    const { result } = renderBluetooth();
    let connectPromise: Promise<boolean> = Promise.resolve(true);
    await act(async () => {
      connectPromise = result.current.connect(undefined, undefined, 'NEEDLE');
      await vi.advanceTimersByTimeAsync(SERIAL_RECONNECT_GRACE_MS);
    });
    expect(result.current.pickerState).toMatchObject({ mode: 'list' });

    await act(async () => {
      result.current.pickerState?.handleDisplaced();
      await vi.advanceTimersByTimeAsync(0);
    });
    await expect(connectPromise).resolves.toBe(false);
    expect(result.current.pickerState).toBeNull();
    expect(result.current.loading).toBe(false);
    expect(Alert.alert).not.toHaveBeenCalled();
  });
});

// #6392: a hidden board picked from a signed-out scan is geometry with uuid ''.
// The backend validates `boardUuid` as a UUID, so sending '' failed the whole
// mutation and a signed-in climber's serial mapping was never saved.
describe('useBoardBluetooth serial recording', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetReactNativePermissionHarness();
    mockBleManager.state.mockResolvedValue('PoweredOn');
  });

  // clearAllMocks keeps return values. mockReset puts the file-level factory
  // back, so a test added after this block never inherits a `request` spy.
  afterEach(() => {
    vi.mocked(getHttpClient).mockReset();
  });

  async function connectAndCaptureRecording(boardUuid: string | undefined) {
    const request = vi.fn().mockResolvedValue({ recordBoardSerial: null });
    vi.mocked(getHttpClient).mockReturnValue({ request } as unknown as ReturnType<typeof getHttpClient>);
    const fakeAdapter = makeFakeAdapter({
      requestAndConnect: vi.fn().mockResolvedValue({ deviceId: 'dev-1', deviceName: 'Kilter Board#751945@3' }),
    });
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      fakeAdapter as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    mockParseApiLevel.mockReturnValue(3);
    mockParseSerialNumber.mockReturnValue('751945');

    const { result } = renderHook(() =>
      useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 7, setIds: '1,20', boardUuid }),
    );
    await act(async () => {
      await result.current.connect();
    });

    await waitFor(() => expect(request).toHaveBeenCalledWith(RECORD_BOARD_SERIAL, expect.anything()));
    const recordCall = request.mock.calls.find(([document]) => document === RECORD_BOARD_SERIAL);
    return recordCall?.[1] as { input: Record<string, unknown> };
  }

  it('records a hidden board by its geometry and sends no uuid', async () => {
    const variables = await connectAndCaptureRecording('');

    // What goes over the wire: JSON drops an undefined field, never an empty one.
    expect(JSON.parse(JSON.stringify(variables))).toEqual({
      input: { serialNumber: '751945', boardName: 'kilter', layoutId: 1, sizeId: 7, setIds: '1,20', apiLevel: 3 },
    });
    // The remembered board keeps the key it always had for a board with no uuid.
    expect(mockLastConnectedBoardStore.setStoredLastConnectedBoard).toHaveBeenCalledWith(
      expect.objectContaining({ configKey: 'kilter::1::7::', serial: '751945' }),
    );
  });

  it("still sends a real board's uuid with the recording", async () => {
    const variables = await connectAndCaptureRecording('11111111-1111-4111-8111-111111111111');

    expect(variables.input).toMatchObject({
      serialNumber: '751945',
      boardUuid: '11111111-1111-4111-8111-111111111111',
    });
  });
});

describe('useBoardBluetooth prepared native pairing (#7122)', () => {
  const currentBoard = { boardName: 'kilter' as const, layoutId: 1, sizeId: 1, boardUuid: 'wall-b' };
  const currentConfigKey = 'kilter::1::1::wall-b';
  type NativeSnapshot = Awaited<ReturnType<typeof getNativeBleConnectedDevice>>;
  let connectedListener: ((payload: { deviceId: string; deviceName?: string }) => void) | null;

  function makePreparedAdapter() {
    return {
      ...makeFakeAdapter(),
      adoptConnection: vi.fn(),
      configureBoard: vi.fn().mockResolvedValue(undefined),
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    resetReactNativePermissionHarness();
    mockAppState.currentState = 'active';
    connectedListener = null;
    mockLastConnectedBoardStore.getStoredLastConnectedBoard.mockReset();
    mockLastConnectedBoardStore.getStoredLastConnectedBoard.mockResolvedValue(null);
    vi.mocked(nativeBleSupportsPreparedConnections).mockReturnValue(true);
    vi.mocked(isNativeIosBleAdapter).mockReturnValue(true);
    vi.mocked(getNativeBleConnectedDevice).mockReset();
    vi.mocked(getNativeBleConnectedDevice).mockResolvedValue(null);
    vi.mocked(subscribeNativeBleConnected).mockImplementation((listener) => {
      connectedListener = listener;
      return { remove: vi.fn() };
    });
    vi.mocked(parseBoardTypeFromDeviceName).mockImplementation((name?: string) =>
      name?.startsWith('Kilter') ? 'kilter' : undefined,
    );
    vi.mocked(parseSerialNumber).mockImplementation((name?: string) => name?.match(/#([^@]+)/)?.[1]);
  });

  afterEach(() => {
    vi.mocked(nativeBleSupportsPreparedConnections).mockReturnValue(false);
    vi.mocked(isNativeIosBleAdapter).mockReturnValue(false);
    vi.mocked(getNativeBleConnectedDevice).mockResolvedValue(null);
    vi.mocked(subscribeNativeBleConnected).mockImplementation(() => null);
    vi.mocked(parseBoardTypeFromDeviceName).mockReset();
    vi.mocked(parseSerialNumber).mockReset();
  });

  it('does not scan or connect when preparation fails', async () => {
    const adapter = makePreparedAdapter();
    adapter.prepareBoardConnection.mockRejectedValue(new Error('Native pairing invalidation failed'));
    vi.mocked(createBluetoothAdapter).mockReturnValue(adapter as unknown as ReturnType<typeof createBluetoothAdapter>);
    const { result } = renderHook(() => useBoardBluetooth(currentBoard));

    await act(async () => {
      expect(await result.current.connect()).toBe(false);
    });

    expect(adapter.requestAndConnect).not.toHaveBeenCalled();
    expect(adapter.configureBoard).not.toHaveBeenCalled();
    expect(result.current.isConnected).toBe(false);
  });

  it.each(['Device selection cancelled', 'Failed to connect to device'])(
    'leaves a failed attempt disconnected despite a buffered old event: %s',
    async (message) => {
      const adapter = makePreparedAdapter();
      adapter.requestAndConnect = vi.fn().mockRejectedValue(new Error(message));
      vi.mocked(createBluetoothAdapter).mockReturnValue(
        adapter as unknown as ReturnType<typeof createBluetoothAdapter>,
      );
      const { result } = renderHook(() => useBoardBluetooth(currentBoard));
      await act(async () => {});

      await act(async () => {
        expect(await result.current.connect()).toBe(false);
        connectedListener?.({ deviceId: 'old-kilter', deviceName: 'Kilter Board' });
      });

      expect(adapter.prepareBoardConnection).toHaveBeenCalledWith(
        expect.objectContaining({ configKey: currentConfigKey }),
      );
      expect(adapter.adoptConnection).not.toHaveBeenCalled();
      expect(adapter.configureBoard).not.toHaveBeenCalled();
      expect(result.current.isConnected).toBe(false);
    },
  );

  it.each([undefined, 'kilter::1::1::wall-a'])(
    'refuses a same-brand native snapshot with another or missing key: %s',
    async (configKey) => {
      vi.mocked(getNativeBleConnectedDevice).mockResolvedValue({
        deviceId: 'old-kilter',
        name: 'Kilter Board',
        configKey,
      });
      const { result } = renderHook(() => useBoardBluetooth(currentBoard));
      await act(async () => {});

      expect(createBluetoothAdapter).not.toHaveBeenCalled();
      expect(result.current.isConnected).toBe(false);
    },
  );

  it.each(['Kilter Board', ''])('adopts the matching native pairing without a known serial: %s', async (name) => {
    const adapter = makePreparedAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(adapter as unknown as ReturnType<typeof createBluetoothAdapter>);
    vi.mocked(getNativeBleConnectedDevice).mockResolvedValue({
      deviceId: 'board-b',
      name,
      configKey: currentConfigKey,
    });
    const { result } = renderHook(() => useBoardBluetooth(currentBoard));
    await act(async () => {});

    expect(adapter.adoptConnection).toHaveBeenCalledWith('board-b');
    expect(adapter.configureBoard).toHaveBeenCalledWith(
      expect.objectContaining({ configKey: currentConfigKey, deviceId: 'board-b' }),
    );
    expect(result.current.isConnected).toBe(true);
  });

  it('uses the current native snapshot instead of the buffered event device', async () => {
    const adapter = makePreparedAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(adapter as unknown as ReturnType<typeof createBluetoothAdapter>);
    const { result } = renderHook(() => useBoardBluetooth(currentBoard));
    await act(async () => {});
    vi.mocked(getNativeBleConnectedDevice).mockResolvedValue({
      deviceId: 'board-b',
      name: 'Kilter Board',
      configKey: currentConfigKey,
    });

    await act(async () => connectedListener?.({ deviceId: 'old-kilter', deviceName: 'Kilter Board' }));

    expect(adapter.adoptConnection).toHaveBeenCalledWith('board-b');
    expect(adapter.adoptConnection).not.toHaveBeenCalledWith('old-kilter');
    expect(result.current.isConnected).toBe(true);
  });

  it('rejects a same-key snapshot requested before a failed connect', async () => {
    let resolveSnapshot!: (snapshot: NativeSnapshot) => void;
    const oldSnapshot = new Promise<NativeSnapshot>((resolve) => {
      resolveSnapshot = resolve;
    });
    vi.mocked(getNativeBleConnectedDevice).mockReturnValueOnce(oldSnapshot);
    const adapter = makePreparedAdapter();
    adapter.requestAndConnect = vi.fn().mockRejectedValue(new Error('Device selection cancelled'));
    vi.mocked(createBluetoothAdapter).mockReturnValue(adapter as unknown as ReturnType<typeof createBluetoothAdapter>);
    const { result } = renderHook(() => useBoardBluetooth(currentBoard));
    await act(async () => {});

    await act(async () => {
      expect(await result.current.connect()).toBe(false);
      resolveSnapshot({ deviceId: 'old-kilter', name: 'Kilter Board', configKey: currentConfigKey });
    });

    expect(adapter.adoptConnection).not.toHaveBeenCalled();
    expect(result.current.isConnected).toBe(false);
  });

  it('does not adopt an event snapshot started during a subsequently cancelled attempt', async () => {
    let resolveSnapshot!: (snapshot: NativeSnapshot) => void;
    const oldSnapshot = new Promise<NativeSnapshot>((resolve) => {
      resolveSnapshot = resolve;
    });
    let finishAvailability!: (available: boolean) => void;
    const availability = new Promise<boolean>((resolve) => {
      finishAvailability = resolve;
    });
    const adapter = { ...makePreparedAdapter(), isAvailable: vi.fn().mockReturnValueOnce(availability) };
    adapter.requestAndConnect = vi.fn().mockRejectedValue(new Error('Device selection cancelled'));
    vi.mocked(createBluetoothAdapter).mockReturnValue(adapter as unknown as ReturnType<typeof createBluetoothAdapter>);
    const { result } = renderHook(() => useBoardBluetooth(currentBoard));
    await act(async () => {});
    vi.mocked(getNativeBleConnectedDevice).mockReturnValueOnce(oldSnapshot);

    let connectResult!: Promise<boolean>;
    await act(async () => {
      connectResult = result.current.connect();
    });
    await act(async () => {
      connectedListener?.({ deviceId: 'old-kilter', deviceName: 'Kilter Board' });
      finishAvailability(true);
    });
    await act(async () => {
      expect(await connectResult).toBe(false);
      resolveSnapshot({ deviceId: 'old-kilter', name: 'Kilter Board', configKey: currentConfigKey });
    });

    expect(adapter.adoptConnection).not.toHaveBeenCalled();
    expect(result.current.isConnected).toBe(false);
  });

  // The iOS Live Activity bulb reconnects to the board native still pairs. A
  // hang-up (for its 10 minutes) and a Disconnect Bluetooth when driving ends
  // release keep that pairing, and the bulb's reconnect is then the climber
  // taking the board back: the app adopts it, or its own bulb and the Live
  // Activity go on saying disconnected over a lit wall. Once a hang-up's 10
  // minutes run out, or when nothing was remembered for the box, the hang-up
  // forgets the pairing and adopts nothing.
  describe('the Live Activity bulb after a release', () => {
    async function adoptedThenReleased(reason: 'driving_ended' | 'user', name = 'Kilter Board') {
      const adapter = makePreparedAdapter();
      vi.mocked(createBluetoothAdapter).mockReturnValue(
        adapter as unknown as ReturnType<typeof createBluetoothAdapter>,
      );
      vi.mocked(getNativeBleConnectedDevice).mockResolvedValue({
        deviceId: 'board-b',
        name,
        configKey: currentConfigKey,
        connectOrigin: 'userConnect',
      });
      const hook = renderHook(() => useBoardBluetooth(currentBoard));
      await act(async () => {});
      expect(hook.result.current.isConnected).toBe(true);
      vi.mocked(getNativeBleConnectedDevice).mockResolvedValue(null);
      await act(async () => {
        await hook.result.current.disconnect(reason);
      });
      expect(hook.result.current.isConnected).toBe(false);
      return { adapter, result: hook.result };
    }

    function bulbReconnects(connectOrigin: string) {
      vi.mocked(getNativeBleConnectedDevice).mockResolvedValue({
        deviceId: 'board-b',
        name: 'Kilter Board',
        configKey: currentConfigKey,
        connectOrigin,
      });
      return act(async () => connectedListener?.({ deviceId: 'board-b', deviceName: 'Kilter Board' }));
    }

    it('keeps the native pairing on a driving-ends release and on a hang-up', async () => {
      const released = await adoptedThenReleased('driving_ended');
      expect(released.adapter.disconnect).toHaveBeenLastCalledWith({ keepBoard: true });
      const hungUp = await adoptedThenReleased('user');
      expect(hungUp.adapter.disconnect).toHaveBeenLastCalledWith({ keepBoard: true });
      // The adopted bare-name Kilter box was remembered by its device id.
      expect(mockLastConnectedBoardStore.setStoredLastConnectedBoard).toHaveBeenCalledWith({
        configKey: currentConfigKey,
        deviceId: 'board-b',
      });
    });

    it('adopts the bulb’s reconnect within 10 minutes of a hang-up', async () => {
      const { adapter, result } = await adoptedThenReleased('user');
      await bulbReconnects('liveActivityIntent');
      expect(adapter.adoptConnection).toHaveBeenCalledTimes(2);
      expect(result.current.isConnected).toBe(true);
      expect(forgetNativeKeptBoard).not.toHaveBeenCalled();
    });

    // Owner's call, 2026-11-02 ("keep the tapped link"): native has no clock
    // for the 10 minutes, so the Lock Screen still offered the tap. The link
    // it made is the climber taking the board back.
    it('adopts the bulb’s reconnect after the 10 minutes ran out and remembers the board again', async () => {
      const { adapter, result } = await adoptedThenReleased('user');
      vi.mocked(mockLastConnectedBoardStore.setStoredLastConnectedBoard).mockClear();
      const afterTenMinutes = Date.now() + HANG_UP_REMEMBER_MS;
      const clock = vi.spyOn(Date, 'now').mockReturnValue(afterTenMinutes);
      try {
        await bulbReconnects('liveActivityIntent');
      } finally {
        clock.mockRestore();
      }
      expect(adapter.adoptConnection).toHaveBeenCalledTimes(2);
      expect(result.current.isConnected).toBe(true);
      expect(forgetNativeKeptBoard).not.toHaveBeenCalled();
      // Renewed with a fresh stamp, then held again: no stamp, as after any reconnect.
      expect(mockLastConnectedBoardStore.setStoredLastConnectedBoard).toHaveBeenCalledWith({
        configKey: currentConfigKey,
        deviceId: 'board-b',
        forgetAfter: afterTenMinutes + HANG_UP_REMEMBER_MS,
      });
      expect(mockLastConnectedBoardStore.setStoredLastConnectedBoard).toHaveBeenLastCalledWith({
        configKey: currentConfigKey,
        deviceId: 'board-b',
      });
      expect(mockLastConnectedBoardStore.clearStoredLastConnectedBoard).not.toHaveBeenCalled();
      expect(result.current.reconnectDeviceIdForCurrentBoard).toBe('board-b');
    });

    // On screen, or JS waking with its timer overdue: the expiry asks native
    // first, and adopts the bulb's link without waiting for a foreground.
    it('adopts a bulb reconnect the expiry timer finds, with no foreground or connected event', async () => {
      vi.useFakeTimers();
      try {
        const { adapter, result } = await adoptedThenReleased('user');
        vi.mocked(getNativeBleConnectedDevice).mockResolvedValue({
          deviceId: 'board-b',
          name: 'Kilter Board',
          configKey: currentConfigKey,
          connectOrigin: 'liveActivityIntent',
        });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(HANG_UP_REMEMBER_MS);
        });
        expect(adapter.adoptConnection).toHaveBeenCalledTimes(2);
        expect(result.current.isConnected).toBe(true);
        expect(forgetNativeKeptBoard).not.toHaveBeenCalled();
        expect(result.current.reconnectDeviceIdForCurrentBoard).toBe('board-b');
      } finally {
        vi.useRealTimers();
      }
    });

    it('forgets the native pairing when the 10 minutes run out with nothing connected', async () => {
      vi.useFakeTimers();
      try {
        const { result } = await adoptedThenReleased('user');
        await act(async () => {
          await vi.advanceTimersByTimeAsync(HANG_UP_REMEMBER_MS);
        });
        expect(result.current.isConnected).toBe(false);
        expect(forgetNativeKeptBoard).toHaveBeenCalledOnce();
        expect(result.current.reconnectDeviceIdForCurrentBoard).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    describe('on launch after the 10 minutes ran out', () => {
      const expiredStamp = () => ({
        configKey: currentConfigKey,
        deviceId: 'board-b',
        forgetAfter: Date.now() - 1,
      });

      function nativeHolds(connectOrigin: string) {
        return {
          deviceId: 'board-b',
          name: 'Kilter Board',
          configKey: currentConfigKey,
          connectOrigin,
        };
      }

      function deferredNativeAnswer() {
        let answer: (device: NativeSnapshot) => void = () => {};
        const promise = new Promise<NativeSnapshot>((resolve) => {
          answer = resolve;
        });
        return { promise, answer };
      }

      beforeEach(() => {
        const adapter = makePreparedAdapter();
        vi.mocked(createBluetoothAdapter).mockReturnValue(
          adapter as unknown as ReturnType<typeof createBluetoothAdapter>,
        );
        // Native's plain disconnect forgets the pairing and drops its link.
        vi.mocked(forgetNativeKeptBoard).mockImplementation(async () => {
          vi.mocked(getNativeBleConnectedDevice).mockResolvedValue(null);
          return true;
        });
      });

      afterEach(() => {
        vi.mocked(forgetNativeKeptBoard).mockImplementation(async () => false);
      });

      it('adopts the link a Lock Screen tap made, remembers the board again and keeps the native pairing', async () => {
        mockLastConnectedBoardStore.getStoredLastConnectedBoard.mockResolvedValue(expiredStamp());
        vi.mocked(getNativeBleConnectedDevice).mockResolvedValue(nativeHolds('liveActivityIntent'));
        const { result } = renderHook(() => useBoardBluetooth(currentBoard));
        await act(async () => {});

        expect(result.current.isConnected).toBe(true);
        expect(forgetNativeKeptBoard).not.toHaveBeenCalled();
        expect(mockLastConnectedBoardStore.setStoredLastConnectedBoard).toHaveBeenCalledWith({
          configKey: currentConfigKey,
          deviceId: 'board-b',
          forgetAfter: expect.any(Number),
        });
        expect(mockLastConnectedBoardStore.setStoredLastConnectedBoard).toHaveBeenLastCalledWith({
          configKey: currentConfigKey,
          deviceId: 'board-b',
        });
        expect(result.current.reconnectDeviceIdForCurrentBoard).toBe('board-b');
      });

      it('forgets the board and the native pairing when nothing is connected', async () => {
        mockLastConnectedBoardStore.getStoredLastConnectedBoard.mockResolvedValue(expiredStamp());
        const { result } = renderHook(() => useBoardBluetooth(currentBoard));
        await act(async () => {});

        expect(result.current.isConnected).toBe(false);
        expect(forgetNativeKeptBoard).toHaveBeenCalledOnce();
        expect(mockLastConnectedBoardStore.setStoredLastConnectedBoard).not.toHaveBeenCalled();
        expect(result.current.reconnectDeviceIdForCurrentBoard).toBeNull();
      });

      it('forgets the native pairing and adopts nothing when the link is not the bulb’s', async () => {
        mockLastConnectedBoardStore.getStoredLastConnectedBoard.mockResolvedValue(expiredStamp());
        vi.mocked(getNativeBleConnectedDevice).mockResolvedValue(nativeHolds('restored'));
        const { result } = renderHook(() => useBoardBluetooth(currentBoard));
        await act(async () => {});

        expect(result.current.isConnected).toBe(false);
        expect(forgetNativeKeptBoard).toHaveBeenCalledOnce();
        expect(result.current.reconnectDeviceIdForCurrentBoard).toBeNull();
      });

      // The adoption check can land before native answers the expiry; JS
      // memory has already let the board go by then.
      it('adopts nothing but the bulb’s link while the expiry waits on native', async () => {
        mockLastConnectedBoardStore.getStoredLastConnectedBoard.mockResolvedValue(expiredStamp());
        const expiryAnswer = deferredNativeAnswer();
        vi.mocked(getNativeBleConnectedDevice)
          .mockReturnValueOnce(expiryAnswer.promise)
          .mockResolvedValue(nativeHolds('restored'));
        const { result } = renderHook(() => useBoardBluetooth(currentBoard));
        await act(async () => {});

        expect(result.current.isConnected).toBe(false);
        expect(forgetNativeKeptBoard).toHaveBeenCalledOnce();
        await act(async () => expiryAnswer.answer(nativeHolds('restored')));
        expect(forgetNativeKeptBoard).toHaveBeenCalledOnce();
      });

      it('takes the bulb’s link back while the expiry waits on native, and native’s late answer changes nothing', async () => {
        mockLastConnectedBoardStore.getStoredLastConnectedBoard.mockResolvedValue(expiredStamp());
        const expiryAnswer = deferredNativeAnswer();
        vi.mocked(getNativeBleConnectedDevice)
          .mockReturnValueOnce(expiryAnswer.promise)
          .mockResolvedValue(nativeHolds('liveActivityIntent'));
        const { result } = renderHook(() => useBoardBluetooth(currentBoard));
        await act(async () => {});
        expect(result.current.isConnected).toBe(true);

        await act(async () => expiryAnswer.answer(nativeHolds('liveActivityIntent')));
        expect(result.current.isConnected).toBe(true);
        expect(forgetNativeKeptBoard).not.toHaveBeenCalled();
        // Held: the board stays stored with no stamp.
        expect(mockLastConnectedBoardStore.setStoredLastConnectedBoard).toHaveBeenLastCalledWith({
          configKey: currentConfigKey,
          deviceId: 'board-b',
        });
      });

      it('adopts a later native link by the usual rules once native has answered', async () => {
        mockLastConnectedBoardStore.getStoredLastConnectedBoard.mockResolvedValue(expiredStamp());
        const { result } = renderHook(() => useBoardBluetooth(currentBoard));
        await act(async () => {});
        expect(forgetNativeKeptBoard).toHaveBeenCalledOnce();

        vi.mocked(getNativeBleConnectedDevice).mockResolvedValue(nativeHolds('restored'));
        await act(async () => connectedListener?.({ deviceId: 'board-b', deviceName: 'Kilter Board' }));
        expect(result.current.isConnected).toBe(true);
        expect(forgetNativeKeptBoard).toHaveBeenCalledOnce();
      });

      it('takes nothing back from an answer that a connect overtook', async () => {
        mockLastConnectedBoardStore.getStoredLastConnectedBoard.mockResolvedValue(expiredStamp());
        const adapter = makePreparedAdapter();
        adapter.prepareBoardConnection.mockRejectedValue(new Error('Native pairing invalidation failed'));
        vi.mocked(createBluetoothAdapter).mockReturnValue(
          adapter as unknown as ReturnType<typeof createBluetoothAdapter>,
        );
        const expiryAnswer = deferredNativeAnswer();
        vi.mocked(getNativeBleConnectedDevice).mockReturnValueOnce(expiryAnswer.promise);
        const { result } = renderHook(() => useBoardBluetooth(currentBoard));
        await act(async () => {});
        await act(async () => {
          expect(await result.current.connect()).toBe(false);
        });

        await act(async () => expiryAnswer.answer(nativeHolds('liveActivityIntent')));
        expect(mockLastConnectedBoardStore.setStoredLastConnectedBoard).not.toHaveBeenCalled();
        expect(result.current.reconnectDeviceIdForCurrentBoard).toBeNull();
        expect(result.current.isConnected).toBe(false);
      });
    });

    it('adopts the bulb’s reconnect after a driving-ends release', async () => {
      const { adapter, result } = await adoptedThenReleased('driving_ended');
      await bulbReconnects('liveActivityIntent');
      expect(adapter.adoptConnection).toHaveBeenCalledTimes(2);
      expect(result.current.isConnected).toBe(true);
    });

    it('adopts no other native connect after a driving-ends release', async () => {
      const { adapter, result } = await adoptedThenReleased('driving_ended');
      await bulbReconnects('restored');
      expect(adapter.adoptConnection).toHaveBeenCalledTimes(1);
      expect(result.current.isConnected).toBe(false);
    });

    // Native keeps the hung-up board's LED map and, on a bulb reconnect,
    // lights the queue's current climb, which names no board. With the route
    // on another board that tap would light the old wall with the new board's
    // climbs (#7122), so the switch forgets the pairing. The JS handle stays.
    it('forgets a hang-up’s pairing once the route shows another board, and keeps the board for a walk back', async () => {
      const adapter = makePreparedAdapter();
      vi.mocked(createBluetoothAdapter).mockReturnValue(
        adapter as unknown as ReturnType<typeof createBluetoothAdapter>,
      );
      vi.mocked(getNativeBleConnectedDevice).mockResolvedValue({
        deviceId: 'board-b',
        name: 'Kilter Board',
        configKey: currentConfigKey,
        connectOrigin: 'userConnect',
      });
      const hook = renderHook((board: typeof currentBoard) => useBoardBluetooth(board), {
        initialProps: currentBoard,
      });
      await act(async () => {});
      expect(hook.result.current.isConnected).toBe(true);
      vi.mocked(getNativeBleConnectedDevice).mockResolvedValue(null);
      await act(async () => {
        await hook.result.current.disconnect('user');
      });
      expect(adapter.disconnect).toHaveBeenLastCalledWith({ keepBoard: true });
      expect(forgetNativeKeptBoard).not.toHaveBeenCalled();

      vi.mocked(forgetNativeKeptBoard).mockResolvedValueOnce(true);
      hook.rerender({ ...currentBoard, boardUuid: 'wall-c' });
      await act(async () => {});
      expect(forgetNativeKeptBoard).toHaveBeenCalledOnce();
      // The Live Activity card redraws off the forgotten pairing.
      expect(hook.result.current.nativeBoardForgets).toBe(1);

      // Back on the hung-up board within the 10 minutes: the app still
      // reconnects silently, but a bulb reconnect is no longer the climber
      // taking a kept board back.
      hook.rerender(currentBoard);
      await act(async () => {});
      expect(hook.result.current.reconnectDeviceIdForCurrentBoard).toBe('board-b');
      await bulbReconnects('liveActivityIntent');
      expect(adapter.adoptConnection).toHaveBeenCalledTimes(1);
      expect(hook.result.current.isConnected).toBe(false);

      // A third board doesn't forget the same pairing again.
      hook.rerender({ ...currentBoard, boardUuid: 'wall-d' });
      await act(async () => {});
      expect(forgetNativeKeptBoard).toHaveBeenCalledOnce();
    });

    async function hungUpWithRoute() {
      const adapter = makePreparedAdapter();
      vi.mocked(createBluetoothAdapter).mockReturnValue(
        adapter as unknown as ReturnType<typeof createBluetoothAdapter>,
      );
      vi.mocked(getNativeBleConnectedDevice).mockResolvedValue({
        deviceId: 'board-b',
        name: 'Kilter Board',
        configKey: currentConfigKey,
        connectOrigin: 'userConnect',
      });
      const hook = renderHook((board: typeof currentBoard) => useBoardBluetooth(board), {
        initialProps: currentBoard,
      });
      await act(async () => {});
      expect(hook.result.current.isConnected).toBe(true);
      vi.mocked(getNativeBleConnectedDevice).mockResolvedValue(null);
      await act(async () => {
        await hook.result.current.disconnect('user');
      });
      expect(adapter.disconnect).toHaveBeenLastCalledWith({ keepBoard: true });
      return { adapter, hook };
    }

    // The switch's native forget failed (forgetNativeKeptBoard resolves false),
    // so native still pairs the board, but the release is no longer settled.
    // The take-back the expiry confirms must still be adopted, or the board is
    // renewed every 10 minutes while the bulb keeps the wall lit.
    it('adopts a take-back after the 10 minutes when a board switch failed to forget natively', async () => {
      vi.useFakeTimers();
      try {
        const { adapter, hook } = await hungUpWithRoute();
        hook.rerender({ ...currentBoard, boardUuid: 'wall-c' });
        await act(async () => {});
        expect(forgetNativeKeptBoard).toHaveBeenCalledOnce();
        hook.rerender(currentBoard);
        await act(async () => {});

        vi.mocked(getNativeBleConnectedDevice).mockResolvedValue({
          deviceId: 'board-b',
          name: 'Kilter Board',
          configKey: currentConfigKey,
          connectOrigin: 'liveActivityIntent',
        });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(HANG_UP_REMEMBER_MS);
        });
        expect(adapter.adoptConnection).toHaveBeenCalledTimes(2);
        expect(hook.result.current.isConnected).toBe(true);
        expect(forgetNativeKeptBoard).toHaveBeenCalledOnce();
        expect(mockLastConnectedBoardStore.setStoredLastConnectedBoard).toHaveBeenLastCalledWith({
          configKey: currentConfigKey,
          deviceId: 'board-b',
        });
      } finally {
        vi.useRealTimers();
      }
    });

    // A silent reconnect to the hung-up board is still running when the route
    // moves, so the switch can't forget yet. It fails before its preparation
    // (Bluetooth off), which leaves native pairing the old board: the switch
    // forgets it once the connect settles.
    it('forgets a hang-up’s pairing once a connect that overlapped the switch fails before preparation', async () => {
      const { adapter, hook } = await hungUpWithRoute();
      let finishAvailability!: (available: boolean) => void;
      adapter.isAvailable = vi.fn().mockReturnValueOnce(
        new Promise<boolean>((resolve) => {
          finishAvailability = resolve;
        }),
      );
      let connectResult!: Promise<boolean>;
      await act(async () => {
        connectResult = hook.result.current.connect();
      });
      expect(adapter.isAvailable).toHaveBeenCalledOnce();

      hook.rerender({ ...currentBoard, boardUuid: 'wall-c' });
      await act(async () => {});
      expect(forgetNativeKeptBoard).not.toHaveBeenCalled();

      await act(async () => {
        finishAvailability(false);
        expect(await connectResult).toBe(false);
      });
      expect(adapter.prepareBoardConnection).not.toHaveBeenCalled();
      expect(forgetNativeKeptBoard).toHaveBeenCalledOnce();
    });

    it('keeps a hang-up’s pairing while no board is in view', async () => {
      const adapter = makePreparedAdapter();
      vi.mocked(createBluetoothAdapter).mockReturnValue(
        adapter as unknown as ReturnType<typeof createBluetoothAdapter>,
      );
      vi.mocked(getNativeBleConnectedDevice).mockResolvedValue({
        deviceId: 'board-b',
        name: 'Kilter Board',
        configKey: currentConfigKey,
        connectOrigin: 'userConnect',
      });
      type HookOptions = Parameters<typeof useBoardBluetooth>[0];
      const initialProps: HookOptions = currentBoard;
      const hook = renderHook((board: HookOptions) => useBoardBluetooth(board), { initialProps });
      await act(async () => {});
      vi.mocked(getNativeBleConnectedDevice).mockResolvedValue(null);
      await act(async () => {
        await hook.result.current.disconnect('user');
      });
      hook.rerender({});
      await act(async () => {});
      expect(forgetNativeKeptBoard).not.toHaveBeenCalled();
    });

    it('forgets a hang-up’s pairing for another board on launch', async () => {
      mockLastConnectedBoardStore.getStoredLastConnectedBoard.mockResolvedValue({
        configKey: 'kilter::1::1::wall-a',
        deviceId: 'board-a',
        forgetAfter: Date.now() + HANG_UP_REMEMBER_MS / 2,
      });
      const { result } = renderHook(() => useBoardBluetooth(currentBoard));
      await act(async () => {});
      expect(forgetNativeKeptBoard).toHaveBeenCalledOnce();
      // Native forgot nothing (an older binary): the card has nothing to redraw.
      expect(result.current.nativeBoardForgets).toBe(0);
    });

    it('leaves a driving-ends release’s pairing across a board switch (still #7122)', async () => {
      const adapter = makePreparedAdapter();
      vi.mocked(createBluetoothAdapter).mockReturnValue(
        adapter as unknown as ReturnType<typeof createBluetoothAdapter>,
      );
      vi.mocked(getNativeBleConnectedDevice).mockResolvedValue({
        deviceId: 'board-b',
        name: 'Kilter Board',
        configKey: currentConfigKey,
        connectOrigin: 'userConnect',
      });
      const hook = renderHook((board: typeof currentBoard) => useBoardBluetooth(board), {
        initialProps: currentBoard,
      });
      await act(async () => {});
      vi.mocked(getNativeBleConnectedDevice).mockResolvedValue(null);
      await act(async () => {
        await hook.result.current.disconnect('driving_ended');
      });
      hook.rerender({ ...currentBoard, boardUuid: 'wall-c' });
      await act(async () => {});
      expect(forgetNativeKeptBoard).not.toHaveBeenCalled();
    });

    it('forgets the pairing on a hang-up of a box nothing remembers and adopts nothing, the bulb included', async () => {
      // A nameless native pairing with nothing remembered for it in JS.
      const { adapter, result } = await adoptedThenReleased('user', '');
      expect(adapter.disconnect).toHaveBeenLastCalledWith({ keepBoard: false });
      await bulbReconnects('liveActivityIntent');
      expect(adapter.adoptConnection).toHaveBeenCalledTimes(1);
      expect(result.current.isConnected).toBe(false);
    });
  });
});

// Plan item 2 (2026-11): a hang-up used to forget the board, so the tap that
// undoes a slip opened the board picker (91% silent reconnects became 75%
// picker attempts). Now it keeps the board for 10 minutes. A wrong-box connect
// and a sign-out still forget at once.
describe('useBoardBluetooth a hang-up keeps the board for 10 minutes', () => {
  type BluetoothProps = Parameters<typeof useBoardBluetooth>[0];
  const kilterBoard: BluetoothProps = { boardName: 'kilter', layoutId: 1, sizeId: 1 };
  const kilterKey = 'kilter::1::1::';
  const now = new Date('2026-11-02T10:00:00.000Z').getTime();
  const forgetAfter = now + HANG_UP_REMEMBER_MS;

  let requestAndConnect: ReturnType<typeof vi.fn>;
  let dropLink: (() => void) | null;
  // A fake adapter whose link the test can drop.
  function makeDroppableAdapter() {
    return {
      ...makeFakeAdapter({ requestAndConnect }),
      onDisconnect: vi.fn((callback: () => void) => {
        dropLink = callback;
        return () => {};
      }),
    };
  }
  let adapter: ReturnType<typeof makeDroppableAdapter>;

  beforeEach(async () => {
    vi.clearAllMocks();
    resetReactNativePermissionHarness();
    mockBleManager.state.mockResolvedValue('PoweredOn');
    vi.mocked(parseSerialNumber).mockImplementation((name?: string) => name?.match(/#([^@]+)/)?.[1]);
    const actualAurora = await vi.importActual<typeof import('@boardsesh/ble-protocol/aurora')>(
      '@boardsesh/ble-protocol/aurora',
    );
    vi.mocked(parseBoardTypeFromDeviceName).mockImplementation(actualAurora.parseBoardTypeFromDeviceName);
    mockLastConnectedBoardStore.getStoredLastConnectedBoard.mockReset();
    mockLastConnectedBoardStore.getStoredLastConnectedBoard.mockResolvedValue(null);
    mockLastConnectedBoardStore.setStoredLastConnectedBoard.mockReset();
    mockLastConnectedBoardStore.setStoredLastConnectedBoard.mockResolvedValue(undefined);
    mockLastConnectedBoardStore.clearStoredLastConnectedBoard.mockReset();
    mockLastConnectedBoardStore.clearStoredLastConnectedBoard.mockResolvedValue(undefined);
    mockKnownBoardDevicesStore.getStoredKnownBoardDevices.mockReset();
    mockKnownBoardDevicesStore.getStoredKnownBoardDevices.mockResolvedValue([]);
    mockKnownBoardDevicesStore.setStoredKnownBoardDevices.mockReset();
    mockKnownBoardDevicesStore.setStoredKnownBoardDevices.mockResolvedValue(undefined);
    mockAppState.currentState = 'active';
    dropLink = null;
    requestAndConnect = vi.fn().mockResolvedValue({ deviceId: 'kilter-123', deviceName: 'Kilter Board#123@3' });
    adapter = makeDroppableAdapter();
    vi.mocked(createBluetoothAdapter).mockReturnValue(adapter as unknown as ReturnType<typeof createBluetoothAdapter>);
    vi.useFakeTimers();
    vi.setSystemTime(now);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.mocked(parseSerialNumber).mockReset();
    vi.mocked(parseBoardTypeFromDeviceName).mockReset();
  });

  async function connectedThenHungUp(props: Partial<BluetoothProps> = {}) {
    const hook = renderHook(() => useBoardBluetooth({ ...kilterBoard, ...props }));
    await act(async () => {
      await hook.result.current.connect();
    });
    expect(hook.result.current.isConnected).toBe(true);
    await act(async () => {
      await hook.result.current.disconnect();
    });
    expect(hook.result.current.isConnected).toBe(false);
    return hook;
  }

  function comeBackToTheApp() {
    const listeners = vi.mocked(mockAppState.addEventListener).mock.calls as unknown as Array<
      [string, (appState: string) => void]
    >;
    act(() => {
      for (const [, listener] of listeners) listener('active');
    });
  }

  it('keeps the board remembered, stamped 10 minutes out, and frees it keeping the native pairing', async () => {
    const onConnectionEnded = vi.fn();
    const { result } = await connectedThenHungUp({ onConnectionEnded });

    // The same release as before: the board is let go and the event says so.
    expect(onConnectionEnded).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ reason: 'user', disconnectTrigger: 'explicit_user' }),
    );
    expect(adapter.disconnect).toHaveBeenLastCalledWith({ keepBoard: true });
    expect(mockLastConnectedBoardStore.setStoredLastConnectedBoard).toHaveBeenLastCalledWith({
      configKey: kilterKey,
      serial: '123',
      forgetAfter,
    });
    expect(mockKnownBoardDevicesStore.setStoredKnownBoardDevices).toHaveBeenLastCalledWith([
      { configKey: kilterKey, serial: '123', forgetAfter },
    ]);
    expect(mockLastConnectedBoardStore.clearStoredLastConnectedBoard).not.toHaveBeenCalled();
    expect(forgetNativeKeptBoard).not.toHaveBeenCalled();
    expect(result.current.reconnectSerialForCurrentBoard).toBe('123');
    expect(result.current.hasRememberedDeviceForConfigKey(kilterKey)).toBe(true);
  });

  it('reconnects silently to the same box within the 10 minutes, and the reconnect clears the stamp', async () => {
    const { result } = await connectedThenHungUp();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(HANG_UP_REMEMBER_MS - 1);
    });
    expect(result.current.reconnectSerialForCurrentBoard).toBe('123');

    // The bulb tap passes the remembered serial: the adapter searches for that
    // box and selects it, with no board list.
    await act(async () => {
      await result.current.connect(undefined, undefined, result.current.reconnectSerialForCurrentBoard ?? undefined);
    });
    expect(requestAndConnect).toHaveBeenLastCalledWith('123', undefined);
    expect(mockTrack).toHaveBeenLastCalledWith('Bluetooth Connection Success', expect.anything());
    expect(mockTrack).toHaveBeenCalledWith('Bluetooth Scan Started', expect.objectContaining({ reconnect: true }));
    expect(result.current.isConnected).toBe(true);
    expect(mockLastConnectedBoardStore.setStoredLastConnectedBoard).toHaveBeenLastCalledWith({
      configKey: kilterKey,
      serial: '123',
    });

    // Held again: the old stamp no longer runs anything out.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(HANG_UP_REMEMBER_MS);
    });
    expect(result.current.reconnectSerialForCurrentBoard).toBe('123');
    expect(forgetNativeKeptBoard).not.toHaveBeenCalled();
  });

  it('forgets the board when the 10 minutes run out, natively too, so the next tap opens the board list', async () => {
    const { result } = await connectedThenHungUp();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(HANG_UP_REMEMBER_MS);
    });

    expect(result.current.reconnectSerialForCurrentBoard).toBeNull();
    expect(result.current.hasRememberedDeviceForConfigKey(kilterKey)).toBe(false);
    expect(mockLastConnectedBoardStore.clearStoredLastConnectedBoard).toHaveBeenCalledOnce();
    expect(mockKnownBoardDevicesStore.setStoredKnownBoardDevices).toHaveBeenLastCalledWith([]);
    expect(forgetNativeKeptBoard).toHaveBeenCalledOnce();

    await act(async () => {
      await result.current.connect(undefined, undefined, result.current.reconnectSerialForCurrentBoard ?? undefined);
    });
    expect(requestAndConnect).toHaveBeenLastCalledWith(undefined, undefined);
    expect(mockTrack).toHaveBeenCalledWith('Bluetooth Scan Started', expect.objectContaining({ reconnect: false }));
  });

  it('opens the board list for a tap that read its target before the expiry timer ran', async () => {
    const { result } = await connectedThenHungUp();
    const staleSerial = result.current.reconnectSerialForCurrentBoard ?? undefined;
    expect(staleSerial).toBe('123');

    // The clock passed the stamp while JS timers were paused (a suspended app,
    // Android's paused activity): the expiry timer has not run.
    vi.setSystemTime(forgetAfter + 1_000);
    await act(async () => {
      await result.current.connect(undefined, undefined, staleSerial);
    });

    expect(requestAndConnect).toHaveBeenLastCalledWith(undefined, undefined);
    expect(mockTrack).toHaveBeenCalledWith('Bluetooth Scan Started', expect.objectContaining({ reconnect: false }));
    expect(forgetNativeKeptBoard).toHaveBeenCalledOnce();
  });

  it('checks again when the app comes back to the foreground', async () => {
    const { result } = await connectedThenHungUp();
    vi.setSystemTime(forgetAfter);

    comeBackToTheApp();

    expect(result.current.reconnectSerialForCurrentBoard).toBeNull();
    // Native forgets once it has said no Lock Screen tap took the board back.
    await act(async () => {});
    expect(forgetNativeKeptBoard).toHaveBeenCalledOnce();
  });

  it('forgets a stamp that ran out while the app was closed', async () => {
    mockLastConnectedBoardStore.getStoredLastConnectedBoard.mockResolvedValueOnce({
      configKey: kilterKey,
      serial: '123',
      forgetAfter: now - 1,
    });
    const { result } = renderHook(() => useBoardBluetooth(kilterBoard));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(result.current.reconnectSerialForCurrentBoard).toBeNull();
    expect(mockLastConnectedBoardStore.clearStoredLastConnectedBoard).toHaveBeenCalledOnce();
    expect(forgetNativeKeptBoard).toHaveBeenCalledOnce();
  });

  it('drops a per-board handle whose stamp ran out while the app was closed', async () => {
    const moonKey = 'moonboard::1::1::';
    mockKnownBoardDevicesStore.getStoredKnownBoardDevices.mockResolvedValueOnce([
      { configKey: kilterKey, serial: '123', forgetAfter: now - 1 },
      { configKey: moonKey, deviceId: 'moon-b' },
    ]);
    const { result } = renderHook(() => useBoardBluetooth(kilterBoard));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(result.current.reconnectSerialForCurrentBoard).toBeNull();
    expect(result.current.hasRememberedDeviceForConfigKey(kilterKey)).toBe(false);
    expect(result.current.hasRememberedDeviceForConfigKey(moonKey)).toBe(true);
  });

  it('keeps a driving-ends release remembered with no limit', async () => {
    const { result } = renderHook(() => useBoardBluetooth(kilterBoard));
    await act(async () => {
      await result.current.connect();
    });
    await act(async () => {
      await result.current.disconnect('driving_ended');
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2 * HANG_UP_REMEMBER_MS);
    });

    expect(adapter.disconnect).toHaveBeenLastCalledWith({ keepBoard: true });
    expect(result.current.reconnectSerialForCurrentBoard).toBe('123');
    expect(mockLastConnectedBoardStore.setStoredLastConnectedBoard).toHaveBeenLastCalledWith({
      configKey: kilterKey,
      serial: '123',
    });
  });

  describe('forgets at once', () => {
    it('on a hang-up from a box picked through "Connect anyway"', async () => {
      const { result } = await connectedThenHungUp({ getConnectedViaMismatchOverride: () => true });

      expect(adapter.disconnect).toHaveBeenLastCalledWith({ keepBoard: false });
      expect(result.current.reconnectSerialForCurrentBoard).toBeNull();
      expect(mockLastConnectedBoardStore.clearStoredLastConnectedBoard).toHaveBeenCalledOnce();
      expect(mockKnownBoardDevicesStore.setStoredKnownBoardDevices).toHaveBeenLastCalledWith([]);
    });

    it('on a hang-up from a box advertising another board type', async () => {
      requestAndConnect.mockResolvedValue({ deviceId: 'tension-77', deviceName: 'Tension Board#77@3' });
      const { result } = await connectedThenHungUp();

      expect(adapter.disconnect).toHaveBeenLastCalledWith({ keepBoard: false });
      expect(result.current.reconnectSerialForCurrentBoard).toBeNull();
      expect(mockLastConnectedBoardStore.clearStoredLastConnectedBoard).toHaveBeenCalledOnce();
    });

    it('on a sign-out after a hang-up, the native pairing included', async () => {
      const { result } = await connectedThenHungUp();
      await act(async () => {
        await forgetRememberedBoardsOnSignOut();
      });

      expect(result.current.reconnectSerialForCurrentBoard).toBeNull();
      expect(result.current.hasRememberedDeviceForConfigKey(kilterKey)).toBe(false);
      expect(mockKnownBoardDevicesStore.setStoredKnownBoardDevices).toHaveBeenLastCalledWith([]);
      expect(forgetNativeKeptBoard).toHaveBeenCalledOnce();
    });

    it('on a sign-out after a link drop, which keeps a board with no limit', async () => {
      const { result } = renderHook(() => useBoardBluetooth(kilterBoard));
      await act(async () => {
        await result.current.connect();
      });
      act(() => dropLink?.());
      expect(result.current.isConnected).toBe(false);
      expect(result.current.reconnectSerialForCurrentBoard).toBe('123');

      await act(async () => {
        await forgetRememberedBoardsOnSignOut();
      });
      expect(result.current.reconnectSerialForCurrentBoard).toBeNull();
    });

    it('on a sign-out while connected, leaving the native side to the link’s own teardown', async () => {
      const { result } = renderHook(() => useBoardBluetooth(kilterBoard));
      await act(async () => {
        await result.current.connect();
      });
      await act(async () => {
        await forgetRememberedBoardsOnSignOut();
      });

      expect(result.current.reconnectSerialForCurrentBoard).toBeNull();
      expect(forgetNativeKeptBoard).not.toHaveBeenCalled();
      // Nothing is left to keep: the hang-up that follows forgets too.
      await act(async () => {
        await result.current.disconnect();
      });
      expect(adapter.disconnect).toHaveBeenLastCalledWith({ keepBoard: false });
    });
  });
});

// Plan item 3 (2026-11): a serial-less Kilter-built box (`Kilter Board`, no
// `#serial`) was never remembered, so every tap on one opened the board list.
// It is now remembered by its BLE device id, as a MoonBoard is.
describe('useBoardBluetooth remembers a serial-less Kilter-built box', () => {
  const wallKey = 'kilter::1::1::wall-a';

  beforeEach(async () => {
    vi.clearAllMocks();
    resetReactNativePermissionHarness();
    mockBleManager.state.mockResolvedValue('PoweredOn');
    mockParseSerialNumber.mockImplementation((name?: string) => name?.match(/#([^@]+)/)?.[1]);
    const actualAurora = await vi.importActual<typeof import('@boardsesh/ble-protocol/aurora')>(
      '@boardsesh/ble-protocol/aurora',
    );
    vi.mocked(parseBoardTypeFromDeviceName).mockImplementation(actualAurora.parseBoardTypeFromDeviceName);
    mockLastConnectedBoardStore.getStoredLastConnectedBoard.mockReset();
    mockLastConnectedBoardStore.getStoredLastConnectedBoard.mockResolvedValue(null);
    mockLastConnectedBoardStore.setStoredLastConnectedBoard.mockReset();
    mockLastConnectedBoardStore.setStoredLastConnectedBoard.mockResolvedValue(undefined);
    mockKnownBoardDevicesStore.getStoredKnownBoardDevices.mockReset();
    mockKnownBoardDevicesStore.getStoredKnownBoardDevices.mockResolvedValue([]);
    mockAppState.currentState = 'active';
  });

  afterEach(() => {
    mockParseSerialNumber.mockReset();
    vi.mocked(parseBoardTypeFromDeviceName).mockReset();
  });

  describe('through the connect', () => {
    function renderWithBox(deviceName: string) {
      const requestAndConnect = vi.fn().mockResolvedValue({ deviceId: 'bare-kilter', deviceName });
      const adapter = makeFakeAdapter({ requestAndConnect });
      vi.mocked(createBluetoothAdapter).mockReturnValue(
        adapter as unknown as ReturnType<typeof createBluetoothAdapter>,
      );
      return {
        adapter,
        requestAndConnect,
        ...renderHook(() => useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1 })),
      };
    }

    it('remembers it by device id, and a hang-up keeps it like any remembered board', async () => {
      const { adapter, requestAndConnect, result } = renderWithBox('Kilter Board');
      await act(async () => {
        await result.current.connect();
      });

      expect(mockLastConnectedBoardStore.setStoredLastConnectedBoard).toHaveBeenLastCalledWith({
        configKey: 'kilter::1::1::',
        deviceId: 'bare-kilter',
      });
      expect(result.current.reconnectDeviceIdForCurrentBoard).toBe('bare-kilter');
      expect(result.current.reconnectSerialForCurrentBoard).toBeNull();

      await act(async () => {
        await result.current.disconnect();
      });
      expect(adapter.disconnect).toHaveBeenLastCalledWith({ keepBoard: true });
      expect(result.current.reconnectDeviceIdForCurrentBoard).toBe('bare-kilter');

      await act(async () => {
        await result.current.connect(
          undefined,
          undefined,
          undefined,
          result.current.reconnectDeviceIdForCurrentBoard ?? undefined,
        );
      });
      expect(requestAndConnect).toHaveBeenLastCalledWith(undefined, 'bare-kilter');
    });

    it('also remembers one advertising its API level (`Kilter Board@3`)', async () => {
      const { result } = renderWithBox('Kilter Board@3');
      await act(async () => {
        await result.current.connect();
      });
      expect(result.current.reconnectDeviceIdForCurrentBoard).toBe('bare-kilter');
    });

    it('never remembers a bare box of another board type for this board', async () => {
      const { result } = renderWithBox('Tension Board');
      await act(async () => {
        await result.current.connect();
      });
      expect(mockLastConnectedBoardStore.setStoredLastConnectedBoard).not.toHaveBeenCalled();
      expect(result.current.reconnectDeviceIdForCurrentBoard).toBeNull();
    });

    it('never remembers a name that is no board at all', async () => {
      const { result } = renderWithBox('LED Controller');
      await act(async () => {
        await result.current.connect();
      });
      expect(mockLastConnectedBoardStore.setStoredLastConnectedBoard).not.toHaveBeenCalled();
    });
  });

  // Through the real ble-plx adapter, so the scan, the auto-select and the
  // picker groups are the ones a climber gets.
  describe('in the picker', () => {
    let scanCallbacks: Array<(error: unknown, device: unknown) => void> = [];
    const bareAdvert = (id: string, rssi: number) => ({
      id,
      localName: 'Kilter Board',
      name: 'Kilter Board',
      rssi,
      serviceUUIDs: [AURORA_ADVERTISED_SERVICE_UUID],
    });

    beforeEach(async () => {
      const { RNBleAdapter: RealRNBleAdapter } = await vi.importActual<typeof import('../adapter')>('../adapter');
      vi.mocked(createBluetoothAdapter).mockImplementation(
        (devicePicker, scanFamily, options) => new RealRNBleAdapter(devicePicker, scanFamily, options),
      );
      scanCallbacks = [];
      mockBleManager.startDeviceScan.mockImplementation(
        (_uuids: unknown, _opts: unknown, callback: (error: unknown, device: unknown) => void) => {
          scanCallbacks.push(callback);
        },
      );
      mockBleManager.connectToDevice.mockImplementation(() => new Promise(() => {}));
      vi.useFakeTimers();
    });

    afterEach(() => {
      mockBleManager.connectToDevice.mockReset();
      vi.useRealTimers();
    });

    async function renderWithRemembered(remembered: { configKey: string; deviceId: string; forgetAfter?: number }) {
      mockLastConnectedBoardStore.getStoredLastConnectedBoard.mockResolvedValueOnce(remembered);
      const hook = renderHook(() =>
        useBoardBluetooth({ boardName: 'kilter', layoutId: 1, sizeId: 1, boardUuid: 'wall-a' }),
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      return hook;
    }

    it('selects the remembered box on the next tap, with no board list', async () => {
      const { result } = await renderWithRemembered({ configKey: wallKey, deviceId: 'bare-kilter' });
      expect(result.current.reconnectDeviceIdForCurrentBoard).toBe('bare-kilter');

      await act(async () => {
        void result.current.connect(
          undefined,
          undefined,
          undefined,
          result.current.reconnectDeviceIdForCurrentBoard ?? undefined,
        );
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(result.current.pickerState).toMatchObject({ mode: 'searching' });

      // Another bare Kilter box, louder, is heard first. Only the remembered one is taken.
      act(() => scanCallbacks[0](null, bareAdvert('other-bare', -30)));
      act(() => scanCallbacks[0](null, bareAdvert('bare-kilter', -60)));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });

      expect(mockBleManager.connectToDevice).toHaveBeenCalledExactlyOnceWith('bare-kilter', { timeout: 12_000 });
      expect(result.current.pickerState).toMatchObject({ mode: 'searching', closing: true });
    });

    it('lists the remembered box in the target group, not with the boxes nothing identifies', async () => {
      const { result } = await renderWithRemembered({ configKey: wallKey, deviceId: 'bare-kilter' });

      // A connect with no target ("Scan again") goes straight to the list.
      await act(async () => {
        void result.current.connect();
        await vi.advanceTimersByTimeAsync(0);
      });
      act(() => scanCallbacks[0](null, bareAdvert('other-bare', -30)));
      act(() => scanCallbacks[0](null, bareAdvert('bare-kilter', -60)));

      const picker = result.current.pickerState;
      expect(picker?.targetBoard).toEqual({
        boardUuid: 'wall-a',
        boardName: 'kilter',
        rememberedDeviceId: 'bare-kilter',
      });
      const groups = groupPickerDevices(picker?.devices ?? [], new Map(), picker!.targetBoard!);
      expect(groups.target.map((device) => device.deviceId)).toEqual(['bare-kilter']);
      expect(groups.unknown.map((device) => device.deviceId)).toEqual(['other-bare']);
    });

    it('opens the board list once a hang-up’s 10 minutes ran out, with nothing claimed as the target', async () => {
      const { result } = await renderWithRemembered({
        configKey: wallKey,
        deviceId: 'bare-kilter',
        forgetAfter: Date.now() + 1_000,
      });
      expect(result.current.reconnectDeviceIdForCurrentBoard).toBe('bare-kilter');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
      });
      expect(result.current.reconnectDeviceIdForCurrentBoard).toBeNull();

      await act(async () => {
        void result.current.connect(
          undefined,
          undefined,
          undefined,
          result.current.reconnectDeviceIdForCurrentBoard ?? undefined,
        );
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(result.current.pickerState).toMatchObject({ mode: 'list' });
      expect(result.current.pickerState?.targetBoard).toEqual({ boardUuid: 'wall-a', boardName: 'kilter' });
    });
  });
});

// A MoonBoard or bare `Kilter Board` advertises no serial. A connect to one
// from a board teaches this phone which board that box is, so the board
// picker's in-range rows can name it (recognized-board-devices-store.ts).
describe('useBoardBluetooth recognises serial-less boxes by Bluetooth id', () => {
  type BluetoothProps = Parameters<typeof useBoardBluetooth>[0];

  beforeEach(async () => {
    vi.clearAllMocks();
    resetReactNativePermissionHarness();
    mockBleManager.state.mockResolvedValue('PoweredOn');
    mockParseSerialNumber.mockImplementation((name?: string) => name?.match(/#([^@]+)/)?.[1]);
    const actualAurora = await vi.importActual<typeof import('@boardsesh/ble-protocol/aurora')>(
      '@boardsesh/ble-protocol/aurora',
    );
    vi.mocked(parseBoardTypeFromDeviceName).mockImplementation(actualAurora.parseBoardTypeFromDeviceName);
    mockLastConnectedBoardStore.getStoredLastConnectedBoard.mockReset();
    mockLastConnectedBoardStore.getStoredLastConnectedBoard.mockResolvedValue(null);
    mockKnownBoardDevicesStore.getStoredKnownBoardDevices.mockReset();
    mockKnownBoardDevicesStore.getStoredKnownBoardDevices.mockResolvedValue([]);
    mockAppState.currentState = 'active';
  });

  afterEach(() => {
    mockParseSerialNumber.mockReset();
    vi.mocked(parseBoardTypeFromDeviceName).mockReset();
  });

  async function connectTo(props: BluetoothProps, connection: { deviceId: string; deviceName: string }) {
    const requestAndConnect = vi.fn().mockResolvedValue(connection);
    vi.mocked(createBluetoothAdapter).mockReturnValue(
      makeFakeAdapter({ requestAndConnect }) as unknown as ReturnType<typeof createBluetoothAdapter>,
    );
    const { result } = renderHook(() => useBoardBluetooth(props));
    await act(async () => {
      await result.current.connect();
    });
    expect(result.current.isConnected).toBe(true);
  }

  it('remembers a MoonBoard as the board it was connected from', async () => {
    await connectTo(
      { boardName: 'moonboard', layoutId: 1, sizeId: 1, boardUuid: 'home-moon' },
      { deviceId: 'moon-b', deviceName: 'MoonBoard A' },
    );
    expect(mockRecognizedBoardDevicesStore.rememberRecognizedBoardDevice).toHaveBeenCalledExactlyOnceWith('moon-b', {
      uuid: 'home-moon',
      boardType: 'moonboard',
    });
    expect(mockRecognizedBoardDevicesStore.forgetRecognizedBoardDevice).not.toHaveBeenCalled();
  });

  it('remembers a bare Kilter box as its board', async () => {
    await connectTo(
      { boardName: 'kilter', layoutId: 1, sizeId: 1, boardUuid: 'gym-kilter' },
      { deviceId: 'bare-kilter', deviceName: 'Kilter Board' },
    );
    expect(mockRecognizedBoardDevicesStore.rememberRecognizedBoardDevice).toHaveBeenCalledExactlyOnceWith(
      'bare-kilter',
      { uuid: 'gym-kilter', boardType: 'kilter' },
    );
  });

  it('leaves a box with a serial to the serial lookup', async () => {
    await connectTo(
      { boardName: 'kilter', layoutId: 1, sizeId: 1, boardUuid: 'gym-kilter' },
      { deviceId: 'kilter-1', deviceName: 'Kilter Board#751737@3' },
    );
    expect(mockRecognizedBoardDevicesStore.rememberRecognizedBoardDevice).not.toHaveBeenCalled();
  });

  it('forgets, never remembers, a box the connect proved to be the wrong one ("Connect anyway")', async () => {
    await connectTo(
      {
        boardName: 'moonboard',
        layoutId: 1,
        sizeId: 1,
        boardUuid: 'home-moon',
        getConnectedViaMismatchOverride: () => true,
      },
      { deviceId: 'moon-b', deviceName: 'MoonBoard A' },
    );
    expect(mockRecognizedBoardDevicesStore.forgetRecognizedBoardDevice).toHaveBeenCalledExactlyOnceWith(
      'moon-b',
      'home-moon',
    );
    expect(mockRecognizedBoardDevicesStore.rememberRecognizedBoardDevice).not.toHaveBeenCalled();
  });

  it('forgets a box advertising another board type', async () => {
    await connectTo(
      { boardName: 'kilter', layoutId: 1, sizeId: 1, boardUuid: 'gym-kilter' },
      { deviceId: 'bare-tension', deviceName: 'Tension Board' },
    );
    expect(mockRecognizedBoardDevicesStore.forgetRecognizedBoardDevice).toHaveBeenCalledExactlyOnceWith(
      'bare-tension',
      'gym-kilter',
    );
    expect(mockRecognizedBoardDevicesStore.rememberRecognizedBoardDevice).not.toHaveBeenCalled();
  });
});
