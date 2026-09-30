import { AppState, Platform } from 'react-native';
import type { BleConnectionDiagnostics } from '../sentry';
import type { DiagnosticAttributes } from '../mobile-diagnostics';
import { type Device, type Characteristic, type BleError } from 'react-native-ble-plx';
import {
  UART_SERVICE_UUID,
  UART_WRITE_CHARACTERISTIC_UUID,
  REDBEARLAB_SERVICE_UUID,
  REDBEARLAB_WRITE_CHARACTERISTIC_UUID,
  splitMessages,
  effectiveChunkSizeForMtu,
  INTER_CHUNK_DELAY_MS,
  MAX_BLUETOOTH_MESSAGE_SIZE,
  parseSerialNumber,
  isRetryableAndroidConnectError,
  blePlxErrorCodes,
  BleWriteDisconnectedError,
} from '@boardsesh/ble-protocol';
import { writeChunkSeries } from '@boardsesh/ble-protocol/transport';
import { getBleManager } from './ble-manager';
import { noteBleScanStarted, releaseBleScan } from './ble-scan-slot';
import { uint8ArrayToBase64, base64ToHex, serviceDataToHex } from './base64';
import { waitForBlePoweredOn } from './availability';
import { isLikelyBoardDevice } from './board-device-filter';
import { HIGH_POWER_BOARD_SCAN_OPTIONS } from './scan-options';
import { BleEvidenceCollector, blePlxEvidencePacket, type BleConnectionEvidence } from './controller-evidence';
import { upsertDiscoveredDevice } from './scan-device-cache';
import { setBackgroundSafeTimeout } from './background-safe-timeout';
import type {
  BleAdapterOptions,
  BluetoothAdapter,
  BleConnection,
  BleDisconnectInfo,
  BleWriteDiagnostics,
  BoardScanFamily,
  DevicePickerFn,
  DevicePickerTargetListeners,
  DiscoveredDevice,
} from './types';
import { SCAN_TIMEOUT_MS, SERIAL_RECONNECT_GRACE_MS } from '@boardsesh/ble-protocol/scan-constants';

const CONNECTION_TIMEOUT_MS = 12_000;
const ANDROID_CONNECT_RETRY_BACKOFF_MS = 500;
// The least connect time attempt two must be left after the backoff. A retry
// squeezed into the last few hundred milliseconds would lose to the deadline,
// swap the first attempt's BleError (and its codes) for a plain timeout, and
// count as a retry that lost without having had a fair try.
const MIN_RETRY_CONNECT_WINDOW_MS = 2_000;

// The ATT MTU requested after connect. 247 (chunk 244) is the DLE-friendly
// sweet spot: the iOS-26.5 failure cohort clusters at ATT 512 (#3230), so
// don't ask for more than we'd ever write. The default ATT 23 (chunk 20) is
// the fallback when negotiation fails.
const REQUESTED_ATT_MTU = 247;
const DEFAULT_ATT_MTU = 23;

// The connect stage waits on the native clock as well as the JS one, so a
// connect from the session notification's bulb (#7038) still gets its retry and
// still ends on time while Android has paused JS timers. iOS gets the plain JS
// timer from the same helper.
const backgroundSafeDelay = (ms: number) =>
  new Promise<void>((resolve) => {
    setBackgroundSafeTimeout(resolve, ms);
  });

type DeadlineSettlement<T> =
  | { kind: 'fulfilled'; result: T }
  | { kind: 'rejected'; error: unknown }
  | { kind: 'deadline' };

/**
 * Settle one connect-stage operation without extending the stage's shared
 * deadline. Both fulfillment and rejection handlers stay attached after the
 * deadline wins, so a late native promise cannot become an unhandled rejection.
 */
async function settleBeforeDeadline<T>(
  operation: () => Promise<T>,
  deadlineMs: number,
): Promise<DeadlineSettlement<T>> {
  const remainingMs = deadlineMs - performance.now();
  if (remainingMs <= 0) return { kind: 'deadline' };

  let cancelDeadline: (() => void) | null = null;
  const operationSettlement = Promise.resolve()
    .then(operation)
    .then(
      (result): DeadlineSettlement<T> => ({ kind: 'fulfilled', result }),
      (error: unknown): DeadlineSettlement<T> => ({ kind: 'rejected', error }),
    );
  const deadlineSettlement = new Promise<DeadlineSettlement<T>>((resolve) => {
    cancelDeadline = setBackgroundSafeTimeout(() => resolve({ kind: 'deadline' }), remainingMs);
  });

  return Promise.race([operationSettlement, deadlineSettlement]).finally(() => {
    cancelDeadline?.();
  });
}

// What is left of the connect budget, in whole milliseconds, for ble-plx's
// native connect timeout (#7038). Rounded up and never below 1: ble-plx reads
// an integer, and a 0 would time the attempt out before it began.
function remainingNativeTimeoutMs(deadlineMs: number): number {
  return Math.max(1, Math.ceil(deadlineMs - performance.now()));
}

function connectionTimeoutError(): Error {
  return new Error('Connection timed out — board may be powered off');
}

/**
 * Whether the inter-chunk pacing timer will actually fire right now.
 *
 * On Android, React Native's JavaTimerManager stops firing JS timers once the
 * activity pauses (`onHostPause`) unless a headless JS task is running, while
 * the JS thread itself keeps running. So a send started from the session
 * notification with the app in the background wrote chunk 1 and then sat in
 * `setTimeout` until the app came back, by which point the board had thrown
 * the partial packet away (#7025). With the app in the background, skip the
 * pause between chunks: each ble-plx write already resolves only after the
 * native GATT write completes, so the chunks still go out one at a time.
 * Foreground sends keep the delay unchanged. iOS never pauses JS timers this
 * way, and its store build writes natively anyway.
 */
function canPaceChunksWithJsTimer(): boolean {
  return Platform.OS !== 'android' || AppState.currentState === 'active';
}

/**
 * Find a write characteristic by service + characteristic UUID, returning
 * undefined when the service isn't present (react-native-ble-plx throws for an
 * absent service) so callers can fall back to another controller generation.
 */
async function findWriteCharacteristic(
  device: Device,
  serviceUuid: string,
  characteristicUuid: string,
): Promise<Characteristic | undefined> {
  try {
    const characteristics = await device.characteristicsForService(serviceUuid);
    return characteristics.find(
      (characteristic) => characteristic.uuid.toLowerCase() === characteristicUuid.toLowerCase(),
    );
  } catch {
    return undefined;
  }
}

export class RNBleAdapter implements BluetoothAdapter {
  private connectedDevice: Device | null = null;
  private controllerEvidence?: BleConnectionEvidence;
  private evidenceCollector?: BleEvidenceCollector;
  getControllerEvidence(): BleConnectionEvidence | undefined {
    if (!this.controllerEvidence || !this.evidenceCollector) return this.controllerEvidence;
    return {
      ...this.controllerEvidence,
      scan: this.evidenceCollector.snapshot(
        this.controllerEvidence.selectedDeviceId,
        this.controllerEvidence.scan.complete,
      ),
    };
  }

  private writeCharacteristic: Characteristic | null = null;
  private disconnectCallback: ((info?: BleDisconnectInfo) => void) | null = null;
  private disconnectSubscription: { remove: () => void } | null = null;
  // Negotiated ATT MTU for the current connection; sizes write chunks (#3230).
  private negotiatedMtu = DEFAULT_ATT_MTU;
  // Transport diagnostics of the most recently settled write, for analytics.
  private lastWriteDiagnostics: BleWriteDiagnostics | null = null;
  // Board-level demand for acknowledged writes (see BleAdapterOptions). Fixed
  // for the adapter's lifetime — the board it was built for doesn't change.
  private readonly preferWriteWithResponse: boolean;
  // Whether a transient first GATT connect failure gets one in-budget retry
  // (see BleAdapterOptions.enableAndroidConnectRetry) — Android only.
  private readonly enableAndroidConnectRetry: boolean;
  // GATT connect attempts made by the most recent connect, for analytics.
  // Domain is 0/1/2: the adapter is constructed per connect
  // (use-board-bluetooth.ts createBluetoothAdapter), so 0 means the flow never
  // reached the GATT connect at all (board not found, scan error), 1 means a
  // single attempt, and 2 means the retry ran.
  private lastConnectAttemptCount = 0;
  // Whether the retry of the most recent connect won the GATT connect. Read on
  // the failure path too, where the thrown error carries no result object: a
  // recovered GATT connect can still fail later at MTU negotiation or service
  // discovery, and `lastConnectAttemptCount === 2` alone can't tell that apart
  // from a retry that lost.
  private lastConnectRetrySucceeded = false;
  // The Android GATT status of the failed first attempt that set off the retry
  // (133 or 147), null when Android left the status out, and undefined when no
  // retry ran. For analytics: which handshake failure the retry was spent on.
  private lastConnectFirstAttemptCode: number | null | undefined = undefined;
  private readonly onDiagnosticPhase?: BleAdapterOptions['onDiagnosticPhase'];

  constructor(
    private readonly devicePicker: DevicePickerFn,
    private readonly scanFamily: BoardScanFamily = 'aurora',
    options?: BleAdapterOptions,
  ) {
    this.onDiagnosticPhase = options?.onDiagnosticPhase;
    this.preferWriteWithResponse = options?.preferWriteWithResponse ?? false;
    this.enableAndroidConnectRetry = options?.enableAndroidConnectRetry ?? false;
  }

  /** Connect the already-selected peripheral, optionally recovering one known
   * Android GATT handshake failure without rescanning or reopening the picker. */
  private async connectSelectedDevice(
    selectedDeviceId: string,
    scanStopped: Promise<void>,
  ): Promise<{ connected: Device; retrySucceeded: boolean }> {
    // Monotonic clock so a mid-connect wall-clock correction cannot stretch or
    // collapse the budget. The deadline arithmetic here relies on Vitest faking
    // `performance.now` alongside the timers — it does by default, so never add
    // an explicit `toFake` list that omits `performance` or the boundary tests
    // silently freeze the clock and pass for the wrong reason.
    const deadlineMs = performance.now() + CONNECTION_TIMEOUT_MS;

    // Android: let the scan stop before the connect starts. Some Android stacks
    // fail a GATT connect with status 133 while a scan is still running, and the
    // retry below would race the same scan. ble-plx resolves the stop as soon as
    // its native scan subscription is gone. The wait counts against the connect
    // budget, so a stop that never answers ends as the plain timeout instead of
    // a spinner. iOS keeps its fire-and-forget stop.
    if (this.enableAndroidConnectRetry) {
      const scanStop = await settleBeforeDeadline(() => scanStopped, deadlineMs);
      if (scanStop.kind === 'deadline') throw connectionTimeoutError();
    }

    // ble-plx also times each attempt out on a native (RxJava) timer, which
    // keeps running while Android has paused JS timers (#7038): the backstop on
    // a binary without the native delay the JS deadline uses. The JS deadline
    // stays: it is the iOS path's deadline and carries the copy we classify.
    // Attempt one gets the whole budget, as before the retry; attempt two only
    // what is left of it.
    const attemptConnect = (nativeTimeoutMs: number) => {
      this.lastConnectAttemptCount += 1;
      return settleBeforeDeadline(
        () => getBleManager().connectToDevice(selectedDeviceId, { timeout: nativeTimeoutMs }),
        deadlineMs,
      );
    };
    const cancelWithoutWaiting = () => {
      void getBleManager()
        .cancelDeviceConnection(selectedDeviceId)
        .catch(() => {});
    };

    const firstAttempt = await attemptConnect(CONNECTION_TIMEOUT_MS);
    if (firstAttempt.kind === 'deadline') {
      cancelWithoutWaiting();
      throw connectionTimeoutError();
    }
    if (firstAttempt.kind === 'fulfilled') {
      return { connected: firstAttempt.result, retrySucceeded: false };
    }

    const firstError = firstAttempt.error;
    if (!this.enableAndroidConnectRetry || !isRetryableAndroidConnectError(firstError)) {
      throw firstError;
    }

    // Close the failed native GATT handle before retrying. A rejection generally
    // means it was already closed, so it must not block the retry. A hanging
    // cleanup is bounded by the original connect deadline.
    const cleanup = await settleBeforeDeadline(
      () => getBleManager().cancelDeviceConnection(selectedDeviceId),
      deadlineMs,
    );
    if (cleanup.kind === 'deadline') throw firstError;

    // Checked after cleanup, which can eat into the budget. With this much left
    // the backoff always ends before the deadline, so a plain wait is enough.
    if (deadlineMs - performance.now() < ANDROID_CONNECT_RETRY_BACKOFF_MS + MIN_RETRY_CONNECT_WINDOW_MS) {
      throw firstError;
    }
    // Set once the retry is certain to run, so it never describes a retry that
    // the window check above turned down.
    this.lastConnectFirstAttemptCode = blePlxErrorCodes(firstError).androidErrorCode ?? null;
    await backgroundSafeDelay(ANDROID_CONNECT_RETRY_BACKOFF_MS);

    const secondAttempt = await attemptConnect(remainingNativeTimeoutMs(deadlineMs));
    if (secondAttempt.kind === 'deadline') {
      cancelWithoutWaiting();
      throw connectionTimeoutError();
    }
    if (secondAttempt.kind === 'fulfilled') {
      this.lastConnectRetrySucceeded = true;
      return { connected: secondAttempt.result, retrySucceeded: true };
    }

    // No third attempt. Close whatever handle attempt two left behind, whatever
    // it failed with — a non-retryable second error strands one just as readily.
    // Without waiting: we already hold the terminal error, so awaiting a cleanup
    // that may hang would only keep the climber on a spinner before we show it.
    cancelWithoutWaiting();
    throw secondAttempt.error;
  }

  private diagnosticPhase(phase: string, attributes?: DiagnosticAttributes): void {
    try {
      this.onDiagnosticPhase?.(phase, attributes);
    } catch {
      /* No transport side effects. */
    }
  }

  async getConnectionDiagnostics(): Promise<BleConnectionDiagnostics | null> {
    const characteristic = this.writeCharacteristic;
    if (!this.connectedDevice || !characteristic) return null;
    const usesWithoutResponse =
      !this.preferWriteWithResponse &&
      (this.scanFamily !== 'moonboard' || (characteristic.isWritableWithoutResponse ?? true));
    return {
      chosenWriteType: usesWithoutResponse ? 'withoutResponse' : 'withResponse',
      supportsWriteWithoutResponse: characteristic.isWritableWithoutResponse,
      supportsWriteWithResponse: characteristic.isWritableWithResponse,
      negotiatedMtu: this.negotiatedMtu,
      chunkSize:
        this.scanFamily === 'moonboard' ? MAX_BLUETOOTH_MESSAGE_SIZE : effectiveChunkSizeForMtu(this.negotiatedMtu),
    };
  }

  async isAvailable(): Promise<boolean> {
    return waitForBlePoweredOn();
  }

  // The scan/select flow mirrors NativeIosBleAdapter.requestAndConnect. Kept in lockstep
  // by hand; if you change one, change the other. The background guards (#7038:
  // no grace window for a background connect, the native-clock scan timeout, the native
  // connect timeout) are Android's alone: iOS keeps firing JS timers, and its
  // background reconnect runs in Swift. With a saved board (#5658) it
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
    // Reset up front so a reused adapter whose reconnect fails before MTU
    // negotiation can't write with the previous connection's stale MTU, and
    // whose reconnect fails before the GATT connect (scan error, board not
    // found) reports 0 attempts rather than the previous connect's numbers.
    const evidenceCollector = new BleEvidenceCollector('connection_picker', Platform.OS);
    this.evidenceCollector = evidenceCollector;
    this.controllerEvidence = { scan: evidenceCollector.snapshot() };
    this.negotiatedMtu = DEFAULT_ATT_MTU;
    this.lastConnectAttemptCount = 0;
    this.lastConnectRetrySucceeded = false;
    this.lastConnectFirstAttemptCode = undefined;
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
    // Decided once, at the tap (#7038): a connect started in the background (the
    // session notification's bulb) never shows a list, so it auto-selects for
    // the whole scan even if the climber opens the app part-way through.
    const backgroundConnect = AppState.currentState !== 'active';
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

    // The scan start and the timers live inside the try so that a
    // startDeviceScan failure still runs the finally — otherwise the scan could
    // be left running and the timers (if any) uncleared.
    let pickerFallbackId: ReturnType<typeof setTimeout> | undefined;
    let cancelScanTimeout: (() => void) | undefined;
    let selectedDeviceId: string;
    let scanStopped: Promise<void>;
    const scanToken = Symbol('board-picker-scan');
    try {
      // Scan UNFILTERED and filter results in JS (isLikelyBoardDevice below).
      // A hardware service-UUID ScanFilter never matches by name, and on Android
      // its offloaded matcher is unreliable for a 128-bit UUID a box carries only
      // in its scan-response PDU — such a box can be dropped before JS ever sees
      // it. MoonBoard already required an unfiltered scan; Aurora matches it since
      // #3806. The JS filter reads ble-plx's merged advertise+scan-response
      // record, so it still surfaces both Aurora-built (`Kilter Board#serial@N`)
      // and Kilter-built bare-name (`Kilter Board`) boxes while rejecting
      // non-boards.
      //
      // Do NOT read this as "the Aurora scan filter caused the Android
      // empty-picker regression" — an earlier version of this comment did, and it
      // sent at least one investigation down a dead end (#3821). The filter was
      // cleared: 2.1.0 shipped the same filter and was healthy, and the ~2x rise
      // in Android `devicesTotal=0` tracks the Expo 57 / React Native 0.86 native
      // scan-reliability drop instead. #3806 (unfiltering) was explicitly
      // robustness-only; #3811 (LowLatency, see scan-options.ts) is the
      // root-cause mitigation. Unfiltering here buys name-only discovery, not a
      // regression fix — and it is an ANDROID argument: iOS CoreBluetooth scans
      // actively in the foreground and merges ADV + SCAN_RSP before filtering, so
      // the native iOS path keeps its service filter on purpose.
      // High-power scan options (LowLatency on Android) — see scan-options.ts.
      this.diagnosticPhase('scan-start');
      noteBleScanStarted(scanToken);
      void getBleManager().startDeviceScan(null, HIGH_POWER_BOARD_SCAN_OPTIONS, (scanError, scannedDevice) => {
        if (scanError) {
          if (releaseBleScan(scanToken)) void getBleManager().stopDeviceScan();
          // Surface the failure immediately so the user sees feedback instead
          // of waiting out the 30s scan window (the picker, if open, closes too).
          rejectSelection(new Error(`BLE scan failed: ${scanError.message}`));
          return;
        }

        if (!scannedDevice) return;

        const evidence = evidenceCollector.observe(blePlxEvidencePacket(scannedDevice));
        const deviceName = scannedDevice.localName ?? scannedDevice.name ?? undefined;
        // Overflow UUIDs cover iOS peripherals whose advertisement is too full
        // to carry the service list in the main packet.
        const advertisedServiceUuids = [
          ...(scannedDevice.serviceUUIDs ?? []),
          ...(scannedDevice.overflowServiceUUIDs ?? []),
        ];
        if (
          !isLikelyBoardDevice({ name: deviceName, serviceUuids: advertisedServiceUuids, scanFamily: this.scanFamily })
        ) {
          return;
        }

        const device: DiscoveredDevice = {
          deviceId: scannedDevice.id,
          evidence,
          name: deviceName,
          rssi: scannedDevice.rssi ?? -100,
          // ble-plx surfaces these as base64; normalize to hex so the recon
          // payload matches the native iOS path (omitted when absent/empty).
          manufacturerData: base64ToHex(scannedDevice.manufacturerData),
          serviceData: serviceDataToHex(scannedDevice.serviceData),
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

      // Grace window: if the saved board hasn't matched by now, stop auto-selecting
      // and let the picker show the list. The scan keeps running, so the list
      // live-updates. Never for a background connect (#7038): its list is never
      // shown, so ending auto-select would leave a board that turns up later in
      // a list nobody can see.
      pickerFallbackId =
        hasTarget && !backgroundConnect ? setTimeout(endTargetSearch, SERIAL_RECONNECT_GRACE_MS) : undefined;

      // On the native clock as well as the JS one: Android stops firing JS timers
      // while the activity is paused, and a background connect would otherwise
      // scan until the app came back (#7038).
      cancelScanTimeout = setBackgroundSafeTimeout(() => {
        if (releaseBleScan(scanToken)) void getBleManager().stopDeviceScan();
        // Belt-and-suspenders: end a search still running even if the grace
        // window never fired, so the picker is showing the list.
        endTargetSearch();
        // The picker stays open whatever the scan found: tell it the scan stopped
        // so it drops the spinner. With boards listed the climber can still pick
        // one. With none it shows its empty state (tips, Scan again, the location
        // hints and the no-lights offer), which a reject here used to replace with
        // a dead-end alert (#5654). The climber leaves it by cancelling. A picker
        // nobody ever saw (a background connect) ends the connect instead, with
        // "board not found": the picker owns that, not this timer (#7038).
        scanStoppedListener?.();
      }, SCAN_TIMEOUT_MS);

      selectedDeviceId = await selectionPromise;
      evidenceCollector.select(
        selectedDeviceId,
        [...devices.values()].find((device) => device.deviceId === selectedDeviceId)?.evidence,
      );
      this.controllerEvidence = { scan: evidenceCollector.snapshot(selectedDeviceId, true), selectedDeviceId };
      this.diagnosticPhase('picker-selected', { devicesFound: devices.size });
    } finally {
      this.controllerEvidence = {
        ...this.controllerEvidence,
        scan: evidenceCollector.snapshot(this.controllerEvidence?.selectedDeviceId, true),
      };
      // A late advert after a cancel or a pick must not auto-select.
      autoSelecting = false;
      if (pickerFallbackId) clearTimeout(pickerFallbackId);
      cancelScanTimeout?.();
      // Kept, not voided: on Android the connect below waits for the scan to
      // stop first (connectSelectedDevice). A rejected stop never blocks it.
      scanStopped = releaseBleScan(scanToken)
        ? Promise.resolve(getBleManager().stopDeviceScan()).catch(() => {})
        : Promise.resolve();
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

    this.diagnosticPhase('native-connect');
    const { connected, retrySucceeded } = await this.connectSelectedDevice(selectedDeviceId, scanStopped);

    let deviceWithServices: Device;
    let writeCharacteristic: Characteristic;
    // The OS link already exists, but disconnect() cannot see it until setup
    // succeeds. Failed discovery must release this attempt's selected device.
    try {
      // Negotiate MTU before service discovery (Android requires this order
      // for best results; iOS handles MTU automatically but the call is safe).
      // The negotiated value sizes write chunks below — fewer, larger writes
      // per climb, mirroring the native iOS path and the official Kilter app
      // (#3230). Skipped for the moonboard family: chunks stay at 20 there
      // regardless, and the original RedBearLab box is old enough that the
      // fewer GATT ops we throw at it, the better.
      // `||` (not `??`) is deliberate: ble-plx types mtu as number, so the only
      // bad runtime values are falsy ones (0/NaN), which must also fall back.
      this.diagnosticPhase('mtu-request');
      if (this.scanFamily === 'moonboard') {
        this.negotiatedMtu = DEFAULT_ATT_MTU;
      } else {
        try {
          const negotiated = await connected.requestMTU(REQUESTED_ATT_MTU);
          this.negotiatedMtu = negotiated.mtu || DEFAULT_ATT_MTU;
        } catch {
          // Negotiation failed — fall back to the default ATT 23 (20 usable).
          this.negotiatedMtu = connected.mtu || DEFAULT_ATT_MTU;
        }
      }

      this.diagnosticPhase('service-discovery', { mtu: this.negotiatedMtu });
      const discoveredDevice = await connected.discoverAllServicesAndCharacteristics();
      // services() reads the already-discovered cache; telemetry cannot make a
      // usable connection fail when an older adapter does not expose it.
      try {
        const services =
          typeof discoveredDevice.services === 'function' ? await discoveredDevice.services() : undefined;
        this.controllerEvidence = {
          ...this.controllerEvidence!,
          discoveredServices: services?.map((service) => service.uuid),
          discoveryMode: 'full',
          discoveryOutcome: 'complete',
        };
      } catch {
        /* diagnostic cache unavailable */
      }

      // Newer controllers expose the write characteristic on the Nordic UART
      // service. The original MoonBoard (RedBearLab) LED box uses a different
      // service, so fall back to it for the moonboard family.
      let discoveredWriteCharacteristic = await findWriteCharacteristic(
        discoveredDevice,
        UART_SERVICE_UUID,
        UART_WRITE_CHARACTERISTIC_UUID,
      );
      if (!discoveredWriteCharacteristic && this.scanFamily === 'moonboard') {
        discoveredWriteCharacteristic = await findWriteCharacteristic(
          discoveredDevice,
          REDBEARLAB_SERVICE_UUID,
          REDBEARLAB_WRITE_CHARACTERISTIC_UUID,
        );
      }

      if (!discoveredWriteCharacteristic) {
        throw new Error('UART write characteristic not found');
      }

      deviceWithServices = discoveredDevice;
      writeCharacteristic = discoveredWriteCharacteristic;
      this.controllerEvidence = {
        ...this.controllerEvidence!,
        writeServiceUuid: discoveredWriteCharacteristic.serviceUUID,
        writeCharacteristicUuid: discoveredWriteCharacteristic.uuid,
      };
    } catch (error) {
      this.controllerEvidence = { ...this.controllerEvidence!, discoveryOutcome: 'failed' };
      // A failed cancellation must not replace the original setup error.
      await getBleManager()
        .cancelDeviceConnection(selectedDeviceId)
        .catch(() => {});
      throw error;
    }

    this.connectedDevice = deviceWithServices;
    this.writeCharacteristic = writeCharacteristic;
    this.diagnosticPhase('transport-ready', { mtu: this.negotiatedMtu });

    this.disconnectSubscription = getBleManager().onDeviceDisconnected(selectedDeviceId, (error, _device) => {
      this.connectedDevice = null;
      this.writeCharacteristic = null;
      this.disconnectSubscription?.remove();
      this.disconnectSubscription = null;
      this.disconnectCallback?.(bleErrorToDisconnectInfo(error));
    });

    return {
      deviceId: selectedDeviceId,
      deviceName: selectedDeviceName,
      evidence: this.controllerEvidence,
      manufacturerData: selectedManufacturerData,
      serviceData: selectedServiceData,
      retrySucceeded,
    };
  }

  async disconnect(): Promise<void> {
    if (this.disconnectSubscription) {
      this.disconnectSubscription.remove();
      this.disconnectSubscription = null;
    }

    if (this.connectedDevice) {
      const deviceId = this.connectedDevice.id;
      this.connectedDevice = null;
      this.writeCharacteristic = null;
      try {
        await getBleManager().cancelDeviceConnection(deviceId);
      } catch {
        // Device may already be disconnected
      }
    }
  }

  async write(data: Uint8Array, signal?: AbortSignal): Promise<void> {
    const writeCharacteristic = this.writeCharacteristic;
    if (!writeCharacteristic) {
      throw new Error('Not connected');
    }

    // Aurora chunks are sized from the negotiated MTU (clamped well below the
    // ATT-512 cliff, see #3230). Both MoonBoard generations stay on the proven
    // 20-byte chunks, mirroring the native iOS effectiveChunkSize gating.
    const chunkSize =
      this.scanFamily === 'moonboard' ? MAX_BLUETOOTH_MESSAGE_SIZE : effectiveChunkSizeForMtu(this.negotiatedMtu);
    const chunks = splitMessages(data, chunkSize);
    // Aurora boards always use write-without-response (proven path; on some
    // iOS versions the characteristic under-reports the property but still
    // needs no-response). Only the original MoonBoard (RedBearLab) write
    // characteristic — which advertises `.write` only — falls back to
    // write-with-response, mirroring the native preferredWriteType gating.
    // Android sends no-response writes regardless, so this only matters on
    // Expo Go iOS. Decided once per write (the characteristic object never
    // changes mid-write, only nulls on disconnect) so the dispatch below and
    // the diagnostics report the same value by construction.
    //
    // preferWriteWithResponse overrides both gates: the Woods board's firmware
    // is Arduino-class and its protocol spec (§8) mandates acknowledged writes,
    // whatever its Nordic-UART characteristic advertises. The acknowledgement
    // also paces the 20-byte chunks for us. Aurora never sets the flag, so it
    // stays unconditionally on write-without-response.
    const usesWithoutResponse =
      !this.preferWriteWithResponse &&
      (this.scanFamily !== 'moonboard' || (writeCharacteristic.isWritableWithoutResponse ?? true));
    // Every write through this adapter is JS-driven (Android has no
    // widget-intent write path), hence the fixed 'js' origin. Only the board
    // preference names a writeTypeSource — the family/characteristic gate is
    // this adapter's long-standing default and has never reported one.
    this.lastWriteDiagnostics = {
      origin: 'js',
      writeType: usesWithoutResponse ? 'withoutResponse' : 'withResponse',
      ...(this.preferWriteWithResponse ? { writeTypeSource: 'boardPreference' as const } : {}),
      negotiatedMtu: this.negotiatedMtu,
      chunkSize,
      chunkCount: chunks.length,
    };

    await writeChunkSeries(
      chunks,
      async (chunk) => {
        // Re-check the characteristic before each chunk — a mid-write
        // disconnect sets it to null via the onDeviceDisconnected handler.
        const characteristic = this.writeCharacteristic;
        if (!characteristic) {
          throw new Error('Device disconnected during write');
        }

        const base64Chunk = uint8ArrayToBase64(chunk);

        try {
          if (usesWithoutResponse) {
            await characteristic.writeWithoutResponse(base64Chunk);
          } else {
            await characteristic.writeWithResponse(base64Chunk);
          }
        } catch (error) {
          // react-native-ble-plx surfaces a mid-write drop as a BleError whose
          // message (e.g. CharacteristicWriteFailed — "Characteristic … write
          // failed for device …") doesn't name the disconnect, so
          // isDisconnectionError can't classify it from the message. Probe the
          // live link: if the device is actually gone, normalise to the
          // disconnect signature the write-failure path keys on so the lightbulb
          // darkens; otherwise rethrow the original error untouched (a genuine
          // transient write failure on a live link must not look like a drop).
          const stillConnected = await this.connectedDevice?.isConnected().catch(() => false);
          if (!stillConnected) {
            throw new BleWriteDisconnectedError(error);
          }
          throw error;
        }
      },
      {
        signal,
        delayMs: INTER_CHUNK_DELAY_MS,
        shouldDelay: canPaceChunksWithJsTimer,
        abortError: () => new DOMException('Write aborted', 'AbortError'),
      },
    );
  }

  onDisconnect(callback: (info?: BleDisconnectInfo) => void): () => void {
    this.disconnectCallback = callback;
    return () => {
      this.disconnectCallback = null;
    };
  }

  // ble-plx can't observe CoreBluetooth-style flow control, so this only
  // carries the MTU/chunking story; the park/resume fields are iOS-native-only.
  async getLastWriteDiagnostics(): Promise<BleWriteDiagnostics | null> {
    return this.lastWriteDiagnostics;
  }

  // 0 when the flow never reached the GATT connect, 1 for a single attempt,
  // 2 when the retry ran. This is the retry denominator only — on its own it
  // says nothing about the outcome, because the connect can still fail after a
  // recovered GATT connect. Read it with getLastConnectRetrySucceeded().
  getLastConnectAttemptCount(): number {
    return this.lastConnectAttemptCount;
  }

  // True when the retry of the most recent connect won its GATT connect, even
  // if a later stage then failed. Together with getLastConnectAttemptCount()
  // this makes the retry hit rate unambiguous on both events:
  // 2 + true = the retry recovered the GATT connect (a save, whether or not
  // MTU/discovery then failed); 2 + false = the retry ran and lost.
  getLastConnectRetrySucceeded(): boolean {
    return this.lastConnectRetrySucceeded;
  }

  // The GATT status that set off the retry: 133 or 147, null when Android left
  // it out, undefined when no retry ran.
  getLastConnectFirstAttemptCode(): number | null | undefined {
    return this.lastConnectFirstAttemptCode;
  }
}

// Normalise a react-native-ble-plx disconnect error into the cross-adapter
// shape. `onDeviceDisconnected` passes null on a clean drop; an unexpected drop
// (RF loss, another central grabbing the board) carries a BleError whose
// iosErrorCode/androidErrorCode is the platform's real reason code.
function bleErrorToDisconnectInfo(error: BleError | null): BleDisconnectInfo {
  if (!error) return { source: 'ble-plx' };
  return {
    source: 'ble-plx',
    bleErrorCode: error.errorCode,
    iosErrorCode: error.iosErrorCode ?? undefined,
    androidErrorCode: error.androidErrorCode ?? undefined,
    description: error.reason ?? error.message ?? undefined,
  };
}
