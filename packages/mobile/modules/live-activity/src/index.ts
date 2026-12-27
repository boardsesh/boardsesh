import { requireOptionalNativeModule, type EventSubscription } from 'expo-modules-core';

// --- BoardBle native module ---

export type NativeBleScanEvent = {
  /** Evidence scan identity and true peripheral cache name on newer binaries. */
  scanId?: string;
  cachedName?: string;
  device: { deviceId: string; name: string };
  localName: string;
  rssi: number;
  /**
   * Advertised service UUIDs from the advertisement packet. Only present on
   * binaries new enough to scan unfiltered (the ones that also expose
   * `getConnectedDevice`); older binaries scan with a native UUID filter and
   * omit the field.
   */
  serviceUuids?: string[];
  /**
   * Advertisement manufacturer-specific data, lowercase hex. Recon-only
   * (parsed nowhere yet): newer bare-name boxes may carry their serial / LED
   * generation here. Optional — omitted when the packet has none, and absent
   * on binaries older than this field.
   */
  manufacturerData?: string;
  /**
   * Advertisement service-data, `{ uuid: hexBytes }`. Where the undocumented
   * custom GATT UUIDs would surface if advertised. Optional/omitted as above.
   */
  serviceData?: Record<string, string>;
};

export type NativeBleDisconnectEvent = {
  deviceId: string;
  // CoreBluetooth disconnect reason, present when iOS supplied an NSError on
  // didDisconnectPeripheral. Absent on a clean/expected drop, or when the drop
  // came from an app-driven write-stall recovery (which sets `context` instead).
  errorCode?: number;
  errorDomain?: string;
  errorDescription?: string;
  // App-side classification for drops the native layer caused itself (write-stall
  // budget exhausted, recovery reconnect failed/timed out).
  context?: string;
};

export type NativeBleConnectedEvent = {
  deviceId: string;
  deviceName?: string;
};

export type NativeBleControllerEvidence = {
  manufacturerDataOriginalBytes?: number;
  serviceDataOriginalBytes?: Record<string, number>;
  discoveredServicesOriginalCount?: number;
  version?: number;
  deviceId: string;
  localName?: string;
  cachedName?: string;
  serviceUuids?: string[];
  manufacturerData?: string;
  serviceData?: Record<string, string>;
  observedAt?: string;
  advertisementStatus: 'observed' | 'cached' | 'not_observed';
  truncated?: boolean;
  connectionGeneration?: number;
  discoveredServices?: string[];
  discoveryMode?: 'targeted' | 'full';
  discoveryOutcome?: 'pending' | 'complete' | 'failed';
  writeServiceUuid?: string;
  writeCharacteristicUuid?: string;
};

/** Immutable success evidence returned by newer token-bound native connects. */
export type NativeBlePreparedConnectResult = {
  deviceId: string;
  preparationToken: string;
  connectionGeneration: number;
  controllerEvidence: NativeBleControllerEvidence;
};

export type NativeBleScanEvidence = {
  version: 1;
  scanId: string;
  devices: NativeBleControllerEvidence[];
  complete: boolean;
  droppedCount: number;
};

export type NativeBleConnectedDevice = {
  controllerEvidence?: NativeBleControllerEvidence;
  deviceId: string;
  name?: string;
  /** The configuration successfully paired with this exact peripheral (#7122). */
  configKey?: string;
  /**
   * Connect-time BLE write diagnostics. Only present on binaries new enough to
   * report them (gate on a field being defined, not just on `getConnectedDevice`
   * existing). Used to diagnose write stalls: whether the UART RX characteristic
   * advertised write-without-response, and which write type was chosen.
   */
  characteristicProperties?: number;
  supportsWriteWithoutResponse?: boolean;
  chosenWriteType?: 'withoutResponse' | 'withResponse';
  maxWriteWithResponse?: number;
  maxWriteWithoutResponse?: number;
  /**
   * How the current connection came to be: a JS `connect`, the Live Activity
   * lightbulb, automatic write-stall recovery, or a CoreBluetooth state
   * restoration nobody in this process asked for. Empty string when the binary
   * has no provenance recorded. See #4499.
   */
  connectOrigin?: string;
  /**
   * True when this connection's success point was NOT allowed to re-light the
   * wall from the persisted queue — either nobody asked for it, or the request
   * that produced it was too old to still mean anything. See #4499.
   */
  implicitRelightSuppressed?: boolean;
};

/**
 * Per-write BLE transport telemetry (#3230), reported by the native write path
 * so `Climb Sent to Board` events can carry a measurable before/after for the
 * iOS 26.5 `peripheralIsReady` write stall. `write()` resolves it on success;
 * after a rejected write, fetch the failed write's copy via
 * `getLastWriteDiagnostics`.
 */
export type NativeBleWriteDiagnostics = {
  origin: 'js' | 'native';
  writeType: 'withoutResponse' | 'withResponse';
  initialWriteType?: 'withoutResponse' | 'withResponse';
  finalWriteType?: 'withoutResponse' | 'withResponse';
  writeTypeSource?:
    | 'defaultWithoutResponse'
    | 'watchdogFallback'
    | 'learnedPersistentFallback'
    | 'moonboardCharacteristic'
    | 'woodsProtocol'
    | 'bareNameHint';
  chunkSize: number;
  /** Planned chunks for the write (stamped at enqueue), not progress. */
  chunkCount: number;
  negotiatedMaxWriteWithoutResponse: number;
  /** Times a chunk parked on `canSendWriteWithoutResponse` during this write. */
  parkCount: number;
  /** Whether iOS delivered the `peripheralIsReady` delegate during this write. */
  peripheralIsReadyFired: boolean;
  /** What woke the last parked chunk: the delegate, poller, bypass, or fallback switch. */
  lastResumeSource?: 'callback' | 'poll' | 'bypass' | 'withResponse';
  maxParkMs: number;
  totalParkMs: number;
  /** The 5 s stall watchdog fired (the write then failed as write_timeout). */
  watchdogTripped: boolean;
  /** `canSendWriteWithoutResponse` at the moment the watchdog fired. */
  canSendAtTrip?: boolean;
  durationMs: number;
};

/**
 * Diagnostics for a connect that failed during GATT service/characteristic
 * discovery (#3480). Fetched via `getLastConnectDiagnostics` right after a
 * rejected `connect`, so a `service_missing` report can distinguish "the board
 * exposed nothing" (stale iOS cache / decoy peripheral → empty array) from an
 * unknown third controller generation (unfamiliar service UUIDs).
 */
export type NativeBleConnectDiagnostics = {
  controllerEvidence?: NativeBleControllerEvidence;
  /** Service UUIDs actually discovered on the peripheral before it failed. */
  discoveredServices: string[];
};

export type NativeBleConfigureBoardOptions = {
  boardName: string;
  layoutId: number;
  sizeId: number;
  /** Required by prepared-connection binaries for authorized updates (#7122). */
  configKey?: string;
  /** The bound peripheral expected to receive this configuration update. */
  deviceId?: string;
  apiLevel?: number;
  deviceName?: string;
  colorOverrides?: Record<string, string>;
  /**
   * MoonBoard grid rows (18 standard, 12 Mini) so native re-encodes (widget
   * intents, reconnect re-light) address the right serpentine grid (#3392).
   * Older binaries ignore it.
   */
  numRows?: number;
  /**
   * MoonBoard "V2" additional-LED feature — see BoardBleEncoding.swift
   * (makeMoonboardPacket). No-op on Aurora boards; older binaries ignore it.
   */
  lightAdjacentHolds?: boolean;
  /**
   * Whether the app was in the foreground when this configuration was pushed.
   * Native re-lights the wall on every `configureBoard` so a colour change
   * lands immediately; a background BLE wake also boots React Native, which
   * would otherwise repaint a wall the native connect gate deliberately kept
   * dark. Native defaults it to `true`, so an older JS bundle keeps today's
   * behaviour. See #4499.
   */
  appActive?: boolean;
};

export type NativeBlePrepareBoardConnectionOptions = NativeBleConfigureBoardOptions & { configKey: string };

/**
 * The app's Bluetooth authorization, as CoreBluetooth reports it before any
 * manager exists. `notDetermined` means the climber has never been asked.
 */
export type NativeBluetoothAuthorization = 'notDetermined' | 'allowedAlways' | 'denied' | 'restricted';

type BoardBleNativeModule = {
  /**
   * Boards this binary's Swift BLE layer can encode and drive natively.
   * Constant, exported by binaries ≥ #3314. Absent on older binaries — gate
   * every native board behaviour on it via `nativeBleSupportsBoard`
   * (packages/mobile/src/lib/ble/native-ios-adapter.ts) and treat absence as
   * the pre-#3314 surface (Aurora + MoonBoard, never Woods), because an OTA JS
   * update can run against an older binary.
   */
  nativeBoardControlBoards?: string[];
  isAvailable(): Promise<{ available: boolean }>;
  /**
   * Synchronous, side-effect free read of the app's Bluetooth authorization
   * (`CBManager.authorization`). Only on binaries that ask for Bluetooth at the
   * first scan instead of at launch: gate on
   * `typeof getBluetoothAuthorization === 'function'` (an OTA JS update can run
   * against an older binary). Any value outside `NativeBluetoothAuthorization`
   * means "can't tell". Read it through src/lib/ble/bluetooth-authorization.ts.
   */
  getBluetoothAuthorization?(): string;
  /**
   * Show the system Bluetooth alert if the climber has never answered it, and
   * resolve with their answer (same names as `getBluetoothAuthorization`).
   * Resolves at once when the question was already answered. Same binary gate
   * as `getBluetoothAuthorization`.
   */
  requestBluetoothAuthorization?(): Promise<string>;
  /** An empty `services` array means "scan unfiltered" on newer binaries. */
  startScan(services?: string[]): Promise<void>;
  stopScan(): Promise<void>;
  connect(deviceId: string): Promise<void>;
  /** Invalidate the old pairing before scanning. Requires connectPreparedBoard too. */
  prepareBoardConnection?(options: NativeBlePrepareBoardConnectionOptions): Promise<string>;
  /** Connect only for the attempt returned by prepareBoardConnection (#7122). */
  connectPreparedBoard?(deviceId: string, preparationToken: string): Promise<NativeBlePreparedConnectResult | void>;
  /** Shorter initial link deadline only when the foreground caller can retry. */
  connectPreparedBoardFirstAttempt?: BoardBleNativeModule['connectPreparedBoard'];
  disconnect(): Promise<void>;
  /**
   * Disconnect Bluetooth when driving ends (2.7): free the board but keep the
   * pairing, so the Live Activity bulb and the next Put on board reconnect to
   * it. `disconnect()` forgets it. Only on newer binaries: gate on
   * `typeof disconnectKeepingBoard === 'function'`.
   */
  disconnectKeepingBoard?(): Promise<void>;
  /**
   * Resolves the write's transport diagnostics on binaries new enough to
   * report them; older binaries resolve nothing. Treat a nullish result as
   * "no diagnostics".
   */
  write(value: string): Promise<NativeBleWriteDiagnostics | null | void>;
  cancelWrites(): Promise<void>;
  configureBoard(options: NativeBleConfigureBoardOptions): Promise<void>;
  /**
   * Returns the natively-connected board, or null. Only present on newer
   * binaries — its presence doubles as the feature gate for unfiltered
   * scanning, the `connected` event and connection adoption, so always check
   * `typeof getConnectedDevice === 'function'` before relying on any of them
   * (an OTA JS update can run against an older binary).
   */
  getConnectedDevice?(): Promise<NativeBleConnectedDevice | null>;
  /** Additive diagnostic APIs; never assumed present on an older native binary. */
  startScanWithEvidence?(serviceUuids: string[], scanId: string): Promise<void>;
  getScanEvidence?(scanId: string, selectedDeviceId: string): Promise<NativeBleScanEvidence | null>;
  getLastConnectDiagnosticsForDevice?(
    deviceId: string,
    preparationToken: string,
  ): Promise<NativeBleConnectDiagnostics | null>;
  /**
   * Diagnostics of the most recent failed JS write, for tagging the failure
   * analytics event (a rejected promise can't carry them). Only present on
   * newer binaries — gate on `typeof getLastWriteDiagnostics === 'function'`
   * (an OTA JS update can run against an older binary).
   */
  getLastWriteDiagnostics?(): Promise<NativeBleWriteDiagnostics | null>;
  /**
   * Diagnostics of the most recent failed JS connect, for tagging a
   * `service_missing` failure with the services the board actually exposed (a
   * rejected promise can't carry them). Only present on newer binaries — gate
   * on `typeof getLastConnectDiagnostics === 'function'` (an OTA JS update can
   * run against an older binary). See #3480.
   */
  getLastConnectDiagnostics?(): Promise<NativeBleConnectDiagnostics | null>;
  addListener(event: 'scanResult', listener: (payload: NativeBleScanEvent) => void): EventSubscription;
  addListener(event: 'disconnected', listener: (payload: NativeBleDisconnectEvent) => void): EventSubscription;
  addListener(event: 'connected', listener: (payload: NativeBleConnectedEvent) => void): EventSubscription;
};

// requireOptionalNativeModule returns null in Expo Go or any binary without
// the module linked (Android, dev clients built before this module was added).
// Callers should check for null before invoking.
export const boardBleNative = requireOptionalNativeModule<BoardBleNativeModule>('BoardBle');

// --- LiveActivity native module ---

/**
 * Board-connection state from THIS device's point of view, driving the Live
 * Activity lightbulb + Previous/Next visibility:
 * - `connectedByMe`: this device holds the BLE link → bulb lit, controls shown.
 * - `heldByPeer`: someone else drives the board → bulb out, controls hidden,
 *   card shows the climb on the wall.
 * - `disconnected`: nobody is driving → bulb out (tap to reconnect), controls
 *   hidden.
 * Kept in sync with the in-app lightbulb via `deriveBoardConnection`.
 */
export type LiveActivityBoardConnection = 'connectedByMe' | 'heldByPeer' | 'disconnected';

/** The climber's saved board look (requestedBoardRenderMode). */
export type LiveActivityBoardRenderMode = 'classic' | 'aura';

export type LiveActivityStartSessionOptions = {
  sessionId: string;
  serverUrl: string;
  boardName: string;
  layoutId: number;
  sizeId: number;
  setIds: string;
  authToken?: string;
  wsUrl?: string;
  graphqlUrl?: string;
  supportsMirroring?: boolean;
  widgetNavigationAllowed: boolean;
  isPartySession: boolean;
  /** Board-connection state from this device's POV (see the type doc). */
  boardConnection: LiveActivityBoardConnection;
  /** Display name of the peer holding the board (heldByPeer only). */
  holderDisplayName?: string | null;
  /**
   * Bundled board-background webp file paths for the active board, resolved on
   * the JS side (expo-asset) and staged into the App Group so the iOS
   * ThumbnailFetcher can composite them behind the server's holds-only overlay —
   * keeping board art off the network. Ordered base layers (drawn first). iOS
   * only; the Android foreground service ignores it.
   */
  boardBackgroundPaths?: string[];
  /**
   * The climber's saved board look, sent to the server thumbnail render and
   * baked into the thumbnail cache filename. iOS only — Android renders the
   * notification thumbnail on-device in the climber's look already. Absent on
   * an older native build's Record → ignored; absent from an older JS bundle →
   * Swift resolves aura, the app and server default.
   */
  renderMode?: LiveActivityBoardRenderMode;
  /**
   * Localized strings for the Android foreground-service notification. Ignored
   * on iOS (ActivityKit builds its UI in Swift). Supplied so the ongoing
   * notification + its Previous/Next actions respect the app locale instead of
   * hardcoding English in Kotlin.
   */
  androidNotification?: {
    channelName: string;
    channelDescription: string;
    contentTitleFallback: string;
    previousLabel: string;
    nextLabel: string;
    mirrorLabel?: string;
    unmirrorLabel?: string;
    /** Lightbulb action label while this device drives the wall (connectedByMe). */
    relightLabel: string;
    /** Lightbulb action label while a peer holds it / nobody is driving. */
    reconnectLabel: string;
    /**
     * That lightbulb's label while a connect is running (`boardConnecting`).
     * An older binary ignores it.
     */
    connectingLabel?: string;
    /** "{{name}} is on the wall" template; Kotlin substitutes holderDisplayName. */
    onWallTemplate: string;
    /**
     * The header's line while driving the wall (2.7), "Driving the wall". For
     * Put on board's timed drive the system draws the countdown beside it; an
     * open-ended drive has no clock. An older binary ignores it.
     */
    lightDrivingLabel?: string;
    /**
     * The lit bulb's label while this phone drives: a tap stops driving
     * (`boardControl` `stopDriving`). Without it (an older bundle) the lit bulb
     * keeps re-lighting. An older binary ignores it.
     */
    stopDrivingLabel?: string;
  };
};

export type LiveActivityQueueItem = {
  uuid: string;
  climbUuid: string;
  climbName: string;
  difficulty: string;
  angle: number;
  frames: string;
  setterUsername: string;
  mirrored: boolean;
};

export type LiveActivityUpdateOptions = {
  sessionId?: string;
  queueSequence?: number;
  queueItemUuid?: string;
  mirrored?: boolean;
  climbName: string;
  climbDifficulty: string;
  angle: number;
  currentIndex: number;
  totalClimbs: number;
  hasNext: boolean;
  hasPrevious: boolean;
  climbUuid: string;
  queue: LiveActivityQueueItem[];
  supportsMirroring?: boolean;
  widgetNavigationAllowed: boolean;
  isPartySession: boolean;
  /** Board-connection state from this device's POV (see the type doc). */
  boardConnection: LiveActivityBoardConnection;
  /** Display name of the peer holding the board (heldByPeer only). */
  holderDisplayName?: string | null;
  /**
   * Android-only: on-device climb render for the notification thumbnail, so it
   * never hits the network (the app's "no-network board art" rule). `file://`
   * holds-only PNG from the BoardRenderer native module, layered over the bundled
   * board background image paths. The foreground service composites them; iOS
   * ignores these (ActivityKit fetches its own thumbnail).
   */
  androidThumbnailOverlayPath?: string | null;
  androidThumbnailBackgroundPaths?: string[];
  /**
   * Android-only: the lock screen card's bokeh and grade as JSON (#7327). Absent
   * means the classic card, so an older bundle and the kill switch both get it.
   */
  androidBokehJson?: string;
  /**
   * Android-only: no board is remembered for the current config, so the
   * notification's outline bulb opens the app instead of starting a background
   * reconnect, which could only end in a board list nobody can see (#7087).
   */
  bulbOpensApp?: boolean;
  /**
   * Android-only: a connect is running, so the outline bulb reads
   * `connectingLabel` and a repeat tap visibly isn't lost (#7087).
   */
  boardConnecting?: boolean;
  /**
   * The climber's saved board look — refreshed on every update so a settings
   * change reaches a running activity (startSession is not re-called for it).
   * iOS only; see LiveActivityStartSessionOptions.renderMode.
   */
  renderMode?: LiveActivityBoardRenderMode;
};

export type LiveActivityClimbUpdateOptions = Omit<LiveActivityUpdateOptions, 'queue'>;

/**
 * What the rest timer is doing, as the Lock Screen / Dynamic Island / Android
 * notification draws it (#6513). JS owns the state machine and reduces it to
 * one of these; the native side only decides whether a `running` rest has
 * passed its deadline, and rolls a fixed-window cadence on to its current
 * window.
 *
 * `queueEnded` is a LIVE clock, exactly like the in-app pill: it carries the
 * same timing fields as the `running` (or, with no rest length, `countUp`)
 * snapshot it replaces and keeps counting, past zero too, but is drawn muted
 * (never the over red) under a "Queue's empty" caption. Only `paused` and
 * `waiting` are static.
 */
export type LiveActivityRestTimerStatus = 'running' | 'paused' | 'waiting' | 'queueEnded' | 'countUp';

export type LiveActivityRestTimerOptions = {
  sessionId: string;
  status: LiveActivityRestTimerStatus;
  /** Epoch ms the current countdown / count-up started from (cycle anchor; beat start for onTheMinute). null while paused or waiting. */
  startMs: number | null;
  /** Epoch ms the current rest or beat ends. null for countUp, a queueEnded with no rest length, paused and waiting. */
  deadlineMs: number | null;
  /** onTheMinute beat length in seconds; the widget rolls to the next beat at render. null for afterTick. */
  periodSeconds: number | null;
  /** The rest-length setting in seconds; null when the length is Off (count-up). */
  targetSeconds: number | null;
  /** Frozen display value for paused / waiting: seconds remaining (+) or over (−). null otherwise (queueEnded is live). */
  frozenSignedSeconds: number | null;
  /** Android only: localized one-line caption for the current status (Rest, Paused, Log a climb to start, Queue's empty, Since your last climb, Every 1:00). For a running after-tick rest it is the before-the-deadline caption. iOS ignores it. */
  androidCaption?: string | null;
  /** Android only: the caption once a running after-tick rest passes its deadline ("Over your rest"). The service swaps to it on its own deadline re-post, while JS is suspended. iOS ignores it. */
  androidOverCaption?: string | null;
};

/**
 * What the wall does with this phone's next pick (2.7), as the Lock Screen,
 * the Dynamic Island and the Android notification draw it: `off` (previews),
 * `window` (Put on board's timed drive, Stop driving after, until `endsAtMs`)
 * or `driving` (an open-ended drive, until the climber stops). Both drives
 * read "Driving the wall"; only the timed one has a clock.
 */
export type LiveActivityLightingMode = 'off' | 'window' | 'driving';

/** Which Stop driving after choice started the timed drive: the general one or the MoonBoard one. */
export type LiveActivityLightingFamily = 'general' | 'moonboard';

/** JS's drive, sent through `updateLightingWindow`. */
export type LiveActivityLightingWindowOptions = {
  sessionId: string;
  mode: LiveActivityLightingMode;
  /** Epoch ms the timed drive ends. null outside one. */
  endsAtMs: number | null;
  /** The timed drive's length: the iOS ring drains from it, and an iOS lock-screen press renews the drive by it. null outside one. */
  windowSeconds: number | null;
  family: LiveActivityLightingFamily | null;
};

/**
 * The stored drive as `getLightingWindow` reads it back. `source` says who
 * wrote it: `app` (JS) or, on iOS only, `lockScreen` (a Lock Screen or Dynamic
 * Island Next or Previous that lit the wall, written natively while JS may
 * have been suspended). Optional fields are absent rather than null.
 */
export type LiveActivityLightingWindowSnapshot = {
  sessionId: string;
  mode: LiveActivityLightingMode;
  endsAtMs?: number | null;
  windowSeconds?: number | null;
  family?: LiveActivityLightingFamily | null;
  source: 'app' | 'lockScreen';
  updatedAtMs: number;
};

/**
 * Settings › Board's Stop driving after choices, mirrored for the iOS Lock
 * Screen and Dynamic Island Next / Previous, which start or renew a drive
 * natively the way `resolveKeepLightingPlan` (src/lib/keep-lighting.ts) would.
 * Right away (`off`) starts none: the press lights its one climb. iOS only.
 */
export type LiveActivityKeepLightingConfig = {
  /** The general `KeepLightingChoice` ('off' | '30' | '45' | '60' | '120' | '300' | 'until_stopped'). */
  keepLighting: string;
  /**
   * The retired MoonBoard `KeepLightingChoice`. A MoonBoard takes the general
   * choice, so JS sends `keepLighting` here too. Only a binary from before the
   * lock-screen press stamp reads it; a later one drops it.
   */
  moonboardKeepLighting: string;
  /** "In a session too". */
  drivesInSession: boolean;
  /** A crew is in the session (the roster's crew). */
  inCrew: boolean;
  /**
   * The session's board is a MoonBoard, for an older binary's MoonBoard rule.
   * JS sends false on every board, so a press follows the general rule. A
   * later binary drops it and treats `true` from an older bundle the same way.
   */
  moonboard: boolean;
  /** False where a press would not start a drive in the app either. */
  enabled: boolean;
  /**
   * This JS adopts a lock-screen stop, so the bulb may offer Stop driving
   * while a drive is on the card. An older binary ignores it.
   */
  lockScreenStop?: boolean;
};

/**
 * The last iOS Lock Screen or Dynamic Island Next / Previous, as
 * `getLockScreenPress` reads it. The intent stamps it in flight before its
 * server request and board write, and settles it just before the Darwin post
 * that becomes `queueNavigate`. A press the party server turns down settles
 * too, with no `queueNavigate` after: its stamp may cover an earlier press
 * still writing the board. Epoch ms.
 */
export type LiveActivityLockScreenPress = {
  pressId: string;
  /** An unsettled press stops counting as in flight here: iOS ended the intent first. */
  expiresAtMs: number;
  /** When the press settled; absent while it is in flight. */
  settledAtMs?: number | null;
};

export type WidgetMirrorEvent = {
  sessionId: string;
  queueItemUuid: string;
  mirrored: boolean;
} & (
  | { kind: 'request' }
  | { kind: 'confirmed'; sequence: number; stateHash: string; stateHashOrdered?: string | null }
);

export type WidgetQueueNavigateEvent = {
  action: 'next' | 'previous';
  currentIndex: number;
  correlationId: string;
};

export type LiveActivityIntentDiagnosticKind =
  | 'mirrorClimb'
  | 'nextClimb'
  | 'previousClimb'
  | 'takeControl'
  | 'reconnectBoard'
  | 'stopDriving';

export type LiveActivityIntentDiagnosticStage =
  | 'entered'
  | 'networkStarted'
  | 'networkFinishedSuccess'
  | 'networkFinishedRetryable'
  | 'networkFinishedTerminal'
  | 'activityKitUpdated'
  | 'bleStarted'
  | 'bleFinishedSuccess'
  | 'bleFinishedFailure'
  | 'darwinPosted'
  | 'completed';

export type LiveActivityIntentCompletionClass =
  | 'success'
  | 'sharedDefaultsUnavailable'
  | 'navigationOutOfBounds'
  | 'serverRejected'
  | 'retryableNetworkFailure'
  | 'localNavigationEnabled'
  | 'alreadyAllowed'
  | 'bleFailure'
  | 'mirrorNotCommitted'
  | 'nothingDriving';

export type InterruptedLiveActivityIntentDiagnostic = {
  schemaVersion: 1;
  runId: string;
  processId: string;
  intentKind: LiveActivityIntentDiagnosticKind;
  appVersion: string;
  buildNumber: string;
  startedAtMs: number;
  updatedAtMs: number;
  lastStage: Exclude<LiveActivityIntentDiagnosticStage, 'completed'>;
  reactRootMounted: boolean;
};

/**
 * Android-only: a tap on the foreground-service notification's lightbulb.
 * - `reconnect`: bulb was out (heldByPeer / disconnected) → reconnect to the
 *   last board, taking it back from a peer (Aurora is last-connection-wins).
 * - `reassert`: bulb was lit (connectedByMe) → re-push the current climb to the
 *   wall.
 * - `stopDriving`: bulb was lit and this phone was driving when the
 *   notification was drawn → stop driving (only sent when JS supplied
 *   `stopDrivingLabel`).
 * iOS drives the equivalent through App Intents, not this event.
 */
export type BoardControlEvent = {
  action: 'reconnect' | 'reassert' | 'stopDriving';
  correlationId: string;
};

type LiveActivityNativeModule = {
  supportsMirrorControl?: boolean;
  getPendingMirror?(): Promise<WidgetMirrorEvent | null>;
  acknowledgeMirror?(sessionId: string, sequence: number): Promise<void>;
  acknowledgeMirrorRequest?(sessionId: string): Promise<void>;
  isAvailable(): Promise<{ available: boolean }>;
  startSession(options: LiveActivityStartSessionOptions): Promise<void>;
  endSession(): Promise<void>;
  updateActivity(options: LiveActivityUpdateOptions): Promise<void>;
  updateActivityClimb(options: LiveActivityClimbUpdateOptions): Promise<void>;
  /** Optional for OTA compatibility with binaries predating #4077. */
  markIntentReactRootMounted?(): Promise<void>;
  /** Optional for OTA compatibility with binaries predating #4077. */
  consumeInterruptedIntentRuns?(): Promise<InterruptedLiveActivityIntentDiagnostic[]>;
  /** True on binaries that draw the rest timer (#6513). */
  supportsRestTimer?: boolean;
  /** Optional for OTA compatibility with binaries predating #6513; `null` clears it. */
  updateRestTimer?(options: LiveActivityRestTimerOptions | null): Promise<void>;
  /** True on binaries that draw driving the wall (2.7). */
  supportsLightingWindow?: boolean;
  /** Optional for OTA compatibility with binaries predating 2.7; `null` clears it. */
  updateLightingWindow?(options: LiveActivityLightingWindowOptions | null): Promise<void>;
  /** Optional for OTA compatibility with binaries predating 2.7; `null` clears it. */
  updateKeepLightingConfig?(config: LiveActivityKeepLightingConfig | null): Promise<void>;
  /** Synchronous. Optional for OTA compatibility with binaries predating 2.7. */
  getLightingWindow?(): LiveActivityLightingWindowSnapshot | null;
  /** Synchronous. Optional: binaries before the press stamp have none. */
  getLockScreenPress?(): LiveActivityLockScreenPress | null;
  /**
   * True on binaries whose Lock Screen bulb can stop a drive
   * (`StopDrivingIntent`), which then emit `lockScreenDriveStop`.
   */
  supportsLockScreenDriveStop?: boolean;
  addListener(event: 'queueMirror', listener: (payload: WidgetMirrorEvent) => void): EventSubscription;
  addListener(event: 'queueNavigate', listener: (payload: WidgetQueueNavigateEvent) => void): EventSubscription;
  /** A Lock Screen stop was stored: adopt it from `getLightingWindow`. Carries nothing. */
  addListener(event: 'lockScreenDriveStop', listener: () => void): EventSubscription;
};

export const liveActivityNative = requireOptionalNativeModule<LiveActivityNativeModule>('LiveActivity');

// --- SessionPresence native module (Android) ---

// The Android counterpart to the iOS LiveActivity module: a foreground service +
// ongoing custom notification that keeps the BLE connection alive in the
// background and surfaces Previous/Next session controls. It deliberately
// mirrors the LiveActivity method names + the queueNavigate event shape so the
// JS seam (live-activity-plugin) can drive either platform through one selector.
// requireOptionalNativeModule returns null on iOS (where 'LiveActivity'/'BoardBle'
// are the live modules) and in Expo Go / pre-module builds.
type SessionPresenceNativeModule = {
  supportsMirrorControl?: boolean;
  isAvailable(): Promise<{ available: boolean }>;
  startSession(options: LiveActivityStartSessionOptions): Promise<void>;
  endSession(): Promise<void>;
  updateActivity(options: LiveActivityUpdateOptions): Promise<void>;
  updateActivityClimb(options: LiveActivityClimbUpdateOptions): Promise<void>;
  /** True on binaries whose notification shows the rest timer (#6513). */
  supportsRestTimer?: boolean;
  /** Optional for OTA compatibility with binaries predating #6513; `null` clears it. */
  updateRestTimer?(options: LiveActivityRestTimerOptions | null): Promise<void>;
  /** True on binaries that draw driving the wall (2.7). */
  supportsLightingWindow?: boolean;
  /**
   * Optional for OTA compatibility with binaries predating 2.7; `null` clears
   * it. JS is the only writer here: a notification Previous / Next writes no
   * drive natively, so there are no settings to mirror either.
   */
  updateLightingWindow?(options: LiveActivityLightingWindowOptions | null): Promise<void>;
  /** Synchronous. Optional for OTA compatibility with binaries predating 2.7. */
  getLightingWindow?(): LiveActivityLightingWindowSnapshot | null;
  /**
   * Resolves after `ms` on a native clock that keeps running while the activity
   * is paused, when Android stops firing JS timers (#7038). Optional for OTA
   * compatibility with binaries that predate it; callers fall back to setTimeout.
   */
  delay?(ms: number): Promise<void>;
  /** True on binaries that report a card they could not post as drawn. */
  supportsNotificationPostFailed?: boolean;
  addListener(event: 'queueMirror', listener: (payload: WidgetMirrorEvent) => void): EventSubscription;
  addListener(event: 'queueNavigate', listener: (payload: WidgetQueueNavigateEvent) => void): EventSubscription;
  // Android-only: lightbulb taps on the ongoing notification (reconnect/reassert).
  addListener(event: 'boardControl', listener: (payload: BoardControlEvent) => void): EventSubscription;
  addListener(
    event: 'notificationPostFailed',
    listener: (payload: NotificationPostFailedEvent) => void,
  ): EventSubscription;
};

/** Fixed stage names and an exception class only: never a message or payload value. */
export type NotificationPostFailedEvent = {
  stage: string;
  errorName?: string | null;
};

export const sessionPresenceNative = requireOptionalNativeModule<SessionPresenceNativeModule>('SessionPresence');
