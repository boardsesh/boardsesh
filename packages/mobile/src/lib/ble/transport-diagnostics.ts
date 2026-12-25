import type { NativeBleDisconnectEvent } from '../../../modules/live-activity/src/index';
import type { BleDisconnectInfo } from './types';
import type { BleFailureCategory } from '@boardsesh/ble-protocol/connection-error';
import type { BleConnectionDiagnostics } from '../sentry';
import type { BleWriteDiagnostics, BluetoothAdapter, IosFirstConnectDiagnostics } from './types';

export function connectionAttributes(diagnostics: BleConnectionDiagnostics | null) {
  return {
    mtu: diagnostics?.negotiatedMtu,
    chunkSize: diagnostics?.chunkSize,
    writeType: diagnostics?.chosenWriteType,
    supportsWriteWithResponse: diagnostics?.supportsWriteWithResponse,
    supportsWriteWithoutResponse: diagnostics?.supportsWriteWithoutResponse,
  };
}

// Exported for testing. Decides how a connect-failure category reaches error
// tracking:
//  - null  → don't report. The user dismissed the device picker
//    ('user_cancelled') — that's the app doing exactly what was asked, not a fault.
//  - 'warning' → environmental, not an app bug: the board is off, out of range,
//    the GATT connect timed out, or the browser blocked access.
//  - 'error' → a genuine fault worth surfacing ('unavailable' / 'service_missing'
//    / 'unknown').
export function bleConnectReportLevel(category: BleFailureCategory): 'warning' | 'error' | null {
  if (category === 'user_cancelled') {
    return null;
  }
  if (category === 'board_not_found' || category === 'connect_failed' || category === 'permission_denied') {
    return 'warning';
  }
  return 'error';
}

// The Android GATT (#4143) and native iOS retries on the connect outcome events, beside
// connectAttempts and retrySucceeded. `retried`: attempt two ran.
// `firstAttemptCode`: the GATT status that set it off (133 or 147), null when
// Android left the status out. Only Android reports firstAttemptCode, and
// only when a retry ran. Web reports neither property.
export function connectRetryProperties(adapter: BluetoothAdapter | null): Partial<IosFirstConnectDiagnostics> & {
  connectAttempts?: number;
  retried?: boolean;
  firstAttemptCode?: number | null;
} {
  const attempts = adapter?.getLastConnectAttemptCount?.();
  if (attempts === undefined) {
    return {};
  }
  return {
    ...adapter?.getIosFirstConnectDiagnostics?.(),
    connectAttempts: attempts,
    retried: attempts === 2,
    firstAttemptCode: adapter?.getLastConnectFirstAttemptCode?.(),
  };
}

// Per-write transport diagnostics → analytics props (#3230). Prefixed `ble` to
// sit beside the connect-time `bleChosenWriteType`/`bleMaxWriteWithoutResponse`
// props. Every field is optional (Android reports only its MTU/chunking story;
// old binaries none), and unreported fields are dropped rather than spread as
// undefined so the event payload carries only real values. Exported for testing.
export function bleWriteDiagnosticsProperties(
  diagnostics: BleWriteDiagnostics | null | undefined,
): Record<string, string | number | boolean> {
  if (!diagnostics) {
    return {};
  }
  const mappedProperties = {
    bleWriteOrigin: diagnostics.origin,
    bleWriteType: diagnostics.finalWriteType ?? diagnostics.writeType,
    bleInitialWriteType: diagnostics.initialWriteType,
    bleFinalWriteType: diagnostics.finalWriteType,
    bleWriteTypeSource: diagnostics.writeTypeSource,
    bleChunkSize: diagnostics.chunkSize,
    bleChunkCount: diagnostics.chunkCount,
    bleMaxWriteWithoutResponse: diagnostics.negotiatedMaxWriteWithoutResponse,
    bleNegotiatedMtu: diagnostics.negotiatedMtu,
    bleParkCount: diagnostics.parkCount,
    blePeripheralIsReadyFired: diagnostics.peripheralIsReadyFired,
    bleLastResumeSource: diagnostics.lastResumeSource,
    bleMaxParkMs: diagnostics.maxParkMs,
    bleTotalParkMs: diagnostics.totalParkMs,
    bleWatchdogTripped: diagnostics.watchdogTripped,
    bleCanSendAtTrip: diagnostics.canSendAtTrip,
    bleWriteDurationMs: diagnostics.durationMs,
    // `satisfies` keeps the literal honest if BleWriteDiagnostics grows an
    // incompatible field; the cast below only asserts what the filter
    // guarantees at runtime — no undefined values survive.
  } satisfies Record<string, string | number | boolean | undefined>;
  return Object.fromEntries(Object.entries(mappedProperties).filter(([, value]) => value !== undefined)) as Record<
    string,
    string | number | boolean
  >;
}

// Normalise the native `disconnected` event into the cross-adapter shape. The
// Swift layer attaches the CoreBluetooth NSError (code/domain/description) for a
// real link drop, or a `context` marker for a drop it caused itself during
// write-stall recovery. Older binaries emit deviceId only, leaving every field
// undefined — read as "platform didn't report a reason".
export function nativeDisconnectInfo(payload: NativeBleDisconnectEvent): BleDisconnectInfo {
  return {
    source: 'native-ios',
    iosErrorCode: payload.errorCode,
    errorDomain: payload.errorDomain,
    description: payload.errorDescription,
    context: payload.context,
  };
}
