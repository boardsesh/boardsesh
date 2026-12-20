/**
 * Classifies a thrown BLE error into an actionable category so the connect
 * flow can show the user a message that explains what went wrong (instead of
 * failing silently). Pure TS — no React, no DOM — so it's unit-testable and
 * usable from any adapter path (web / Capacitor / native iOS).
 *
 * The consumer maps the category to user-facing copy with a literal-key switch
 * (the i18n linter forbids `t(variable)`). `'user_cancelled'` shows nothing:
 * dismissing the device picker isn't a failure, so we stay silent.
 */
export type BleFailureCategory =
  | 'unavailable' // Bluetooth off / unsupported / unauthorized
  | 'permission_denied' // browser or policy blocked Bluetooth access
  | 'user_cancelled' // user dismissed the picker — no message
  | 'board_not_found' // scan found nothing / target serial never appeared
  | 'connect_failed' // GATT connect failed or timed out
  | 'service_missing' // connected but UART service/characteristic absent
  | 'unknown';

/**
 * Reason a *send* to the board failed, tracked on `Climb Sent to Board Failure`.
 * The classifier below covers the thrown-during-write cases; callers also set
 * the explicit, pre-write reasons (`incompatible_climb`, `power_budget_dark`,
 * `missing_led_placements`, `missing_mirror_data`) directly at their return-false
 * sites. Kept as one union
 * so web and mobile emit byte-identical strings and the reliability metric is
 * comparable across platforms.
 */
export type BleSendFailureReason =
  | 'disconnected' // write threw on a dead GATT link (board dropped / stolen)
  | 'incompatible_climb' // every placement skipped — climb is for another board
  | 'power_budget_dark' // v2 power ladder zeroed every colour channel: the packet would dark the wall (#4634)
  | 'missing_led_placements' // LED placement map empty for this board config
  | 'missing_mirror_data' // mirroring requested but holdsData absent (pre-write)
  | 'missing_mirror_mapping' // a hold had no mirrored id while building the mirror
  | 'write_timeout' // native write-resume timeout; the native layer is auto-recovering it (#3181)
  | 'write_recovery_failed' // a write_timeout the native reconnect recovery could not fix — gave up (#3181)
  | 'write_failed' // any other thrown write failure on a live link
  | 'unknown' // defensive fallback: a `false` send left no reason set (unreachable in practice)
  | `dom_${string}`; // a DOMException name we don't otherwise classify

function errorName(error: unknown): string | undefined {
  // Guard DOMException for non-DOM environments (native iOS adapter does the
  // same) — `instanceof DOMException` would throw a ReferenceError otherwise.
  if (typeof DOMException !== 'undefined' && error instanceof DOMException) {
    return error.name;
  }
  if (error instanceof Error) {
    return error.name;
  }
  return undefined;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

// The only wording we accept as "the climber dismissed the picker". Deliberately
// narrow: a bare `cancel` would also match genuine technical failures such as
// CoreBluetooth's "operation cancelled" and ble-plx's "Connection cancelled by
// peer", which would then show the climber nothing at all.
//
// One constant on purpose. Both classifyBleFailure and
// isRetryableAndroidConnectError need the same answer, and broadening it in only
// one of them would let a cancelled connect burn the 500ms backoff plus a doomed
// second connect (or, the other way round, silently swallow a real failure).
// No `g` flag, so `.test` carries no lastIndex state and this instance is safe
// to share across call sites.
const USER_CANCEL_MESSAGE_PATTERN = /user cancell?ed|Device selection cancelled/i;

// The numeric codes `react-native-ble-plx` puts on a thrown `BleError`.
// Read structurally (this package is platform-agnostic pure TS and must not depend
// on react-native-ble-plx) after gating on the error name below.
type BlePlxErrorShape = {
  errorCode?: unknown;
  androidErrorCode?: unknown;
  iosErrorCode?: unknown;
  attErrorCode?: unknown;
};

// ble-plx's `BleError extends Error` sets `name = 'BleError'` — the reliable
// discriminator. Gating on it stops a foreign numeric `errorCode` (e.g. an iOS
// CBError surfaced by the native adapter) from being read against the ble-plx enum.
const BLE_PLX_ERROR_NAME = 'BleError';

function isBlePlxError(error: unknown): error is BlePlxErrorShape {
  return errorName(error) === BLE_PLX_ERROR_NAME;
}

// Only these ble-plx connect errors can represent Android's transient GATT
// handshake failure. Keep this narrower than BLE_PLX_CODE_TO_CATEGORY below:
// timeout, MTU, discovery and lookup errors are terminal and must not replay the
// selected-device connect.
// 200 (DeviceConnectionFailed) is ble-plx's named connect-failure code, but the
// installed 3.5.1 Android sources never construct it, which matches the zero
// events we saw for it. It stays in the set so a ble-plx upgrade that starts
// emitting it keeps the same retry, still bounded by the GATT status check below.
const RETRYABLE_ANDROID_CONNECT_ERROR_CODES = new Set([200, 201, 205]);
const RETRYABLE_ANDROID_GATT_STATUSES = new Set([133, 147]);

/**
 * True only for the small set of Android GATT connect failures which are known
 * to recover after closing the stale GATT handle and trying the same peripheral
 * once more. This is structural so the shared package stays pure TypeScript.
 *
 * The outer ble-plx code establishes that the failure came from the connection
 * step. When Android also supplied its lower-level GATT status, that status is
 * authoritative: only 133 (generic GATT error) and 147 may retry. A missing
 * Android status is allowed because some devices/OS versions omit it entirely.
 */
export function isRetryableAndroidConnectError(error: unknown): boolean {
  if (!isBlePlxError(error) || typeof error.errorCode !== 'number') {
    return false;
  }
  if (!RETRYABLE_ANDROID_CONNECT_ERROR_CODES.has(error.errorCode)) {
    return false;
  }
  // A chooser dismissal is never a failed GATT handshake, so it must never
  // replay the connect. Same pattern classifyBleFailure uses, by construction.
  if (USER_CANCEL_MESSAGE_PATTERN.test(errorMessage(error))) {
    return false;
  }
  // ble-plx always carries both platform fields and uses null for the inactive
  // platform. Reject a populated iOS field so this Android-only predicate stays
  // safe even when called independently of the platform-gated adapter factory.
  if (error.iosErrorCode !== undefined && error.iosErrorCode !== null) {
    return false;
  }
  // On Android, ble-plx represents an omitted native GATT status as null. Keep
  // accepting an actually-absent property too for structurally equivalent test
  // doubles and older library shapes.
  if (error.androidErrorCode === undefined || error.androidErrorCode === null) {
    return true;
  }
  return typeof error.androidErrorCode === 'number' && RETRYABLE_ANDROID_GATT_STATUSES.has(error.androidErrorCode);
}

/**
 * Maps a ble-plx (`react-native-ble-plx`) numeric `BleErrorCode` to a connect
 * failure category. The code is a far more reliable signal than ble-plx's English
 * message, which matches none of the Web-Bluetooth / CoreBluetooth patterns below
 * and so used to fall through to `unknown` — then get re-bucketed as the write-path
 * `disconnected` reason, hiding the real Android connect-failure cause (#3608).
 *
 * SOURCE OF TRUTH: `react-native-ble-plx@3.5.x` `src/BleError.js` `BleErrorCode`.
 * Mirrored as literals because this package can't depend on react-native-ble-plx.
 * Codes we can't confidently attribute to a connect-side category are deliberately
 * omitted so they fall through to the message ladder, preserving existing
 * behaviour: `0` UnknownError, `2` OperationCancelled (can be our own connect-
 * timeout `cancelDeviceConnection`, not a user cancel), and the write / read /
 * descriptor / scan-start codes (not connect-side).
 */
const BLE_PLX_CODE_TO_CATEGORY: Record<number, BleFailureCategory> = {
  // Radio / permission / OS state — the board can't be reached at all.
  100: 'unavailable', // BluetoothUnsupported
  101: 'unavailable', // BluetoothUnauthorized
  102: 'unavailable', // BluetoothPoweredOff
  103: 'unavailable', // BluetoothInUnknownState
  104: 'unavailable', // BluetoothResetting
  105: 'unavailable', // BluetoothStateChangeFailed
  601: 'unavailable', // LocationServicesDisabled (Android scan needs location on)
  // The target board never showed up during the scan.
  204: 'board_not_found', // DeviceNotFound
  // The GATT link couldn't be established / dropped mid-connect / timed out.
  3: 'connect_failed', // OperationTimedOut
  200: 'connect_failed', // DeviceConnectionFailed
  201: 'connect_failed', // DeviceDisconnected — the dominant Android mis-bucket
  205: 'connect_failed', // DeviceNotConnected
  206: 'connect_failed', // DeviceMTUChangeFailed
  // Connected, but the UART service / write characteristic wasn't discovered.
  300: 'service_missing', // ServicesDiscoveryFailed
  301: 'service_missing', // IncludedServicesDiscoveryFailed
  302: 'service_missing', // ServiceNotFound
  303: 'service_missing', // ServicesNotDiscovered
  400: 'service_missing', // CharacteristicsDiscoveryFailed
  404: 'service_missing', // CharacteristicNotFound
  405: 'service_missing', // CharacteristicsNotDiscovered
};

/**
 * Classify a thrown error from a connect attempt. `pairingStage` is the stage
 * tag the hook tracks; we use `gatt_connect` as a fallback signal for
 * `connect_failed` when the message itself isn't conclusive. Note: the
 * scan-timeout path is tagged `gatt_connect` (the stage is advanced before
 * `requestAndConnect` runs), so classification must lean on the message for
 * `board_not_found` rather than the stage.
 */
export function classifyBleFailure(error: unknown, pairingStage?: string): BleFailureCategory {
  const name = errorName(error);
  const message = errorMessage(error);

  // ble-plx (Android) carries a numeric BleErrorCode that's far more reliable than
  // its English message. Consume it before the message ladder; an unmapped code
  // (incl. UnknownError) falls straight through, so web / native-iOS classification
  // — which has no ble-plx numeric errorCode — is unchanged.
  if (isBlePlxError(error) && typeof error.errorCode === 'number') {
    const codeCategory = BLE_PLX_CODE_TO_CATEGORY[error.errorCode];
    if (codeCategory) {
      return codeCategory;
    }
  }

  // Chromium also uses NotFoundError when the chooser cannot open because
  // Bluetooth is disabled or scan permission was denied (including Brave).
  // Those failures must surface even though no device was selected.
  if (
    name === 'NotAllowedError' ||
    (name === 'SecurityError' && /permissions?[ -]policy|Bluetooth.*(?:blocked|disallowed|denied)/i.test(message)) ||
    /Web Bluetooth API globally disabled|disabled Web Bluetooth|Bluetooth permission has been blocked|denied.*permission.*(?:Bluetooth|scan)/i.test(
      message,
    )
  ) {
    return 'permission_denied';
  }

  // Only explicit chooser cancellation is silent; the exception name alone
  // also covers missing adapters, services and browser restrictions.
  if (
    USER_CANCEL_MESSAGE_PATTERN.test(message) ||
    (name === 'NotFoundError' && /^No device chosen\.?$/i.test(message))
  ) {
    return 'user_cancelled';
  }

  // Connected at the GATT layer but the board didn't expose the UART service or
  // its write characteristic. Checked before board_not_found so a "...not found"
  // UART message isn't swallowed by the board-not-found patterns below. Covers
  // the web adapter's "Failed to get UART characteristic" and the Swift
  // "UART service was not found" / "Write characteristic was not found".
  if (
    /UART (service|characteristic)|write characteristic|characteristic.*not found|service.*not found|No (?:services|characteristics).*found in/i.test(
      message,
    )
  ) {
    return 'service_missing';
  }

  // Scan found nothing / the target board's serial never showed up. Anchored to
  // device/board so a future unrelated "X not found" doesn't land here by accident.
  // "No boards found" is the native scan-timeout message (word order is "boards
  // found", which "board.*not found" wouldn't match).
  if (
    /Target board not found during scan|No boards? found|device.*not found|board.*not found|deviceNotFound/i.test(
      message,
    )
  ) {
    return 'board_not_found';
  }

  // GATT-level connect failure or timeout. The headline path for "the board is
  // there but we couldn't establish the link".
  if (
    /GATT|gatt|timed out|timeout|failed to connect|connection failed/i.test(message) ||
    pairingStage === 'gatt_connect'
  ) {
    return 'connect_failed';
  }

  if (/not available|unavailable|powered ?off|poweredOff|Bluetooth is not supported/i.test(message)) {
    return 'unavailable';
  }

  return 'unknown';
}

/** Raw ble-plx codes, kept separate by native error domain for analytics. */
export type BlePlxErrorCodes = {
  bleErrorCode?: number; // react-native-ble-plx BleErrorCode enum value
  androidErrorCode?: number; // low-level Android GATT status (e.g. 133 / 8 / 19)
  iosErrorCode?: number; // iOS CBError code (present only on the ble-plx iOS path)
  attErrorCode?: number; // ATT operation status; NOT an Android link-disconnect status
};

/**
 * A failed write on a confirmed dead link must retain the disconnect signature
 * used by the send path, without discarding the original native error codes.
 * Keep only numbers: native error messages can contain peripheral identifiers.
 */
export class BleWriteDisconnectedError extends Error {
  readonly bleErrorCodes: Readonly<BlePlxErrorCodes>;

  constructor(writeError: unknown) {
    super('Device disconnected during write');
    this.name = 'BleWriteDisconnectedError';
    this.bleErrorCodes = Object.freeze(blePlxErrorCodes(writeError));
  }
}

/**
 * Pull the raw numeric codes off a thrown ble-plx `BleError` for analytics, so a
 * connect failure's real cause — the `BleErrorCode` and the low-level Android GATT
 * status — is visible in PostHog and the Android connect-failure distribution can
 * be re-measured (#3608). Returns `{}` for any non-ble-plx error (web / native
 * iOS), and omits any platform code that isn't a finite number. A normalized
 * dead-link write retains this numeric snapshot, including the separate ATT
 * domain; it never promotes an ATT status into androidErrorCode. Mirrors the field-reading
 * `RNBleAdapter` already does on its disconnect path (`bleErrorToDisconnectInfo`).
 */
export function blePlxErrorCodes(error: unknown): BlePlxErrorCodes {
  if (error instanceof BleWriteDisconnectedError) {
    return { ...error.bleErrorCodes };
  }
  if (!isBlePlxError(error)) {
    return {};
  }
  const codes: BlePlxErrorCodes = {};
  if (typeof error.errorCode === 'number' && Number.isFinite(error.errorCode)) {
    codes.bleErrorCode = error.errorCode;
  }
  if (typeof error.androidErrorCode === 'number' && Number.isFinite(error.androidErrorCode)) {
    codes.androidErrorCode = error.androidErrorCode;
  }
  if (typeof error.iosErrorCode === 'number' && Number.isFinite(error.iosErrorCode)) {
    codes.iosErrorCode = error.iosErrorCode;
  }
  if (typeof error.attErrorCode === 'number' && Number.isFinite(error.attErrorCode)) {
    codes.attErrorCode = error.attErrorCode;
  }
  return codes;
}

/**
 * True when an error thrown from a *write* (not a connect attempt) means the
 * GATT link is gone — the board dropped, another device grabbed it (these
 * boards are last-connection-wins), or the OS tore the connection down. The
 * write path otherwise swallows failures and leaves `isConnected` stuck true,
 * so the lightbulb keeps showing "connected" on a dead link. Callers use this
 * to mark the connection lost and offer a deliberate reconnect.
 *
 * Deliberately tight to avoid false-positive teardown: `AbortError` (the
 * unmount-mid-write path) and ordinary value/validation failures must NOT
 * count — only transport-level disconnect signatures do.
 */
export function isDisconnectionError(error: unknown): boolean {
  const name = errorName(error);
  // Unmount-mid-write — the AutoSender aborts its in-flight write on unmount.
  // Not a real disconnect; the caller handles it separately.
  if (name === 'AbortError') {
    return false;
  }
  const message = errorMessage(error);
  // Web Bluetooth surfaces a dead GATT link as NetworkError ("GATT Server is
  // disconnected..."). InvalidStateError can mean the same once the GATT handle
  // is torn down, but it also fires for unrelated reasons (closed
  // IDBTransaction, double-read ReadableStream), so require a GATT mention.
  if (name === 'NetworkError') {
    return true;
  }
  if (name === 'InvalidStateError') {
    return /gatt/i.test(message);
  }
  // Capacitor / native iOS adapters throw plain Errors: "Not connected",
  // "Device disconnected during write", and CoreBluetooth/Android plugin
  // rejections that name a disconnected / unreachable peripheral.
  return /GATT (server|operation).*(disconnect|not connected)|not connected|disconnected|peripheral.*(disconnect|unreachable)/i.test(
    message,
  );
}

/**
 * True when a write error is the native iOS BLE manager's write-resume timeout
 * ("BLE write timed out waiting for the board to accept data") — a marginal link
 * that stayed connected but stopped accepting write-without-response data. As of
 * #3181 the native layer auto-recovers this by cycling the connection, so it's a
 * transient, self-healing condition rather than a hard failure: callers report it
 * at `warning` (not `error`) so it doesn't drown real send failures.
 *
 * CONTRACT: matched against `BoardBleError.writeTimedOut.errorDescription` in
 * `packages/mobile/modules/live-activity/ios/BoardBleManager.swift`. The two are
 * coupled only by this substring (the bridge surfaces the native error as its
 * message), so keep the literal "write timed out" on both sides. A *recovery
 * give-up* uses a different message (`writeRecoveryFailed`) that deliberately
 * does NOT match here, so an exhausted stall reports as a real failure.
 */
export function isBleWriteTimeoutError(error: unknown): boolean {
  return /write timed out/i.test(errorMessage(error));
}

/**
 * True when a write error is the native iOS BLE manager's *recovery give-up*
 * (`BoardBleError.writeRecoveryFailed`): a write that stalled, was retried via a
 * reconnect cycle `maxWriteStallRecoveries` times, and still couldn't be
 * delivered (#3181). Distinct from a plain `write_failed` so the recovery give-up
 * rate is directly measurable in PostHog (`write_timeout` = stalls encountered,
 * `write_recovery_failed` = stalls recovery couldn't fix). It is deliberately NOT
 * a disconnection (see [[isDisconnectionError]]) so the JS write-failure path
 * doesn't clear the stored board the lightbulb reconnects to.
 *
 * CONTRACT: matched against `BoardBleError.writeRecoveryFailed.errorDescription`
 * in `packages/mobile/modules/live-activity/ios/BoardBleManager.swift`. If the
 * native message changes without updating this, the give-up degrades gracefully
 * to `write_failed` (the metric blurs; nothing breaks).
 */
export function isBleWriteRecoveryFailedError(error: unknown): boolean {
  return /recovery attempts were exhausted/i.test(errorMessage(error));
}

/**
 * Classify an error thrown from a *send* (BLE write) into a `failureReason` for
 * the `Climb Sent to Board Failure` event. The dominant real cause on these
 * last-connection-wins boards is a mid-session disconnect — surfacing it as
 * `disconnected` (instead of a generic bucket) is what makes the reliability gap
 * visible in analytics. Pure TS so both the web and mobile hooks share one
 * source of truth. DOMException is feature-detected because the native iOS /
 * Android RN adapters run where it may be undefined.
 */
export function classifyBleFailureReason(error: unknown): BleSendFailureReason {
  if (isDisconnectionError(error)) {
    return 'disconnected';
  }
  // The recovery give-up is checked before the plain write-timeout: it is a
  // distinct, terminal outcome (#3181), and its message intentionally does not
  // match the /write timed out/ pattern, but keep the order explicit.
  if (isBleWriteRecoveryFailedError(error)) {
    return 'write_recovery_failed';
  }
  // A write-resume timeout the native layer is auto-recovering (#3181) — its own
  // bucket so recovery rate is visible instead of hiding in `write_failed`.
  if (isBleWriteTimeoutError(error)) {
    return 'write_timeout';
  }
  // `convertToMirroredFramesString` throws this when a hold has no mirrored id.
  if (error instanceof Error && error.message.includes('Mirrored hold ID')) {
    return 'missing_mirror_mapping';
  }
  if (typeof DOMException !== 'undefined' && error instanceof DOMException) {
    return `dom_${error.name || 'exception'}`;
  }
  return 'write_failed';
}
