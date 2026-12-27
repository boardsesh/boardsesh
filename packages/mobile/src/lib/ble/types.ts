import type { BleConnectionEvidence, BleEvidenceDevice } from './controller-evidence';
import type { BleConnectionDiagnostics } from '../sentry';
import type { DiagnosticAttributes } from '../mobile-diagnostics';

export type IosFirstConnectDiagnostics = {
  iosFirstConnectMs: number;
  iosFirstConnectFailure?:
    | 'link_timeout'
    | 'services_timeout'
    | 'characteristic_timeout'
    | 'setup_disconnect'
    | 'unclassified_timeout'
    | 'other';
};

export type BleConnection = {
  evidence?: BleConnectionEvidence;
  deviceId: string;
  deviceName?: string;
  // The selected controller connected on the one allowed retry.
  retrySucceeded?: boolean;
  // Advertisement recon payload of the connected device, threaded through so the
  // `Bluetooth Connection Success` event can carry it. See `AdvertisementRecon`.
  manufacturerData?: string;
  serviceData?: Record<string, string>;
};

export type DiscoveredDevice = {
  evidence?: BleEvidenceDevice;
  deviceId: string;
  name?: string;
  rssi: number;
} & AdvertisementRecon;

// Undocumented advertisement payload captured for PostHog reconnaissance. Newer
// Kilter-built boxes advertise a bare name with no `#serial@apiLevel` suffix, so
// the serial / LED generation may ride in manufacturer data or per-UUID service
// data instead. Canonical encoding is lowercase hex (both native iOS and the
// ble-plx base64→hex path normalize to it) so the field is comparable across
// platforms. Parsed nowhere yet — capture + telemetry only.
export type AdvertisementRecon = {
  manufacturerData?: string;
  serviceData?: Record<string, string>;
};

// Names the BLE PROTOCOL FAMILY, not a board brand. 'aurora' = the Aurora
// advertised-service boards (Kilter/Tension/...). 'moonboard' = the Nordic-UART
// family: MoonBoard AND Woods both ride it (same scan UUIDs, 20-byte chunks, no
// MTU negotiation) — Woods maps here via `scanFamilyForBoard`, with its
// board-specific transport need (acknowledged writes) expressed separately as
// `BleAdapterOptions.preferWriteWithResponse`, not as a third family. Before
// adding a variant for a new UART board, check whether an adapter option covers
// it: every consumer branches two ways on this type.
export type BoardScanFamily = 'aurora' | 'moonboard';

// Best-effort reason for an unsolicited BLE drop, surfaced to analytics so we
// can tell a takeover (another phone grabbing the last-connection-wins board)
// apart from a range/idle timeout or an app-driven write-stall recovery. Fields
// are sparse — each adapter fills only what its platform exposes. `source` names
// which adapter observed the drop so a missing code reads as "platform didn't
// report one" rather than "we forgot to capture it".
export type BleDisconnectInfo = {
  source: 'native-ios' | 'ble-plx' | 'write-failure';
  // CoreBluetooth CBError code (native-ios: NSError.code; ble-plx: iosErrorCode).
  iosErrorCode?: number;
  // Android GATT status (ble-plx androidErrorCode).
  androidErrorCode?: number;
  // react-native-ble-plx BleErrorCode enum value.
  bleErrorCode?: number;
  // NSError domain (native-ios) — distinguishes CBErrorDomain from CBATTErrorDomain.
  errorDomain?: string;
  // App-side classification for drops we caused (write-stall recovery paths).
  context?: string;
  // Human-readable description (localizedDescription / ble-plx reason or message).
  description?: string;
};

// A saved-board search can still auto-connect while the list fills.
export type DevicePickerTargetSearch = {
  // Idempotently stop matching before a manual pick starts its asynchronous lookup.
  stopAutoSelect: () => void;
};

// Adapter → picker signals for a targeted connect. At most one fires.
export type DevicePickerTargetListeners = {
  // The grace window ran out or the climber tapped a row.
  onTargetSearchEnded: () => void;
  // The adapter auto-selected the saved board and has ALREADY settled its
  // selection. The picker closes without a choice.
  onTargetFound: () => void;
};

// The picker subscribes for live device updates and, optionally, a one-shot
// signal that the scan has stopped (timeout) so it can drop its "scanning"
// spinner instead of implying a scan that's no longer running. The target
// arguments are passed only for a targeted connect, and both are optional so
// an adapter without one (web) needs no change.
// Transports can abort a picker whose connection attempt has ended.
export type DevicePickerFn = (
  subscribe: (
    onUpdate: (devices: DiscoveredDevice[]) => void,
    onScanStopped?: () => void,
    targetListeners?: DevicePickerTargetListeners,
  ) => void,
  targetSearch?: DevicePickerTargetSearch,
  signal?: AbortSignal,
) => Promise<string>;

// Per-write transport diagnostics (#3230), attached to the Climb Sent to Board
// analytics events. Sparse by platform: native iOS reports the full
// flow-control story (parks, resume source, watchdog); the ble-plx (Android)
// adapter only knows its negotiated MTU and chunking. Every field optional so
// adapters/binaries that can't report a value simply omit it.
export type BleWriteDiagnostics = {
  origin?: 'js' | 'native';
  writeType?: 'withoutResponse' | 'withResponse';
  initialWriteType?: 'withoutResponse' | 'withResponse';
  finalWriteType?: 'withoutResponse' | 'withResponse';
  writeTypeSource?:
    | 'defaultWithoutResponse'
    | 'watchdogFallback'
    | 'learnedPersistentFallback'
    | 'moonboardCharacteristic'
    // The board itself demands the write type, whatever the characteristic
    // advertises — see BleAdapterOptions.preferWriteWithResponse. JS-adapter
    // only; the Swift writer reports its equivalent as `woodsProtocol`.
    | 'boardPreference'
    // Swift writer only: the Woods spec-§8 acknowledged-write mandate, and the
    // proactive bare-Aurora-name with-response hint.
    | 'woodsProtocol'
    | 'bareNameHint';
  chunkSize?: number;
  // PLANNED chunks for the write on both platforms (stamped at enqueue), not
  // progress — a write that fails mid-stream still reports the full plan.
  chunkCount?: number;
  negotiatedMaxWriteWithoutResponse?: number;
  negotiatedMtu?: number;
  parkCount?: number;
  peripheralIsReadyFired?: boolean;
  lastResumeSource?: 'callback' | 'poll' | 'bypass' | 'withResponse';
  maxParkMs?: number;
  totalParkMs?: number;
  watchdogTripped?: boolean;
  canSendAtTrip?: boolean;
  durationMs?: number;
};

// Diagnostics for a connect that failed during GATT discovery (#3480), for
// tagging the `service_missing` failure. Populated only by native iOS; a
// rejected connect promise can't carry it, so the adapter stashes it and the
// hook reads it right after the failure.
export type BleConnectDiagnostics = {
  // Service UUIDs the peripheral actually exposed before discovery failed. The
  // native module always reports this (possibly empty) when it hands back a
  // diagnostics object, so it's required. Empty means the board advertised no
  // known write service (stale iOS GATT cache or a decoy peripheral matched by
  // name); unfamiliar UUIDs point at a controller generation we don't handle yet.
  discoveredServices: string[];
};

/**
 * Per-board transport preferences handed to an adapter at construction.
 *
 * `preferWriteWithResponse` forces acknowledged GATT writes (write request)
 * regardless of what the write characteristic advertises. The Woods board needs
 * it: its protocol spec (§8, `packages/shared/woods-ble-protocol/docs/WOODS_BLUETOOTH_PROTOCOL_SPEC.md`) mandates
 * write requests, and the acknowledgement also paces the 20-byte chunks for its
 * Arduino-class firmware. Aurora boards must never set it — write-without-
 * response is their proven path.
 *
 * Only `RNBleAdapter` acts on it in JS. `NativeIosBleAdapter` accepts it for
 * signature symmetry: the write type of a native write is chosen in Swift
 * (`BoardBleEncoding.preferredWriteType`), which honours acknowledged-write
 * boards itself on binaries ≥ #3314. The factory routes such a board through
 * `RNBleAdapter` whenever the running binary can't (`nativeBleSupportsBoard`).
 *
 * `boardName` exists for that routing decision — the factory asks the native
 * module whether this binary's Swift encoder supports the board.
 */
export type BleAdapterOptions = {
  preferWriteWithResponse?: boolean;
  boardName?: string;
  // RNBleAdapter only: wait for the scan to stop before the GATT connect, and
  // retry one transient first GATT connect failure before surfacing it. Android
  // only — set by createBluetoothAdapter from Platform.OS, never by a board's
  // own preferences.
  enableAndroidConnectRetry?: boolean;
  /** A native iOS timeout may retry only while the original request still owns the board. */
  canRetryConnection?: () => boolean;
  /** Cancel only the pending native iOS retry, before it can relight the board. */
  retrySignal?: AbortSignal;
  /** Internal best-effort phase callback; never alters transport behavior. */
  onDiagnosticPhase?: (phase: string, attributes?: DiagnosticAttributes) => void;
};

export type BleDisconnectOptions = { keepBoard?: boolean };

export type BluetoothAdapter = {
  /** Snapshot belonging only to this adapter's latest connection attempt. */
  getControllerEvidence?(): BleConnectionEvidence | undefined;
  /** False for a transient transport whose peripheral identity cannot be reconnected after restart. */
  readonly persistConnection?: boolean;
  isAvailable(): Promise<boolean>;
  // `targetSerial` (Aurora) / `targetDeviceId` (MoonBoard) auto-select the
  // remembered board on the reconnect scan while the picker shows "searching";
  // with neither, the picker opens straight to the list.
  requestAndConnect(targetSerial?: string, targetDeviceId?: string): Promise<BleConnection>;
  /**
   * `keepBoard`: free the board but keep the native pairing (a hang-up, for as
   * long as JS remembers the board, or Disconnect Bluetooth when driving
   * ends), so the iOS Live Activity bulb can reconnect to it. Only the native
   * iOS adapter forgets a board on disconnect, so the others ignore it.
   */
  disconnect(options?: BleDisconnectOptions): Promise<void>;
  write(data: Uint8Array, signal?: AbortSignal): Promise<void>;
  onDisconnect(callback: (info?: BleDisconnectInfo) => void): () => void;
  // Transport diagnostics of the adapter's most recently settled write
  // (success or failure), for analytics tagging. Optional: web-era adapters
  // and old binaries don't report any.
  getConnectionDiagnostics?(): Promise<BleConnectionDiagnostics | null>;
  getLastWriteDiagnostics?(): Promise<BleWriteDiagnostics | null>;
  // Diagnostics of the adapter's most recent failed connect, for tagging a
  // service_missing report. Optional: only native iOS reports it.
  getLastConnectDiagnostics?(): Promise<BleConnectDiagnostics | null>;
  // GATT connect attempts the adapter's most recent connect made: 0 when it
  // never reached the connect, 1 for a single attempt, 2 when the adapter
  // retried. Absent on web.
  getLastConnectAttemptCount?(): number;
  // From the prepared native request to its first result, excluding scan and retry.
  getIosFirstConnectDiagnostics?(): IosFirstConnectDiagnostics | undefined;
  // Whether that retry won its GATT connect, even if the connect then failed
  // downstream (MTU, discovery). Needed on the failure path, where the thrown
  // error carries no `retrySucceeded`. Absent on web.
  getLastConnectRetrySucceeded?(): boolean;
  // The Android GATT status of the first attempt that set off that retry (133
  // or 147), null when Android left it out, undefined when no retry ran.
  // Only the Android adapter has a GATT status.
  getLastConnectFirstAttemptCode?(): number | null | undefined;
};
