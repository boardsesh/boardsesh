import type { BleConnectionDiagnostics } from '../sentry';
import type { DiagnosticAttributes } from '../mobile-diagnostics';
import {
  AURORA_ADVERTISED_SERVICE_UUID,
  UART_SERVICE_UUID,
  REDBEARLAB_SERVICE_UUID,
  parseSerialNumber,
} from '@boardsesh/ble-protocol';
import {
  boardBleNative,
  type NativeBleConfigureBoardOptions,
  type NativeBlePreparedConnectResult,
  type NativeBlePrepareBoardConnectionOptions,
  type NativeBleDisconnectEvent,
  type NativeBleScanEvent,
} from '../../../modules/live-activity/src/index';
import type {
  BleAdapterOptions,
  BluetoothAdapter,
  BleConnection,
  BleConnectDiagnostics,
  BleDisconnectInfo,
  BleDisconnectOptions,
  BleWriteDiagnostics,
  BoardScanFamily,
  DevicePickerFn,
  DevicePickerTargetListeners,
  DiscoveredDevice,
} from './types';
import { SCAN_TIMEOUT_MS, SERIAL_RECONNECT_GRACE_MS } from '@boardsesh/ble-protocol/scan-constants';
import { isLikelyBoardDevice } from './board-device-filter';
import {
  BleEvidenceCollector,
  nativeScanEvidence,
  nativeControllerEvidence,
  type BleConnectionEvidence,
} from './controller-evidence';
import { upsertDiscoveredDevice } from './scan-device-cache';
import {
  allowsBluetoothUse,
  readBluetoothAuthorization,
  requestBluetoothAuthorization,
} from './bluetooth-authorization';

/**
 * True when the running binary ships the newer BoardBle native surface
 * (`getConnectedDevice`, the `connected` event, unfiltered scanning). JS rides
 * OTA updates onto older binaries, so every new native capability is gated on
 * this check.
 */
export function nativeBleSupportsConnectionAdoption(): boolean {
  return typeof boardBleNative?.getConnectedDevice === 'function';
}

/** Only a binary with both halves can bind configuration to one connection attempt. */
export function nativeBleSupportsPreparedConnections(): boolean {
  return (
    typeof boardBleNative?.prepareBoardConnection === 'function' &&
    typeof boardBleNative?.connectPreparedBoard === 'function'
  );
}

/**
 * True when this binary's Swift BLE layer can encode and drive `boardName`
 * natively (packet builder + manager dispatch + write type). Binaries ≥ #3314
 * export the supported set as the `nativeBoardControlBoards` constant; on
 * older binaries (and on Android, where the module is null) the constant is
 * absent and the pre-#3314 surface applies — everything except Woods, whose
 * frames the old Swift encoder would misencode as Aurora.
 */
export function nativeBleSupportsBoard(boardName: string | undefined): boolean {
  // An unknown board is never claimed as natively drivable — a caller without
  // a board name gets the safe ble-plx / hidden-controls answer on every
  // binary generation.
  if (boardName === undefined) return false;
  const supportedBoards = boardBleNative?.nativeBoardControlBoards;
  if (Array.isArray(supportedBoards)) {
    return supportedBoards.includes(boardName);
  }
  return boardName !== 'woods';
}

function uint8ArrayToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let byteIndex = 0; byteIndex < bytes.length; byteIndex++) {
    const value = bytes[byteIndex];
    hex += value.toString(16).padStart(2, '0');
  }
  return hex;
}

// Normalise the native `disconnected` event into the cross-adapter shape. The
// Swift layer attaches the CoreBluetooth NSError (code/domain/description) for a
// real link drop, or a `context` marker for a drop it caused itself during
// write-stall recovery. Older binaries emit deviceId only, leaving every field
// undefined — read as "platform didn't report a reason".
function nativeDisconnectInfo(payload: NativeBleDisconnectEvent): BleDisconnectInfo {
  return {
    source: 'native-ios',
    iosErrorCode: payload.errorCode,
    errorDomain: payload.errorDomain,
    description: payload.errorDescription,
    context: payload.context,
  };
}

// Adapter that drives the BoardBleManager Swift singleton via the
// `@boardsesh/live-activity-module` Expo Module. iOS-only — guarded at the
// factory level. Keeps the encoding-in-JS pattern the existing
// `useBoardBluetooth` hook uses (climb frames → hex packet → native write),
// but additionally calls `configureBoard` so that the widget intent path
// (Dynamic Island next/prev → BoardBleManager.displayCurrentItemAwaitingReady)
// has the board metadata it needs to encode without going through JS.
export class NativeIosBleAdapter implements BluetoothAdapter {
  private connectedDeviceId: string | null = null;
  private controllerEvidence?: BleConnectionEvidence;
  getControllerEvidence(): BleConnectionEvidence | undefined {
    return this.controllerEvidence;
  }
  private preparationToken: string | null = null;
  private preparationGeneration = 0;
  private preparationState: 'none' | 'pending' | 'ready' | 'failed' = 'none';
  private disconnectCallback: ((info?: BleDisconnectInfo) => void) | null = null;
  private disconnectSubscription: { remove: () => void } | null = null;
  // Transport diagnostics of the most recently settled write (#3230): the
  // resolved value on success, the native module's stash after a reject.
  private lastWriteDiagnostics: BleWriteDiagnostics | null = null;
  // Diagnostics of the most recent failed connect (#3480): the services the
  // board actually exposed, fetched from the native module's stash after a
  // rejected connect (an Expo reject can't carry them). Held until the next
  // connect attempt so both the failure analytics event and the Sentry report
  // can read it.
  private lastConnectDiagnostics: BleConnectDiagnostics | null = null;
  // Accepted for signature symmetry with RNBleAdapter, deliberately NOT acted
  // on in JS: a native write's type is decided in Swift
  // (`BoardBleEncoding.preferredWriteType`), which honours acknowledged-write
  // boards (Woods, spec §8) on binaries ≥ #3314. The factory only routes such
  // a board here when `nativeBleSupportsBoard` confirms this binary encodes
  // it, so a value Swift wouldn't honour never comes up.
  readonly options: BleAdapterOptions;

  constructor(
    private readonly devicePicker: DevicePickerFn,
    private readonly scanFamily: BoardScanFamily = 'aurora',
    options: BleAdapterOptions = {},
  ) {
    this.options = options;
    if (!boardBleNative) {
      throw new Error('BoardBle native module not linked — rebuild the preview client');
    }
  }

  private diagnosticPhase(phase: string, attributes?: DiagnosticAttributes): void {
    try {
      this.options.onDiagnosticPhase?.(phase, attributes);
    } catch {
      /* Transport cannot fail diagnostics. */
    }
  }

  async getConnectionDiagnostics(): Promise<BleConnectionDiagnostics | null> {
    if (!this.connectedDeviceId || typeof boardBleNative?.getConnectedDevice !== 'function') return null;
    const device = await boardBleNative.getConnectedDevice().catch(() => null);
    // Do not retain native peripheral identifiers in generic diagnostic snapshots.
    return device
      ? {
          characteristicProperties: device.characteristicProperties,
          supportsWriteWithoutResponse: device.supportsWriteWithoutResponse,
          chosenWriteType: device.chosenWriteType,
          maxWriteWithResponse: device.maxWriteWithResponse,
          maxWriteWithoutResponse: device.maxWriteWithoutResponse,
          connectOrigin: device.connectOrigin,
          implicitRelightSuppressed: device.implicitRelightSuppressed,
        }
      : null;
  }

  async isAvailable(): Promise<boolean> {
    const native = this.requireNative();
    // The connect tap is where an iOS phone that has never answered the
    // Bluetooth question gets asked: this shows the alert and waits for the
    // answer, so an Allow carries straight on into the scan below without a
    // second tap. On a binary that asked at launch it just returns that answer.
    // A no ends the connect here, and the caller reads why
    // (bluetooth-unavailable.ts) to show the blocked copy. An older binary (no
    // authorization surface) reads null and keeps its exact old path.
    let authorization = readBluetoothAuthorization();
    if (authorization === 'notDetermined') authorization = await requestBluetoothAuthorization();
    if (!allowsBluetoothUse(authorization)) return false;
    const result = await native.isAvailable();
    return result.available;
  }

  /** Forget the old native pairing before a picker can fail or be cancelled. */
  async prepareBoardConnection(options: NativeBlePrepareBoardConnectionOptions): Promise<void> {
    const native = this.requireNative();
    const preparationGeneration = ++this.preparationGeneration;
    this.preparationToken = null;
    this.preparationState = 'pending';
    this.disconnectSubscription?.remove();
    this.disconnectSubscription = null;
    this.connectedDeviceId = null;
    try {
      if (typeof native.prepareBoardConnection === 'function' && typeof native.connectPreparedBoard === 'function') {
        const preparationToken = await native.prepareBoardConnection(options);
        if (!preparationToken) throw new Error('Native board connection preparation returned no token');
        if (preparationGeneration !== this.preparationGeneration) {
          throw new Error('Board connection preparation superseded');
        }
        this.preparationToken = preparationToken;
      } else {
        // This adapter may not own a JS handle to the old native link. Calling
        // this.disconnect() would then skip the singleton's disconnect, leaving
        // its old last-known UUID paired with the new encoder configuration.
        await native.disconnect();
        if (preparationGeneration !== this.preparationGeneration) {
          throw new Error('Board connection preparation superseded');
        }
        await native.configureBoard(options);
      }
      if (preparationGeneration !== this.preparationGeneration) {
        throw new Error('Board connection preparation superseded');
      }
      this.preparationState = 'ready';
    } catch (error) {
      if (preparationGeneration === this.preparationGeneration) this.preparationState = 'failed';
      throw error;
    }
  }

  // The scan/select flow mirrors RNBleAdapter.requestAndConnect. Kept in lockstep
  // by hand; if you change one, change the other. With a saved board (#5658) it
  // is a three-state machine:
  //   searching: the picker opens at the tap in its "searching" state, and the
  //              scan auto-selects the saved board if it advertises.
  //   found:     auto-select settled the selection FIRST, then tells the picker
  //              to close (onTargetFound). The connect carries on.
  //   list:      the grace window ran out, or the climber tapped "Search for
  //              any board". Auto-select stops for good and the picker shows the
  //              list (onTargetSearchEnded). The climber picks or cancels.
  // Without a saved board the picker opens straight into `list`. The scan
  // timeout ends a search still running (backstop), then tells the picker the
  // scan stopped so it drops its spinner.
  async requestAndConnect(targetSerial?: string, targetDeviceId?: string): Promise<BleConnection> {
    const native = this.requireNative();
    const evidenceCollector = new BleEvidenceCollector('native_ios_picker', 'ios');
    this.controllerEvidence = { scan: evidenceCollector.snapshot() };
    this.controllerEvidence.scan.capability =
      typeof native.startScanWithEvidence === 'function' ? 'supported' : 'unsupported';
    const preparationToken = this.preparationToken;
    const preparationGeneration = this.preparationGeneration;
    const usesPreparedConnection = nativeBleSupportsPreparedConnections();
    if (
      this.preparationState === 'pending' ||
      this.preparationState === 'failed' ||
      (usesPreparedConnection && !preparationToken)
    ) {
      throw new Error('Board connection is not prepared');
    }
    const devices = new Map<string, DiscoveredDevice>();
    let updateListener: ((devices: DiscoveredDevice[]) => void) | null = null;
    let scanStoppedListener: (() => void) | null = null;
    const pushDevices = () => updateListener?.([...devices.values()]);

    // One selection promise, settled by the auto-select (by serial or device id),
    // by the climber's pick from the list, or by a cancel / scan failure.
    let resolveSelection!: (deviceId: string) => void;
    let rejectSelection!: (error: Error) => void;
    const selectionPromise = new Promise<string>((resolve, reject) => {
      resolveSelection = resolve;
      rejectSelection = reject;
    });

    const hasTarget = Boolean(targetSerial || targetDeviceId);
    // True only while we're still matching the saved board (`searching`). Flips
    // false the moment we auto-select (`found`) or the search ends (`list`), and
    // never flips back.
    let autoSelecting = hasTarget;
    let targetListeners: DevicePickerTargetListeners | null = null;
    // searching → list. Idempotent: the grace timer, the scan timeout and the
    // picker's "Search for any board" can each call it.
    const endTargetSearch = () => {
      if (!autoSelecting) return;
      autoSelecting = false;
      targetListeners?.onTargetSearchEnded();
    };

    // The picker opens at the tap for every connect: in `searching` with a saved
    // board, straight into the list without one.
    this.diagnosticPhase('picker-present');
    this.devicePicker(
      (onUpdate, onScanStopped, listeners) => {
        updateListener = onUpdate;
        scanStoppedListener = onScanStopped ?? null;
        targetListeners = listeners ?? null;
        pushDevices();
      },
      hasTarget ? { searchAnyBoard: endTargetSearch } : undefined,
    ).then(resolveSelection, rejectSelection);

    // MoonBoard scans are unfiltered on newer binaries (a native service-UUID
    // filter would hide controllers that only surface via name). Aurora scans
    // stay filtered to avoid unrelated peripherals reaching the picker.
    const supportsUnfilteredScan = nativeBleSupportsConnectionAdoption();

    const scanSubscription = native.addListener('scanResult', (payload: NativeBleScanEvent) => {
      if (typeof native.startScanWithEvidence === 'function' && payload.scanId !== evidenceCollector.scanId) return;
      const evidence = evidenceCollector.observe({
        deviceId: payload.device.deviceId,
        localName: typeof native.startScanWithEvidence === 'function' ? payload.localName || undefined : undefined,
        cachedName: typeof native.startScanWithEvidence === 'function' ? payload.cachedName : payload.device.name,
        serviceUuids: payload.serviceUuids,
        manufacturerData: payload.manufacturerData,
        serviceData: payload.serviceData,
      });
      const deviceName = payload.localName || payload.device.name || undefined;
      if (
        !isLikelyBoardDevice({
          name: deviceName,
          serviceUuids: payload.serviceUuids,
          scanFamily: this.scanFamily,
        })
      ) {
        return;
      }
      const device: DiscoveredDevice = {
        deviceId: payload.device.deviceId,
        evidence,
        name: deviceName,
        rssi: payload.rssi,
        // Native already hex-encodes; pass through as-is (omitted when absent).
        manufacturerData: payload.manufacturerData,
        serviceData: payload.serviceData,
      };
      if (upsertDiscoveredDevice(devices, device)) {
        pushDevices();
      }

      // Auto-select the stored board only while still `searching`. A MoonBoard
      // has no serial, so it matches on the remembered BLE device id; Aurora
      // boards match on the serial parsed from the advertised name.
      if (autoSelecting) {
        const matchesDeviceId = targetDeviceId !== undefined && device.deviceId === targetDeviceId;
        const matchesSerial = targetSerial !== undefined && parseSerialNumber(device.name) === targetSerial;
        if (matchesDeviceId || matchesSerial) {
          autoSelecting = false;
          // Settle the selection BEFORE closing the picker: closing rejects the
          // picker's promise, which must find the selection already settled.
          resolveSelection(device.deviceId);
          targetListeners?.onTargetFound();
        }
      }
    });

    // startScan and the timers live inside the try so that a startScan failure
    // (Bluetooth toggled off / permission revoked mid-flow) still runs the
    // finally — otherwise the scanResult listener would leak and the scan stay
    // running.
    let pickerFallbackId: ReturnType<typeof setTimeout> | undefined;
    let scanTimeoutId: ReturnType<typeof setTimeout> | undefined;
    let selectedDeviceId: string;
    try {
      const scanServiceUuids =
        this.scanFamily === 'aurora'
          ? [AURORA_ADVERTISED_SERVICE_UUID]
          : supportsUnfilteredScan
            ? []
            : // MoonBoard spans two controller generations: newer boards
              // advertise Nordic UART, the original RedBearLab box its own
              // service. Filter on both when an unfiltered scan isn't available.
              [UART_SERVICE_UUID, REDBEARLAB_SERVICE_UUID];
      this.diagnosticPhase('scan-start');
      if (typeof native.startScanWithEvidence === 'function') {
        await native.startScanWithEvidence(scanServiceUuids, evidenceCollector.scanId);
      } else {
        await native.startScan(scanServiceUuids);
      }

      // Grace window: if the saved board hasn't matched by now, stop auto-selecting
      // and let the picker show the list. The scan keeps running, so the list
      // live-updates.
      pickerFallbackId = hasTarget ? setTimeout(endTargetSearch, SERIAL_RECONNECT_GRACE_MS) : undefined;

      scanTimeoutId = setTimeout(() => {
        void native.stopScan();
        // Belt-and-suspenders: end a search still running even if the grace
        // window never fired, so the picker is showing the list.
        endTargetSearch();
        // The picker stays open whatever the scan found: tell it the scan stopped
        // so it drops the spinner. With boards listed the climber can still pick
        // one. With none it shows its empty state (tips, Scan again, the no-lights
        // offer), which a reject here used to replace with a dead-end alert
        // (#5654). The climber leaves it by cancelling.
        scanStoppedListener?.();
      }, SCAN_TIMEOUT_MS);

      selectedDeviceId = await selectionPromise;
      evidenceCollector.select(
        selectedDeviceId,
        [...devices.values()].find((device) => device.deviceId === selectedDeviceId)?.evidence,
      );
      this.controllerEvidence = { ...this.controllerEvidence, selectedDeviceId };
      this.diagnosticPhase('picker-selected', { devicesFound: devices.size });
    } finally {
      // A late advert after a cancel or a pick must not auto-select.
      autoSelecting = false;
      if (pickerFallbackId) clearTimeout(pickerFallbackId);
      if (scanTimeoutId) clearTimeout(scanTimeoutId);
      scanSubscription.remove();
      // Swallow stopScan rejections: a throw here (e.g. Bluetooth toggled off
      // mid-flow) would mask the original error — turning a user-cancel into a
      // spurious failure alert, or hiding the real scan/connect error.
      await native.stopScan().catch(() => {});
      const selectedId = this.controllerEvidence?.selectedDeviceId;
      const batch =
        typeof native.getScanEvidence === 'function'
          ? await native.getScanEvidence(evidenceCollector.scanId, selectedId ?? '').catch(() => null)
          : null;
      let finalScan = batch
        ? nativeScanEvidence(batch, selectedId)
        : {
            ...evidenceCollector.snapshot(selectedId, true),
            capability:
              typeof native.startScanWithEvidence === 'function' ? ('supported' as const) : ('unsupported' as const),
          };
      if (selectedId && !finalScan.devices.some((device) => device.deviceId === selectedId)) {
        // Native evidence keeps its first 30 eligible records, while the UI can
        // list more. Reserve space for the exact physical controller selected.
        // Fall back to the picker cache if later traffic evicted its JS record.
        const pickerDevice = [...devices.values()].find((device) => device.deviceId === selectedId);
        let selectedObservation = evidenceCollector
          .snapshot(selectedId, true)
          .devices.find((device) => device.deviceId === selectedId);
        if (!selectedObservation && pickerDevice) {
          selectedObservation = evidenceCollector.observe({
            deviceId: selectedId,
            cachedName: pickerDevice.name,
            manufacturerData: pickerDevice.manufacturerData,
            serviceData: pickerDevice.serviceData,
          });
        }
        if (selectedObservation) {
          const selectedFirst = [selectedObservation, ...finalScan.devices];
          finalScan = {
            ...finalScan,
            devices: selectedFirst.slice(0, 30),
            droppedCount: finalScan.droppedCount + Math.max(0, selectedFirst.length - 30),
          };
        }
      }
      this.controllerEvidence = {
        ...this.controllerEvidence,
        scan: finalScan,
      };
    }

    let selectedDeviceName: string | undefined;
    let selectedManufacturerData: string | undefined;
    let selectedServiceData: Record<string, string> | undefined;
    for (const device of devices.values()) {
      if (device.deviceId === selectedDeviceId) {
        selectedDeviceName = device.name;
        selectedManufacturerData = device.manufacturerData;
        selectedServiceData = device.serviceData;
        break;
      }
    }

    // Fresh attempt: drop any stale connect diagnostics so a later read can't
    // re-attribute a previous failure to this connect.
    this.lastConnectDiagnostics = null;
    try {
      this.diagnosticPhase('native-connect');
      if (preparationGeneration !== this.preparationGeneration) {
        throw new Error('Board connection preparation superseded');
      }
      let preparedConnectResult: NativeBlePreparedConnectResult | void = undefined;
      if (usesPreparedConnection) {
        if (!preparationToken || typeof native.connectPreparedBoard !== 'function') {
          throw new Error('Board connection is not prepared');
        }
        preparedConnectResult = await native.connectPreparedBoard(selectedDeviceId, preparationToken);
      } else {
        await native.connect(selectedDeviceId);
      }
      if (preparationGeneration !== this.preparationGeneration) {
        throw new Error('Board connection preparation superseded');
      }
      if (
        preparedConnectResult &&
        preparedConnectResult.deviceId === selectedDeviceId &&
        preparedConnectResult.preparationToken === preparationToken &&
        preparedConnectResult.controllerEvidence?.deviceId === selectedDeviceId &&
        Number.isSafeInteger(preparedConnectResult.connectionGeneration) &&
        preparedConnectResult.connectionGeneration > 0 &&
        preparedConnectResult.controllerEvidence.connectionGeneration === preparedConnectResult.connectionGeneration
      ) {
        this.controllerEvidence = {
          ...nativeControllerEvidence(selectedDeviceId, preparedConnectResult.controllerEvidence, 'native_ios_picker'),
          scan: this.controllerEvidence!.scan,
        };
      }
      this.diagnosticPhase('transport-ready');
    } catch (error) {
      // A rejected connect can't carry structured data (Expo), so on failure
      // fetch the services the board actually exposed from the module stash for
      // the service_missing report (#3480). Absent on older binaries (OTA JS can
      // outrun the native build) — then there's simply nothing to fetch.
      const diagnostics =
        preparationToken && typeof native.getLastConnectDiagnosticsForDevice === 'function'
          ? await native.getLastConnectDiagnosticsForDevice(selectedDeviceId, preparationToken).catch(() => null)
          : typeof native.getLastConnectDiagnostics === 'function'
            ? await native.getLastConnectDiagnostics().catch(() => null)
            : null;
      this.lastConnectDiagnostics = diagnostics;
      if (diagnostics?.controllerEvidence) {
        this.controllerEvidence = {
          ...nativeControllerEvidence(selectedDeviceId, diagnostics.controllerEvidence),
          scan: this.controllerEvidence!.scan,
        };
      }
      throw error;
    }

    this.trackConnectedDevice(selectedDeviceId);

    return {
      deviceId: selectedDeviceId,
      deviceName: selectedDeviceName,
      evidence: this.controllerEvidence,
      manufacturerData: selectedManufacturerData,
      serviceData: selectedServiceData,
    };
  }

  /**
   * Adopt a connection the native BoardBleManager already holds (a widget
   * intent reconnected in the background) without scanning or connecting:
   * just start tracking the device so writes and the disconnect callback
   * work. The caller is responsible for verifying the device actually is
   * connected (via `getConnectedDevice`) and for hook-level state.
   */
  adoptConnection(deviceId: string): void {
    this.trackConnectedDevice(deviceId);
  }

  private trackConnectedDevice(deviceId: string): void {
    const native = this.requireNative();
    this.disconnectSubscription?.remove();
    this.connectedDeviceId = deviceId;
    this.disconnectSubscription = native.addListener('disconnected', (payload) => {
      if (payload.deviceId !== deviceId) return;
      this.connectedDeviceId = null;
      this.disconnectSubscription?.remove();
      this.disconnectSubscription = null;
      this.disconnectCallback?.(nativeDisconnectInfo(payload));
    });
  }

  /**
   * `keepBoard` frees the board but keeps the native pairing (a hang-up, or
   * Disconnect Bluetooth when driving ends), so the Live Activity bulb and the
   * next Put on board reconnect to it; a plain disconnect forgets it. A
   * hang-up's pairing is forgotten once JS's 10 minutes run out
   * (`forgetNativeKeptBoard`). A binary without `disconnectKeepingBoard`
   * forgets it either way, as before.
   */
  async disconnect(options: BleDisconnectOptions = {}): Promise<void> {
    this.preparationGeneration += 1;
    this.preparationToken = null;
    this.preparationState = 'none';
    // Belt-and-suspenders: drop the disconnect subscription regardless so an
    // abandoned adapter leaves no listener behind.
    this.disconnectSubscription?.remove();
    this.disconnectSubscription = null;
    // The native BoardBleManager is a singleton. After an event-driven
    // self-clean (the 'disconnected' listener in trackConnectedDevice already
    // nulled connectedDeviceId), a blind native.disconnect() could cancel a
    // connection that was adopted by a *new* adapter after this one was
    // abandoned. So when we no longer track a device, skip the native call.
    if (!this.connectedDeviceId) return;
    const native = this.requireNative();
    this.connectedDeviceId = null;
    if (options.keepBoard && typeof native.disconnectKeepingBoard === 'function') {
      await native.disconnectKeepingBoard();
      return;
    }
    await native.disconnect();
  }

  async write(data: Uint8Array, signal?: AbortSignal): Promise<void> {
    const native = this.requireNative();
    if (!this.connectedDeviceId) {
      throw new Error('Not connected');
    }
    if (signal?.aborted) {
      throw new DOMException('Write aborted', 'AbortError');
    }
    // Native side handles chunking (MTU-sized UART chunks with 5ms inter-chunk
    // delay) inside BoardBleManager, so we pass the full payload as a single
    // hex string. An abort while the chunks are still draining natively flushes
    // the native queue too — without cancelWrites the stale climb would keep
    // streaming to the wall after the caller gave up on it.
    if (!signal) {
      await this.writeCapturingDiagnostics(uint8ArrayToHex(data));
      return;
    }
    const onAbort = () => {
      void native.cancelWrites().catch(() => {});
    };
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      await this.writeCapturingDiagnostics(uint8ArrayToHex(data));
    } catch (error) {
      // The native queue rejects cancelled writes with its own error shape;
      // normalise to AbortError so callers classify it as a cancellation.
      if (signal.aborted) {
        throw new DOMException('Write aborted', 'AbortError');
      }
      throw error;
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }

  // Runs the native write and captures its transport diagnostics (#3230):
  // resolved with the promise on success; after a reject, fetched from the
  // module's stash (an Expo reject can't carry structured data). The stash is
  // written before the reject reaches JS, so the fetch never races it. Both
  // capabilities are absent on older binaries (OTA JS can outrun the native
  // build) — then the write resolves nothing and there's no stash to fetch.
  private async writeCapturingDiagnostics(hex: string): Promise<void> {
    const native = this.requireNative();
    try {
      const diagnostics = await native.write(hex);
      this.lastWriteDiagnostics = diagnostics ?? null;
    } catch (error) {
      if (typeof native.getLastWriteDiagnostics === 'function') {
        this.lastWriteDiagnostics = await native.getLastWriteDiagnostics().catch(() => null);
      } else {
        this.lastWriteDiagnostics = null;
      }
      throw error;
    }
  }

  // Unlike the native module's stash (clear-on-read, one failure exactly),
  // this adapter-level copy deliberately persists until the next write
  // settles: one settle can feed several consumers (the success/failure
  // analytics event and the Sentry report), so reads must not consume it.
  async getLastWriteDiagnostics(): Promise<BleWriteDiagnostics | null> {
    return this.lastWriteDiagnostics;
  }

  // Diagnostics of the most recent failed connect (#3480), held until the next
  // connect attempt so the failure can feed several consumers (analytics event,
  // Sentry report) without a read consuming it.
  async getLastConnectDiagnostics(): Promise<BleConnectDiagnostics | null> {
    return this.lastConnectDiagnostics;
  }

  onDisconnect(callback: (info?: BleDisconnectInfo) => void): () => void {
    this.disconnectCallback = callback;
    return () => {
      this.disconnectCallback = null;
    };
  }

  // Persists the active board configuration into BoardBleManager via shared
  // UserDefaults. Required for the widget intent path: when the user taps
  // next/previous on the Dynamic Island, the intent calls
  // `BoardBleManager.displayCurrentItemAwaitingReady(items, currentIndex)`
  // which encodes the wall packet using this configuration. Without this,
  // JS-driven writes still work (we already hex-encode in JS), but the
  // Dynamic Island path silently no-ops because BoardBleManager has no
  // configuration to encode against.
  async configureBoard(options: NativeBleConfigureBoardOptions): Promise<void> {
    const native = this.requireNative();
    await native.configureBoard(options);
  }

  private requireNative() {
    if (!boardBleNative) {
      throw new Error('BoardBle native module not linked');
    }
    return boardBleNative;
  }
}
