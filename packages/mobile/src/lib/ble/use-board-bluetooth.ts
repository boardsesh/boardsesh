import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, Platform } from 'react-native';
import { useTranslation } from 'react-i18next';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import {
  getAuroraBluetoothPacket,
  isKilterBuiltBox,
  parseApiLevel,
  parseSerialNumber,
  type LedColorOverrides,
} from '@boardsesh/ble-protocol/aurora';
import { parseAnyBoardTypeFromDeviceName } from '@boardsesh/ble-protocol';
import { getMoonboardBluetoothPacket } from '@boardsesh/ble-protocol/moonboard';
import {
  getWoodsBluetoothPacket,
  WoodsMultiFrameError,
  type WoodsBoardSize,
  type WoodsPacketResult,
} from '@boardsesh/ble-protocol/woods';
import { getBoardCapabilities, getMoonBoardGeometryByLayoutId, woodsSizeIdToDimension } from '@boardsesh/board-config';
import {
  blePlxErrorCodes,
  classifyBleFailure,
  classifyBleFailureReason,
  isDisconnectionError,
  type BleFailureCategory,
} from '@boardsesh/ble-protocol/connection-error';
import { boardSupportsMirroring } from '@boardsesh/play-view';
import { toFlatFrames } from '@boardsesh/board-constants/hold-states';
import type { AuroraBoardName, BoardName } from '@boardsesh/shared-schema';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { RECORD_BOARD_SERIAL } from '@boardsesh/graphql/operations';
import { getHttpClient } from '../graphql/client';
import { getAuthToken } from '../auth-store';
import {
  createBluetoothAdapter,
  forgetNativeKeptBoard,
  getNativeBleConnectedDevice,
  isNativeIosBleAdapter,
  nativeBleSupportsBoard,
  nativeBleSupportsPreparedConnections,
  subscribeNativeBleConnected,
} from './adapter-factory';
import { requestBleRuntimePermissionStatus, requestOptionalNotificationPermission } from './use-ble-permissions';
import { describeBlePermissionDenial } from './android-location-permission';
import { alertBluetoothPermissionDenied, alertBluetoothUnavailable } from './bluetooth-unavailable-alert';
import { useBrowserBluetoothGuidance } from './use-browser-bluetooth-guidance';
import { manufacturerCompanyId } from './advertisement';
import { classifyBleDisconnect, isAndroidGattFailure } from './disconnect-category';
import type {
  BleAdapterOptions,
  BleDisconnectInfo,
  BleWriteDiagnostics,
  BluetoothAdapter,
  DevicePickerFn,
  DiscoveredDevice,
} from './types';
import type { HoldPlacement } from '../../components/board-renderer/types';
import { capture, track } from '../analytics';
import {
  bleEvidenceProperties,
  createBleEvidenceId,
  nativeControllerEvidence,
  type BleConnectionEvidence,
  type BlePickerEvidenceContext,
} from './controller-evidence';
import type { NativeBleConnectedDevice } from '../../../modules/live-activity/src/index';
import { reportHandledError } from '../error-reporting';
import { beginDiagnosticOperation, diagnosticErrorAttributes, type DiagnosticOperation } from '../mobile-diagnostics';
import { clearBleDiagnosticsTags, setBleDiagnosticsTags } from '../sentry';
import { buildHoldColorOverrideSignature, type HoldColorOverrides } from '../hold-color-overrides';
import {
  clearStoredLastConnectedBoard,
  getStoredLastConnectedBoard,
  setStoredLastConnectedBoard,
  type StoredLastConnectedBoard,
} from './last-connected-board-store';
import {
  findKnownBoardDevice,
  forgetKnownBoardDevice,
  getStoredKnownBoardDevices,
  mergeKnownBoardDevices,
  rememberKnownBoardDevice,
  setStoredKnownBoardDevices,
  type KnownBoardDevices,
} from './known-board-devices-store';
import {
  HANG_UP_REMEMBER_MS,
  isLockScreenTakeBack,
  isRememberedBoardExpired,
  soonestForgetAfter,
} from './remembered-board-expiry';
import { subscribeRememberedBoardsSignOut } from './remembered-boards-sign-out';
import { forgetRecognizedBoardDevice, rememberRecognizedBoardDevice } from './recognized-board-devices-store';
import type { BleWriteActivityStore } from './write-activity-store';
import { getBleEncodingSignature } from './encoding-signature';
import type { PickerBoardTarget } from './picker-device-target';
import { boardUuidOrNull } from '../boards/board-identity';

// Exported for testing. Decides how a connect-failure category reaches error
// tracking:
//  - null  → don't report. The user dismissed the device picker
//    ('user_cancelled') — that's the app doing exactly what was asked, not a fault.
//  - 'warning' → environmental, not an app bug: the board is off, out of range,
//    the GATT connect timed out, or the browser blocked access.
//  - 'error' → a genuine fault worth surfacing ('unavailable' / 'service_missing'
//    / 'unknown').
export function bleConnectReportLevel(category: BleFailureCategory): 'warning' | 'error' | null {
  if (category === 'user_cancelled') return null;
  if (category === 'board_not_found' || category === 'connect_failed' || category === 'permission_denied')
    return 'warning';
  return 'error';
}

// The Android GATT retry (#4143) on the connect outcome events, beside
// connectAttempts and retrySucceeded. `retried`: attempt two ran.
// `firstAttemptCode`: the GATT status that set it off (133 or 147), null when
// Android left the status out. Both keys are dropped where the adapter doesn't
// retry (native iOS, web), and firstAttemptCode also when no retry ran.
function connectRetryProperties(adapter: BluetoothAdapter | null): {
  retried?: boolean;
  firstAttemptCode?: number | null;
} {
  const attempts = adapter?.getLastConnectAttemptCount?.();
  if (attempts === undefined) return {};
  return {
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
  if (!diagnostics) return {};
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

// Exported for testing — isolates the .packet extraction so regressions are caught.
//
// Empty frames deliberately send MoonBoard's clear-all `l##` frame (the builder
// marks that result `isClear`) — web parity (use-board-bluetooth.ts).
//
// Returns:
//  - false when a non-clear send encodes zero holds — every placement skipped,
//    or a degenerate frames string that parses to no placements. The builder
//    still emits `l##` for those, so writing it would silently dark the board
//    while the caller reported success; the caller surfaces the
//    incompatible-climb error instead.
//  - true after a successful write.
export async function dispatchMoonboardPacket(
  frames: string,
  write: BluetoothAdapter['write'],
  signal?: AbortSignal,
  numRows?: number,
  lightAdjacentHolds?: boolean,
): Promise<boolean> {
  const { packet, skippedRoleCount, skippedPositionCount, totalPlacements, isClear } = getMoonboardBluetoothPacket(
    frames,
    numRows,
    { lightAdjacentHolds },
  );
  const encodedCount = totalPlacements - skippedRoleCount - skippedPositionCount;
  if (!isClear && encodedCount === 0) {
    return false;
  }
  await write(packet, signal);
  return true;
}

/**
 * Outcome of a Woods send. The hook maps each case onto the user-facing
 * behaviour (alert, analytics, error report) — everything here is encode + write.
 */
export type WoodsDispatchResult =
  /** `sizeId` maps to no Woods LED table, so nothing could be encoded. */
  | { kind: 'unknown_size' }
  /**
   * A climb send whose every placement was skipped. Woods encodes "clear" as an
   * empty hold list, so writing that packet would silently dark the wall while
   * the caller reported success — refuse it the way the MoonBoard branch does.
   */
  | { kind: 'incompatible' }
  /**
   * Written. `cleared` marks the deliberate clear (empty frames, the bare `,!`);
   * the counts are the encoder's own, and a non-zero skip means the climb's
   * frames disagree with the board's LED table — the wall still lights what it
   * can, so that is a report, not a failure.
   */
  | {
      kind: 'sent' | 'cleared';
      size: WoodsBoardSize;
      skippedRoleCount: number;
      skippedPositionCount: number;
      totalPlacements: number;
    };

/**
 * Encode a Woods climb and write it, mirroring `dispatchMoonboardPacket`: the
 * packet building and the board-darking guard live here, the reporting stays with
 * the caller (which owns `t`, `track` and the board analytics properties).
 */
export async function dispatchWoodsPacket(
  frames: string,
  sizeId: number,
  write: BluetoothAdapter['write'],
  signal?: AbortSignal,
): Promise<WoodsDispatchResult> {
  const size = woodsSizeIdToDimension(sizeId);
  if (!size) return { kind: 'unknown_size' };

  // Woods encodes "clear" as an empty hold list (a bare `,!`), so empty frames
  // flow through the same path. Reject only the encoder's explicit multi-frame
  // incompatibility here; unrelated encoder failures must still surface.
  let woodsPacketResult: WoodsPacketResult;
  try {
    woodsPacketResult = getWoodsBluetoothPacket(frames, size);
  } catch (error) {
    if (error instanceof WoodsMultiFrameError) return { kind: 'incompatible' };
    throw error;
  }
  const { packet, skippedRoleCount, skippedPositionCount, totalPlacements } = woodsPacketResult;
  const skipped = skippedRoleCount + skippedPositionCount;
  if (frames !== '' && totalPlacements > 0 && skipped === totalPlacements) {
    return { kind: 'incompatible' };
  }

  await write(packet, signal);
  return {
    kind: frames === '' ? 'cleared' : 'sent',
    size,
    skippedRoleCount,
    skippedPositionCount,
    totalPlacements,
  };
}

// Whether the app is on screen right now. Native re-lights the wall on every
// configureBoard so a colour change lands immediately, but a background BLE wake
// also boots React Native — and the adopt path below pushes a config as soon as
// it adopts. Passing the real foreground state lets native keep the wall dark
// when nobody asked for the connection (#4499).
//
// `inactive` counts as on screen: iOS reports it while a call banner or the app
// switcher is overlaid, and the user is still looking at us. Only `background`
// is the wake-with-nobody-there case — a CoreBluetooth background launch reports
// `background`, never `inactive` — so widening here can't reopen the bug, and it
// stops a colour change landing during a call overlay from being dropped.
function isAppActive(): boolean {
  return AppState.currentState === 'active' || AppState.currentState === 'inactive';
}

// MoonBoard grid rows for the native configureBoard payload, so native
// re-encodes (widget intents, reconnect re-light) use the same serpentine grid
// as the JS send path — Mini strips are 12 rows, standard 18 (#3392). Undefined
// for Aurora boards, whose encoder has no grid maths.
export function moonboardNumRowsForNative(boardName: string | undefined, layoutId: number): number | undefined {
  return boardName === 'moonboard' ? getMoonBoardGeometryByLayoutId(layoutId).numRows : undefined;
}

// How many consecutive MoonBoard write failures (with no successful write in
// between) must occur before we conclude the link is dead and drop it. A
// MoonBoard's dead-link write surfaces as a generic `write_failed` — the same
// bucket a one-off transient hiccup lands in — and force-dropping a still-live
// link is costly on these boards: some controllers need a physical power cycle
// before they'll accept a new connection, so a wrong teardown can leave the user
// unable to reconnect at all. A genuine supervision-timeout drop fails every
// subsequent send, so a small streak separates it from a transient glitch (whose
// next send succeeds and resets the count) without dropping a live board.
export const MOONBOARD_WRITE_FAILURE_DROP_THRESHOLD = 2;

export type PickerState = {
  // New per picker session. Hosts key the sheet on it so a new connect never
  // reuses the previous session's sheet instance.
  sessionId: number;
  // A first connect to a known board shows only devices resolving to that
  // physical board. Keep this snapshot and the escape on the session so moving
  // between root and route sheet hosts cannot reset the climber's choice.
  targetBoard?: PickerBoardTarget;
  showAllBoards: boolean;
  // Kept EMPTY while `searching`: boards only reach the sheet (and the serial
  // lookup behind it) once the list is on screen (#5658).
  devices: DiscoveredDevice[];
  /** Read at the existing summary flush, scoped to this picker and adapter. */
  getEvidenceContext?: () => BlePickerEvidenceContext;
  isScanning: boolean;
  handleSelect: (deviceId: string) => void;
  handleCancel: () => void;
  // `searching`: a connect to the saved board, still auto-selecting it; the sheet
  // shows a spinner and "Search for any board". `list`: the normal board list.
  mode: 'searching' | 'list';
  // Whether the sheet should be on screen. False for a connect started with the
  // app in the background (the Android notification bulb), and after another
  // sheet displaced a `searching` picker. Both come back when the list starts.
  presented: boolean;
  // A board was selected or the connect ended: the sheet dismisses itself, and
  // only once that dismissal has settled does the host call `handleClosed`.
  closing: boolean;
  // Stops a saved-device search and/or reveals devices outside targetBoard.
  handleSearchAnyBoard?: () => void;
  // Another root sheet displaced this one (sheet coordinator). A `searching`
  // picker hides and keeps scanning; a `list` picker cancels, as it always did.
  handleDisplaced: () => void;
  // The closing sheet's dismissal settled: drop the picker state.
  handleClosed: () => void;
};

type EvidenceDevicePickerFn = (
  subscribe: Parameters<DevicePickerFn>[0],
  targetSearch?: Parameters<DevicePickerFn>[1],
  getControllerEvidence?: () => BleConnectionEvidence | undefined,
) => Promise<string>;

// Identity of a board pairing: the silent-reconnect and adoption guards only
// trust a remembered/native connection while the active board still matches.
// Deliberately excludes set_ids — see the reconnectSerialForCurrentBoard note.
//
// The board uuid IS included, for a different reason than sets. Sets are about
// which encoding the wall needs; the uuid is about WHICH BOX. A gym can run two
// identically-configured walls, and without the uuid a serial remembered against
// one of them is silently offered as the reconnect target for the other — the
// lightbulb lights the wall the climber just walked away from. A missing uuid
// contributes an empty segment, which is stable and matches the old key shape.
//
// Records persisted under the old key simply stop matching after an upgrade and
// fall back to the device picker, so no migration is needed.
export function boardConfigKey(
  boardName: string,
  layoutId: number,
  sizeId: number,
  boardUuid: string | undefined,
): string {
  return `${boardName}::${layoutId}::${sizeId}::${boardUuid ?? ''}`;
}

// 'moonboard' here is the Nordic-UART (non-Aurora) scan family: MoonBoard and
// Woods both advertise the UART service and need name-based matching.
function scanFamilyForBoard(boardName: string): 'aurora' | 'moonboard' {
  return boardName === 'moonboard' || boardName === 'woods' ? 'moonboard' : 'aurora';
}

// Transport preferences for the board in view. Woods takes acknowledged writes
// (protocol spec §8); on iOS the factory routes it onto the native Swift
// adapter only when the running binary can encode Woods, else onto ble-plx —
// see createBluetoothAdapter / nativeBleSupportsBoard.
function adapterOptionsForBoard(boardName: string): BleAdapterOptions {
  return { preferWriteWithResponse: boardName === 'woods', boardName };
}

// A serial-less Kilter-built box (`Kilter Board`, `isKilterBuiltBox`) of the
// board in view. It advertises no serial, so it is remembered by its BLE device
// id, as a MoonBoard is. A bare name of another board type is positively
// another board and is never remembered for this one.
function isSerialLessBoxOfBoard(deviceName: string | undefined, boardName: string): boolean {
  return isKilterBuiltBox(deviceName) && parseAnyBoardTypeFromDeviceName(deviceName) === boardName;
}

// The connected box says it is another board type than the one in view. A
// hang-up from it forgets the board at once, as one from the board-config
// mismatch's "Connect anyway" does.
function advertisesAnotherBoard(deviceName: string | undefined, boardName: string): boolean {
  const advertisedBoardType = parseAnyBoardTypeFromDeviceName(deviceName);
  return advertisedBoardType !== undefined && advertisedBoardType !== boardName;
}

/**
 * Fire-and-forget GraphQL mutation recording the (serial, board config, API
 * level) seen on connect for the authenticated user. Mirrors the web app's
 * `recordBoardSerial`. Failures are swallowed — connect must not block on this.
 */
function recordBoardSerial(input: {
  serialNumber: string;
  boardName: string;
  layoutId: number;
  sizeId: number;
  setIds: string;
  apiLevel?: number;
  boardUuid?: string;
}): void {
  // Canonicalise set IDs: dedupe + numeric sort, dropping any non-numeric token
  // so the value satisfies the backend's `^\d+(,\d+)*$` schema.
  const setIds = [
    ...new Set(
      input.setIds
        .split(',')
        .map((part) => part.trim())
        .filter((part) => /^\d+$/.test(part)),
    ),
  ]
    .sort((first, second) => Number(first) - Number(second))
    .join(',');
  if (!setIds) return;
  // The mutation requires auth, so firing it while signed out is a guaranteed
  // 401 round-trip on every anonymous connect. Skip when there's no stored
  // token. (Web threads a token through and fires regardless, but on mobile the
  // token lives in SecureStore, so a cheap async check here avoids the noise.)
  void getAuthToken().then((token) => {
    if (!token) return;
    return getHttpClient()
      .request(RECORD_BOARD_SERIAL, { input: { ...input, setIds } })
      .catch(() => {});
  });
}

type GetLedPlacementsFn = (boardName: string, layoutId: number, sizeId: number) => Record<number, number>;
let cachedGetLedPlacements: GetLedPlacementsFn | null = null;

export const convertToMirroredFramesString = (frames: string, holdsData: HoldPlacement[]): string => {
  const holdIdToMirroredIdMap = new Map<number, number>();
  for (const hold of holdsData) {
    // `!= null`, not truthiness: Woods hold ids are the 0-based
    // `baseHoldLocation`, so hold 0 is real and exactly one hold per size
    // mirrors ONTO it (8×10 hold 10, 12×12 hold 16 — row 0 is 11 and 17 wide).
    // A truthy check dropped that pair from the map, and the lookup below then
    // threw for 138 of the 5,392 catalogue climbs. No-op for Aurora, whose
    // placement ids start at 1.
    if (hold.mirroredHoldId != null) {
      holdIdToMirroredIdMap.set(hold.id, hold.mirroredHoldId);
    }
  }

  return frames
    .split('p')
    .filter((hold) => hold)
    .map((holdEntry) => {
      const [holdId, stateCode] = holdEntry.split('r').map((str) => Number(str));
      const mirroredHoldId = holdIdToMirroredIdMap.get(holdId);

      if (mirroredHoldId === undefined) {
        throw new Error(`Mirrored hold ID is not defined for hold ID ${holdId}.`);
      }

      return `p${mirroredHoldId}r${stateCode}`;
    })
    .join('');
};

/**
 * Diagnostic context attached to Climb Sent to Board Success/Failure so PostHog
 * can tell WHAT was sent and WHY apart. Optional — callers that don't have it
 * (e.g. a manual mirror re-send) just omit it.
 */
export type BleSendContext = {
  /** Where the send came from: the queue auto-sender, an undo, a deliberate
   *  clear (passed by clearBoard), a wall-kiosk relight, or connect()'s own
   *  initial frame write (`connect` — the one send that can take the link with
   *  it, so it needs to be separable in analytics). */
  sendSource: 'auto' | 'undo' | 'clear' | 'wall-relight' | 'connect';
  targetQueueItemUuid?: string;
  climbUuid?: string;
  /** The climb's own board metadata, when known — lets a board/climb mismatch be seen. */
  climbBoardType?: string;
  climbLayoutId?: number | null;
};

export type SendFramesToBoard = (
  frames: string,
  mirrored?: boolean,
  signal?: AbortSignal,
  sendContext?: BleSendContext,
) => Promise<boolean | undefined>;

/**
 * Why this phone lets go of the board on purpose. `user`: a hang-up the
 * climber asked for. It keeps the board remembered for HANG_UP_REMEMBER_MS (10
 * minutes), so a mistaken tap reconnects with one more tap, and forgets it at
 * once after a wrong-box connect. `driving_ended`: Disconnect Bluetooth when
 * driving ends (2.7) freed the board as a drive ended; the board stays
 * remembered with no limit, so the next Put on board reconnects silently.
 * Both free the board for the next climber.
 */
export type BluetoothDisconnectReason = 'user' | 'driving_ended';

export type BoardConnectOptions = {
  /**
   * The connect follows a board switch the app made (a climb on another board
   * at this gym, #7001, or the picker's switch to the board a box belongs to).
   * A failure says the switch happened, so it doesn't read as the old board
   * failing. Rides Bluetooth Connection Success and the classified Bluetooth
   * Connection Failed as `afterBoardSwitch`.
   */
  afterBoardSwitch?: boolean;
};

export type BleDisconnectTrigger =
  | 'explicit_user'
  | 'driving_ended'
  | 'config_switch'
  | 'connection_replacement'
  | 'link_drop';

export type BleConnectionEnded = {
  controllerEvidence?: BleConnectionEvidence;
  reason: 'user' | 'unexpected';
  disconnectTrigger: BleDisconnectTrigger;
  connectionDurationSec: number;
  boardName: string;
  layoutId?: number;
  sizeId?: number;
  setIds?: string;
  boardId?: number;
  inSession: boolean;
  /** Present only for unexpected transport drops. */
  disconnectInfo?: BleDisconnectInfo;
};

export type BleConnectionConfigSnapshot = {
  readonly boardName: string;
  readonly layoutId?: number;
  readonly sizeId?: number;
  readonly setIds?: string;
  /** The selected saved wall, captured with this adapter generation. */
  readonly boardUuid?: string;
};

export type BleConnectionHandle = {
  generation: number;
  configIdentity: string;
  /** Immutable board config captured beside the adapter generation. Consumers
   * must use this for asynchronous connection work instead of rendered refs. */
  config: BleConnectionConfigSnapshot;
  /**
   * The board type this controller advertised in its BLE device name
   * (`Tension Board#12345@3`), captured at connect alongside the generation.
   *
   * Distinct from `config.boardName`, which is the route the climber is on.
   * Aurora numbers each board app separately, so a serial identifies hardware
   * only within a type — this is the field that keeps a serial lookup on the
   * box actually connected. `undefined` when the name identifies no board type.
   */
  advertisedBoardType?: string;
  /**
   * Attach the board-presence ID resolved for this exact connection. Returns
   * false when the generation/config is stale or a different ID already won.
   */
  setAnalyticsBoardId: (boardId: number) => boolean;
};

export type BleConnectInitialSend = {
  frames: string;
  mirrored: boolean;
  colorSignature: string;
  encodingSignature: string;
};

type ActiveBleConnectionLifetime = {
  adapter: BluetoothAdapter;
  generation: number;
  configIdentity: string;
  startedAtMs: number;
  setupComplete: boolean;
  controllerEvidence?: BleConnectionEvidence;
  attribution: Omit<BleConnectionEnded, 'reason' | 'disconnectTrigger' | 'connectionDurationSec' | 'disconnectInfo'>;
};

type UseBoardBluetoothOptions = {
  boardName?: string;
  layoutId?: number;
  sizeId?: number;
  /** Comma-separated set IDs of the active board, recorded against the serial on connect. */
  setIds?: string;
  /** UUID of the active (saved) board, linked to the serial recording. */
  boardUuid?: string;
  /** Known controller serial on the active saved board, independent of reconnect memory. */
  boardSerialNumber?: string | null;
  holdsData?: HoldPlacement[];
  ledColorOverrides?: LedColorOverrides;
  /** MoonBoard "V2" BLE feature: also light each active hold's firmware-
   * defined neighbour LED. No-op on Aurora boards. */
  moonboardLightAdjacentHolds?: boolean;
  /** Semantic packet-encoding identity derived alongside the preference above.
   * BluetoothProvider passes this once to both the connect seed and auto-sender. */
  encodingSignature?: string;
  analyticsBoardId?: number | null;
  analyticsInSession?: boolean;
  onConnectionEnded?: (connection: BleConnectionEnded) => void;
  /** Fired on every connection-state edge. A consumer must tolerate a `false`
   *  with no preceding `true`: when connect()'s initial write kills the link,
   *  the drop teardown fires `false` and connect() then bails before it would
   *  ever have fired `true` (#3875). */
  onConnectionChange?: (connected: boolean) => void;
  onConnectSuccess?: (serial: string | null, connection: BleConnectionHandle) => void;
  /** Reads whether this connection was made via the mismatch "Connect anyway"
   *  override, attached to connection + send analytics. */
  getConnectedViaMismatchOverride?: () => boolean;
  /** Provider-scoped external store for foreground JS write feedback. */
  writeActivityStore?: BleWriteActivityStore;
};

const KEEP_AWAKE_TAG = 'boardsesh-ble';

/**
 * Identity of the board a live connection was opened against.
 *
 * The saved board's uuid is part of the key because board/layout/size/sets does
 * not identify a wall: a gym can run two Kilter 12x12s with the same sets, and
 * those are two physical controllers with a byte-identical config. Keyed on the
 * config alone, switching between them left the identity unchanged, so the
 * config-switch teardown never fired — the radio link stayed bound to the old
 * wall while the rest of the app rebound to the new board, and a climb lit on
 * wall A was reported into wall B's presence feed.
 *
 * A board with no uuid (nothing saved yet, the pre-resolve commit on a cold
 * start) contributes an empty segment: stable across renders, and identical to
 * the pre-uuid behaviour.
 */
function connectionConfigIdentity(
  boardName: string | undefined,
  layoutId: number | undefined,
  sizeId: number | undefined,
  setIds: string | undefined,
  boardUuid: string | undefined,
): string {
  return `${boardName ?? ''}:${layoutId ?? ''}:${sizeId ?? ''}:${setIds ?? ''}:${boardUuid ?? ''}`;
}

/**
 * Create a single AbortSignal that fires when either of the two input signals
 * is aborted. This lets us combine a caller-supplied signal with an internal
 * one without losing either. Callers must invoke `dispose` once the guarded
 * work settles — the caller-supplied signal can be long-lived (the
 * AutoSender's lifetime controller), and without the dispose every write
 * would leave one more dangling 'abort' listener on it for the rest of the
 * session.
 */
function mergeAbortSignals(signalA: AbortSignal, signalB: AbortSignal): { signal: AbortSignal; dispose: () => void } {
  const controller = new AbortController();

  const detach = () => {
    signalA.removeEventListener('abort', onAbort);
    signalB.removeEventListener('abort', onAbort);
  };
  const onAbort = () => {
    controller.abort();
    detach();
  };

  if (signalA.aborted || signalB.aborted) {
    controller.abort();
    return { signal: controller.signal, dispose: () => {} };
  }

  signalA.addEventListener('abort', onAbort);
  signalB.addEventListener('abort', onAbort);

  return { signal: controller.signal, dispose: detach };
}

/**
 * Resolve the AbortSignal an adapter write runs under, plus a `dispose` to detach
 * any listeners the merge added.
 *
 * - **Native** (`platformOS !== 'web'`): merge the caller signal with the
 *   per-connection generation controller, so a reconnect (which aborts the
 *   generation controller) cancels this in-flight write.
 * - **Web** (`platformOS === 'web'`): pass the caller signal straight through with
 *   NO generation merge, mirroring the proven Next.js web app. On web a reconnect
 *   swaps in a fresh WebBluetoothAdapter + characteristic and disconnects the old
 *   one, so a stale write fails closed on its own — the merge buys nothing. The
 *   merge was also the one wrapper the working web path never had, sitting on the
 *   exact seam where Expo web relit the FIRST climb (connect() sends it with no
 *   caller signal, bypassing the merge) but risked silently no-op'ing the ones
 *   after (every AutoSender send passes a caller signal through the merge).
 *
 * Exported for testing.
 */
export function resolveWriteSignal(
  callerSignal: AbortSignal | undefined,
  generationSignal: AbortSignal,
  platformOS: typeof Platform.OS,
): { combinedSignal: AbortSignal; dispose: () => void } {
  const mergeGenerationSignal = platformOS !== 'web';
  const merged = callerSignal && mergeGenerationSignal ? mergeAbortSignals(callerSignal, generationSignal) : null;
  return {
    combinedSignal: merged ? merged.signal : (callerSignal ?? generationSignal),
    dispose: merged ? merged.dispose : () => {},
  };
}

export function useBoardBluetooth({
  boardName,
  layoutId,
  sizeId,
  setIds,
  boardUuid,
  boardSerialNumber,
  holdsData,
  ledColorOverrides,
  moonboardLightAdjacentHolds = false,
  encodingSignature = getBleEncodingSignature(boardName, moonboardLightAdjacentHolds),
  analyticsBoardId,
  analyticsInSession = false,
  onConnectionEnded,
  onConnectionChange,
  onConnectSuccess,
  getConnectedViaMismatchOverride,
  writeActivityStore,
}: UseBoardBluetoothOptions) {
  const { t } = useTranslation('settings');
  // Connect-failure copy lives in the shared `common.bluetooth.*` keys so web
  // and mobile describe the same failure the same way.
  const { t: tCommon } = useTranslation('common');
  const showBrowserBluetoothGuidance = useBrowserBluetoothGuidance();
  const [loading, setLoading] = useState(false);
  const [isConnected, setIsConnected] = useState(false);

  // Remember the board (its reconnect handle + which config it was paired
  // against) so a later involuntary drop can be recovered with a silent reconnect
  // to the same board (the lightbulb tap, native shells). The handle is a serial
  // for Aurora boards and a BLE peripheral id for MoonBoards and serial-less
  // Kilter-built boxes. A hang-up stamps it to run out after HANG_UP_REMEMBER_MS
  // (expireRememberedBoards below). Only valid while the
  // current route still points at the same board — switching board/layout/size
  // invalidates it and callers fall back to the picker. Mirrors the web
  // `reconnectSerialForCurrentBoard`.
  // Readiness and the hydrated record commit together: native adoption must not
  // observe "ready" while the remembered identity still belongs to the old render.
  const [{ board: lastConnectedBoard, hydrated: lastConnectedBoardHydrated }, setRememberedBoardState] = useState<{
    board: StoredLastConnectedBoard | null;
    hydrated: boolean;
  }>({ board: null, hydrated: false });
  const lastConnectedBoardRef = useRef<StoredLastConnectedBoard | null>(null);
  // A deliberate connect/disconnect wins over a storage read already in flight,
  // including a disconnect whose null record cannot be distinguished by truthiness.
  const rememberedBoardIntentGenerationRef = useRef(0);

  // Persist / forget the remembered board alongside the in-memory state so a
  // one-tap silent reconnect survives a cold start or provider remount, not just
  // the current session (#3609). Storage writes are fire-and-forget: a failure
  // just means the next launch falls back to the picker, never a thrown error.
  // One handle per board as well (#7076), so walking back to a board this phone
  // has already used at a gym reconnects instead of opening the picker. The
  // single record above still decides native adoption; this only adds reconnect
  // targets. Same intent-generation rule for the read on mount.
  const [knownBoardDevices, setKnownBoardDevices] = useState<KnownBoardDevices>([]);
  const knownBoardDevicesRef = useRef<KnownBoardDevices>([]);
  const knownBoardDevicesIntentGenerationRef = useRef(0);
  // Boards remembered or forgotten since mount: the read on mount never
  // overrides them.
  const knownBoardDevicesTouchedRef = useRef(new Set<string>());
  // A sign-out forgot every board: the read on mount must not bring any back.
  const knownBoardDevicesSignedOutRef = useRef(false);
  const writeKnownBoardDevices = useCallback((devices: KnownBoardDevices) => {
    if (devices === knownBoardDevicesRef.current) return;
    knownBoardDevicesIntentGenerationRef.current += 1;
    knownBoardDevicesRef.current = devices;
    setKnownBoardDevices(devices);
    void setStoredKnownBoardDevices(devices).catch(() => {});
  }, []);

  // A hang-up's board whose stamp ran out, while native has not yet said
  // whether the Lock Screen bulb took it back (forgetNativeBoardUnlessTakenBack
  // below). JS memory already let the board go, so the adoption path reads it
  // here. Native's answer clears it, and any remember supersedes it.
  const expiringKeptBoardRef = useRef<StoredLastConnectedBoard | null>(null);

  const rememberConnectedBoard = useCallback(
    (board: StoredLastConnectedBoard) => {
      expiringKeptBoardRef.current = null;
      rememberedBoardIntentGenerationRef.current += 1;
      lastConnectedBoardRef.current = board;
      setRememberedBoardState((current) => ({ ...current, board }));
      void setStoredLastConnectedBoard(board).catch(() => {});
      knownBoardDevicesTouchedRef.current.add(board.configKey);
      writeKnownBoardDevices(rememberKnownBoardDevice(knownBoardDevicesRef.current, board));
    },
    [writeKnownBoardDevices],
  );
  const forgetConnectedBoard = useCallback(() => {
    const forgotten = lastConnectedBoardRef.current;
    rememberedBoardIntentGenerationRef.current += 1;
    lastConnectedBoardRef.current = null;
    setRememberedBoardState((current) => ({ ...current, board: null }));
    void clearStoredLastConnectedBoard().catch(() => {});
    // Forgetting the board drops its per-board handle too. Handles for the
    // other boards stay.
    if (forgotten) {
      knownBoardDevicesTouchedRef.current.add(forgotten.configKey);
      writeKnownBoardDevices(forgetKnownBoardDevice(knownBoardDevicesRef.current, forgotten.configKey));
    }
  }, [writeKnownBoardDevices]);

  const adapterRef = useRef<BluetoothAdapter | null>(null);
  const apiLevelRef = useRef<number>(3);
  const unsubDisconnectRef = useRef<(() => void) | null>(null);
  // One AbortController per connection generation, shared by every write of
  // that generation. connect()/disconnect() abort it so ALL in-flight and
  // queued writes against the old adapter cancel — a per-write controller
  // would only ever cover the most recent one.
  const writeAbortRef = useRef<AbortController | null>(null);
  // Serialises every adapter.write across all callers of sendFramesToBoard.
  // The AutoSender (first frame on climb change), the play-drawer playback
  // drain (subsequent frames) and the create-climb preview each guard only
  // their own writes, so without a shared mutex their independent latest-wins
  // loops can overlap at the GATT boundary. RNBleAdapter splits a packet into
  // 20-byte chunks written sequentially with inter-chunk delays — two
  // overlapping writes interleave chunks of two different packets and corrupt
  // both. Mirrors the web hook's writeChainRef; reset on connect/disconnect
  // so a hung write can't wedge the next connection's sends.
  const writeChainRef = useRef<Promise<void>>(Promise.resolve());
  // Consecutive MoonBoard `write_failed` count, reset by any successful write and
  // on connect/drop. Gates the dead-link teardown so a single transient write
  // error never drops a live board — see MOONBOARD_WRITE_FAILURE_DROP_THRESHOLD.
  const moonboardWriteFailureStreakRef = useRef(0);
  // True while a connect attempt is running. Guards against a second
  // concurrent connect (double-tapped lightbulb): both attempts would share
  // the singleton BLE manager, and the first attempt's scan teardown kills
  // the second attempt's scan, stranding the picker.
  const connectInFlightRef = useRef(false);
  // A native snapshot requested before a deliberate connect/disconnect must
  // not be adopted after that attempt settles, even for the same board key.
  const nativeReconciliationGenerationRef = useRef(0);
  // The "Try again" button on the permission-denied alert starts a second
  // connect long after the first one returned. These three refs let it do that
  // safely:
  //  - connectRef: the current connect, or null once the hook has unmounted, so
  //    a button left on screen can't drive a dead hook.
  //  - activeConfigIdentityRef: the board config in view right now. A retry for
  //    a config the climber has since left is dropped, because its frames and
  //    reconnect handle belong to the other board.
  //  - nextPermissionAttemptRef: the `attempt` the next connect reports on
  //    Bluetooth Permission Denied. A retry sets it; every connect reads it and
  //    puts it back to 1, so an ordinary bulb tap always counts as a first ask.
  const connectRef = useRef<
    | ((
        initialFrames?: string,
        mirrored?: boolean,
        targetSerial?: string,
        targetDeviceId?: string,
        options?: BoardConnectOptions,
      ) => Promise<boolean>)
    | null
  >(null);
  const activeConfigIdentityRef = useRef('');
  activeConfigIdentityRef.current = connectionConfigIdentity(boardName, layoutId, sizeId, setIds, boardUuid);
  const nextPermissionAttemptRef = useRef(1);
  const connectDiagnosticRef = useRef<DiagnosticOperation | null>(null);
  // True after an explicit user disconnect, false again on the next deliberate
  // connect. While set, the native-connection adoption path is ignored — it
  // would otherwise race the in-flight native disconnect and re-establish the
  // connection the user just closed.
  const adoptionSuppressedRef = useRef(false);
  // Set once a release that keeps the board has finished: a hang-up of a
  // remembered board, or Disconnect Bluetooth when driving ends. Its native
  // disconnect settled, and no connect, teardown or native forget came since.
  // Such a release keeps the board's native pairing, so the iOS Live Activity
  // bulb can reconnect to it while the app sleeps. That reconnect (and only one
  // the bulb started, `connectOrigin: 'liveActivityIntent'`) is adopted despite
  // adoptionSuppressedRef, or the in-app bulb and the Live Activity would go on
  // saying disconnected over a lit wall. A hang-up's pairing lasts as long as
  // its JS stamp, and only while the route shows that board: once either ends,
  // native forgets it too, unless the bulb already reconnected it
  // (forgetNativeBoardUnlessTakenBack, which also sets this once native says
  // the bulb holds that board). A hang-up from a wrong-box connect forgets the
  // pairing and never sets this.
  const keptBoardReleaseSettledRef = useRef(false);
  // The config key whose remembered board a hang-up of the live connection
  // keeps (stamped for HANG_UP_REMEMBER_MS), or null when it forgets at once:
  // nothing was remembered for this box, or it was a wrong-box connect (the
  // board-config mismatch's "Connect anyway", or a box advertising another
  // board type). Set when a connect or adoption succeeds, cleared when the
  // connection ends.
  const hangUpKeepsBoardRef = useRef<string | null>(null);

  // How many times native has forgotten a pairing JS let go of, since mount.
  // The Live Activity card reads the pairing only when it redraws, so each
  // forget pushes one update (live-activity-bridge.tsx). Without it the card
  // goes on offering "Tap to reconnect", and that tap can only fail.
  const [nativeBoardForgets, setNativeBoardForgets] = useState(0);
  // The hang-up stamp whose native pairing a board switch already forgot, so
  // switching on to a third board doesn't forget it again.
  const nativeForgotForStampRef = useRef<number | null>(null);

  // The iOS native pairing (the board the Live Activity bulb reconnects to)
  // follows the JS memory: once JS forgets a board it kept, native forgets it
  // too. Only while JS holds no link and no connect runs: a live link's own
  // teardown decides, and a connect's preparation already forgets the old
  // pairing (#7122). A native snapshot asked for before the forget must not be
  // adopted after it, and a bulb reconnect is no longer a kept board coming back.
  // Returns whether it asked native to forget.
  const forgetNativeBoardWhileIdle = useCallback((): boolean => {
    if (adapterRef.current || connectInFlightRef.current) return false;
    keptBoardReleaseSettledRef.current = false;
    nativeReconciliationGenerationRef.current += 1;
    void forgetNativeKeptBoard().then((forgot) => {
      if (forgot) setNativeBoardForgets((count) => count + 1);
    });
    return true;
  }, []);

  // The adoption effect's native check, so a Lock Screen take-back found here
  // is adopted at once rather than on the next foreground.
  const recheckNativeConnectionRef = useRef<(() => void) | null>(null);

  // A hang-up's stamp ran out, and native has no clock for it: after the app
  // slept past the 10 minutes, the Lock Screen still offered "Tap to
  // reconnect", and a tap lit the wall. So ask native what it holds before
  // forgetting its pairing. The bulb's reconnect of this board is the climber
  // taking it back (owner's call, 2026-11-02, isLockScreenTakeBack): the board
  // is remembered again with a fresh stamp, native keeps the link, and the
  // adoption path takes it, which clears the stamp as any reconnect does. With
  // nothing like that connected, native forgets the pairing as before.
  const forgetNativeBoardUnlessTakenBack = useCallback(
    (expired: StoredLastConnectedBoard) => {
      if (adapterRef.current || connectInFlightRef.current) return;
      expiringKeptBoardRef.current = expired;
      const generation = nativeReconciliationGenerationRef.current;
      const settle = (device: Awaited<ReturnType<typeof getNativeBleConnectedDevice>>) => {
        // A remember since (the adoption path took the board back, or a
        // connect or hang-up) supersedes this expiry.
        if (expiringKeptBoardRef.current !== expired) return;
        expiringKeptBoardRef.current = null;
        // A connect, teardown or native forget since decides the native side.
        if (generation !== nativeReconciliationGenerationRef.current) return;
        if (device && isLockScreenTakeBack(device.connectOrigin, device.configKey, expired)) {
          rememberConnectedBoard({ ...expired, forgetAfter: Date.now() + HANG_UP_REMEMBER_MS });
          // Native holds the very link adoptsBulbReconnect describes, so let the
          // recheck through. A hang-up whose native disconnect threw, or a
          // board switch whose native forget failed, leaves the release
          // unsettled: without this nothing is adopted, and the board is
          // renewed every 10 minutes under a lit wall.
          keptBoardReleaseSettledRef.current = true;
          recheckNativeConnectionRef.current?.();
          return;
        }
        forgetNativeBoardWhileIdle();
      };
      void getNativeBleConnectedDevice().then(settle, () => settle(null));
    },
    [forgetNativeBoardWhileIdle, rememberConnectedBoard],
  );

  // A hang-up's memory runs out (remembered-board-expiry.ts). Drops every
  // expired record, the single one and the per-board handles, and returns them
  // so connect() can tell a target read before this ran. The single record is
  // the board native pairs, so when it expires native forgets it too, unless
  // the Lock Screen bulb already took it back. connect() skips that question
  // (`askNative: false`): the climber is connecting anew.
  const expireRememberedBoards = useCallback(
    (nowMs: number, { askNative = true }: { askNative?: boolean } = {}): StoredLastConnectedBoard[] => {
      const expired: StoredLastConnectedBoard[] = [];
      const last = lastConnectedBoardRef.current;
      if (last && isRememberedBoardExpired(last, nowMs)) {
        expired.push(last);
        forgetConnectedBoard();
        if (askNative) forgetNativeBoardUnlessTakenBack(last);
        else forgetNativeBoardWhileIdle();
      }
      const known = knownBoardDevicesRef.current;
      const live = known.filter((device) => !isRememberedBoardExpired(device, nowMs));
      if (live.length !== known.length) {
        for (const device of known) {
          if (live.includes(device)) continue;
          expired.push(device);
          knownBoardDevicesTouchedRef.current.add(device.configKey);
        }
        writeKnownBoardDevices(live);
      }
      return expired;
    },
    [forgetConnectedBoard, forgetNativeBoardUnlessTakenBack, forgetNativeBoardWhileIdle, writeKnownBoardDevices],
  );

  // The handle this phone remembers for one board, unless a hang-up's stamp ran
  // out: the last board held, else that board's own handle (#7076).
  const liveRememberedBoardFor = useCallback((configKey: string): StoredLastConnectedBoard | null => {
    const last = lastConnectedBoardRef.current;
    const remembered =
      last?.configKey === configKey ? last : findKnownBoardDevice(knownBoardDevicesRef.current, configKey);
    return remembered && !isRememberedBoardExpired(remembered, Date.now()) ? remembered : null;
  }, []);

  // Full config identity the live connection was established for. Includes set
  // IDs so a set-only route switch ends the old attribution generation rather
  // than allowing its asynchronous board resolve to bleed into the new setup,
  // and the board uuid so a switch between two identically-configured walls at
  // one gym ends it too.
  const connectedConfigIdentityRef = useRef<string | null>(null);
  // What connect() pushed as its initialFrames write, if any. The AutoSender
  // (mounted right after isConnected flips true) reads this one-shot seed so a
  // byte-identical current climb doesn't get re-sent immediately on connect —
  // a redundant full-frame write plus a doubled success haptic.
  const connectInitialSendRef = useRef<BleConnectInitialSend | null>(null);
  // #4499, JS half. A background BLE wake — CoreBluetooth state restoration
  // after a jetsam kill, or a connect parked across suspension and honoured days
  // later — boots React Native, and the adopt path below flips `isConnected`.
  // That mounts the auto-sender, whose first drain would push the restored
  // queue's current climb and re-light the wall the native connect gate just
  // kept dark. So the adopt path arms this gate whenever it adopts off screen,
  // and the auto-sender refuses its write while it is armed.
  //
  // Native's own verdict releases it: `implicitRelightSuppressed === false`
  // means the gate authorised this connection (a Live Activity lightbulb
  // reconnect, a #3181 write-stall recovery), so a phone in a pocket keeps
  // driving the wall for a party peer. Only the unauthorised off-screen adopt —
  // the reported bug — stays silent, and it releases the moment the app is back
  // on screen.
  const backgroundAdoptSendGateRef = useRef(false);
  const configuredDeviceNameRef = useRef<string | undefined>(undefined);
  const configuredDeviceIdRef = useRef<string | undefined>(undefined);
  // The physical-link lifetime belongs to the adapter generation, not React's
  // rendered `isConnected` edge. It begins as soon as the adapter identity and
  // disconnect subscription are installed, before native configuration or the
  // initial frame write, and is consumed exactly once by a matching end path.
  const nextConnectionGenerationRef = useRef(0);
  const activeConnectionLifetimeRef = useRef<ActiveBleConnectionLifetime | null>(null);
  const onConnectionEndedRef = useRef(onConnectionEnded);
  onConnectionEndedRef.current = onConnectionEnded;
  // Board resolution can finish mid-connect. Keep attribution current without
  // recreating callbacks that drive the connection and auto-sender.
  const analyticsBoardIdRef = useRef(analyticsBoardId);
  analyticsBoardIdRef.current = analyticsBoardId;
  // A connect callback can outlive the render which started its asynchronous
  // adapter request. Read session attribution when that request actually opens
  // a physical-link generation, rather than from the callback's stale closure.
  const analyticsInSessionRef = useRef(analyticsInSession);
  analyticsInSessionRef.current = analyticsInSession;

  const beginConnectionLifetime = useCallback(
    (adapter: BluetoothAdapter, generation: number, configIdentity: string) => {
      const lifetime: ActiveBleConnectionLifetime = {
        adapter,
        generation,
        configIdentity,
        startedAtMs: Date.now(),
        setupComplete: false,
        attribution: {
          boardName: boardName ?? '',
          layoutId,
          sizeId,
          setIds,
          inSession: analyticsInSessionRef.current,
        },
      };
      activeConnectionLifetimeRef.current = lifetime;
      return lifetime;
    },
    [boardName, layoutId, setIds, sizeId],
  );

  const createConnectionHandle = useCallback(
    (
      adapter: BluetoothAdapter,
      generation: number,
      configIdentity: string,
      config: BleConnectionConfigSnapshot,
      advertisedBoardType: string | undefined,
    ): BleConnectionHandle => ({
      generation,
      configIdentity,
      config,
      advertisedBoardType,
      setAnalyticsBoardId: (boardId: number): boolean => {
        const lifetime = activeConnectionLifetimeRef.current;
        if (
          !lifetime ||
          lifetime.adapter !== adapter ||
          lifetime.generation !== generation ||
          lifetime.configIdentity !== configIdentity
        ) {
          return false;
        }
        const existingBoardId = lifetime.attribution.boardId;
        if (existingBoardId !== undefined) {
          return existingBoardId === boardId;
        }
        lifetime.attribution.boardId = boardId;
        return true;
      },
    }),
    [],
  );

  const consumeConnectionLifetime = useCallback(
    (
      expectedAdapter: BluetoothAdapter,
      expectedGeneration: number,
      reason: BleConnectionEnded['reason'],
      disconnectTrigger: BleDisconnectTrigger,
      disconnectInfo?: BleDisconnectInfo,
      notify: boolean = true,
    ): boolean => {
      const lifetime = activeConnectionLifetimeRef.current;
      if (!lifetime || lifetime.adapter !== expectedAdapter || lifetime.generation !== expectedGeneration) {
        return false;
      }

      activeConnectionLifetimeRef.current = null;
      if (notify) {
        onConnectionEndedRef.current?.({
          ...lifetime.attribution,
          ...(lifetime.controllerEvidence ? { controllerEvidence: lifetime.controllerEvidence } : {}),
          reason,
          disconnectTrigger,
          connectionDurationSec: Math.max(0, Math.round((Date.now() - lifetime.startedAtMs) / 1000)),
          ...(reason === 'unexpected' && disconnectInfo ? { disconnectInfo } : {}),
        });
      }
      return true;
    },
    [],
  );

  // ledColorOverrides narrowed to string values, shared by the connect and
  // adoption configureBoard calls so both push identical overrides natively.
  const sanitizedColorOverrides = useMemo(() => {
    if (!ledColorOverrides) return undefined;
    return Object.fromEntries(
      Object.entries(ledColorOverrides).filter(([, value]) => typeof value === 'string') as [string, string][],
    );
  }, [ledColorOverrides]);
  const colorSignature = useMemo(
    () => buildHoldColorOverrideSignature((sanitizedColorOverrides ?? {}) as HoldColorOverrides),
    [sanitizedColorOverrides],
  );

  const [pickerState, setPickerState] = useState<PickerState | null>(null);
  // The live picker's reject, tagged with its session so connect()'s failure
  // path only ever settles the picker that connect opened.
  const pickerRejectRef = useRef<{ sessionId: number; reject: (error: Error) => void } | null>(null);
  const pickerSessionCounterRef = useRef(0);

  // Keep the screen awake while connected to a board
  useEffect(() => {
    if (isConnected) {
      activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => {});
    } else {
      deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => {});
    }
    return () => {
      deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => {});
    };
  }, [isConnected]);

  // The picker for one connect. With a saved board (`targetSearch`) it opens at
  // the tap in `searching` and moves to `list` or closes itself, as the adapter
  // reports (see RNBleAdapter.requestAndConnect for the state machine, #5658).
  const devicePicker = useCallback<EvidenceDevicePickerFn>(
    (subscribe, targetSearch, getControllerEvidence) => {
      return new Promise<string>((resolve, reject) => {
        pickerSessionCounterRef.current += 1;
        const sessionId = pickerSessionCounterRef.current;
        // The picker promise settles exactly once, whoever gets there first: a
        // pick, a cancel, the auto-select, or connect()'s failure path.
        let settled = false;
        let selectedDeviceId: string | undefined;
        const getEvidenceContext = (): BlePickerEvidenceContext => {
          const evidence = getControllerEvidence?.();
          const selected = selectedDeviceId ?? evidence?.selectedDeviceId;
          return {
            capability: evidence?.scan.capability ?? 'unsupported',
            ...(selected ? { selectedDeviceId: selected } : {}),
          };
        };
        let mode: PickerState['mode'] = targetSearch ? 'searching' : 'list';
        const targetUuid = boardUuidOrNull(boardUuid);
        // The box this phone remembers for the board by its BLE id (a MoonBoard
        // or a serial-less Kilter-built box) is that board's own, though no
        // serial says so: it joins the target group, not the unknown one.
        const rememberedDeviceId =
          boardName && layoutId !== undefined && sizeId !== undefined
            ? liveRememberedBoardFor(boardConfigKey(boardName, layoutId, sizeId, boardUuid))?.deviceId
            : undefined;
        const targetBoard =
          targetUuid && boardName
            ? { boardUuid: targetUuid, boardName, ...(rememberedDeviceId ? { rememberedDeviceId } : {}) }
            : undefined;
        // Boards heard while `searching`, held back until the list is on screen.
        let latestDevices: DiscoveredDevice[] = [];
        // A connect started with the app in the background (the Android session
        // notification's bulb) keeps the silent search: nothing on screen, ever.
        // Whether the climber has seen this sheet decides how the scan ends
        // (#7038): a sheet they saw waits with its empty state, one they never
        // saw ends the connect with "board not found".
        const presentedAtOpen = mode === 'list' || isAppActive();

        // Every write is scoped to this session: a late callback from an earlier
        // connect must never change, or clear, a newer picker.
        const updateSession = (update: (current: PickerState) => PickerState | null) => {
          setPickerState((prev) => (prev && prev.sessionId === sessionId ? update(prev) : prev));
        };

        const rejectPicker = (error: Error) => {
          if (settled) return;
          settled = true;
          reject(error);
        };
        pickerRejectRef.current = { sessionId, reject: rejectPicker };
        const releaseRejectRef = () => {
          if (pickerRejectRef.current?.reject === rejectPicker) pickerRejectRef.current = null;
        };

        const cleanup = () => {
          releaseRejectRef();
          updateSession(() => null);
        };

        const handleSelect = (deviceId: string) => {
          if (settled) return;
          settled = true;
          selectedDeviceId = deviceId;
          releaseRejectRef();
          // Keep the native sheet mounted through its dismissal, as for an
          // auto-selected board. Tearing it down here can blank the player
          // underneath while UIKit removes the sheet's presentation host.
          updateSession((current) => ({ ...current, closing: true }));
          resolve(deviceId);
        };

        const handleCancel = () => {
          if (settled) return;
          cleanup();
          rejectPicker(new Error('Device selection cancelled'));
        };

        const handleDisplaced = () => {
          if (mode === 'searching') {
            // Another root sheet (queue, board, filters) took the screen. Keep the
            // connect alive and scanning out of sight, as it was before #5658: the
            // saved board still connects if it shows up, and the list comes back
            // on screen when the search ends.
            updateSession((current) => ({ ...current, presented: false }));
            return;
          }
          handleCancel();
        };

        const handleClosed = () => updateSession(() => null);

        const handleSearchAnyBoard = () => {
          if (settled) return;
          updateSession((current) => ({ ...current, showAllBoards: true }));
          targetSearch?.searchAnyBoard();
        };

        setPickerState({
          sessionId,
          targetBoard,
          showAllBoards: false,
          devices: [],
          getEvidenceContext,
          isScanning: true,
          handleSelect,
          handleCancel,
          mode,
          presented: presentedAtOpen,
          closing: false,
          handleSearchAnyBoard: targetSearch || targetBoard ? handleSearchAnyBoard : undefined,
          handleDisplaced,
          handleClosed,
        });

        subscribe(
          (devices) => {
            latestDevices = devices;
            if (mode !== 'list') return;
            updateSession((current) => ({ ...current, devices }));
          },
          () => {
            // Nobody ever saw this picker: the Android session notification's bulb
            // connects without bringing the app forward. Since the adapters stopped
            // failing an empty scan, nothing else would end this connect, and
            // connectInFlightRef would swallow every later bulb tap until the app
            // is opened. End it as "board not found" (classifyBleFailure reads the
            // message): connect() shows the standard alert, which Android holds
            // until the app is on screen again (#7038). Gated on whether the sheet
            // was ever shown, not on where the app is now: a sheet the climber saw
            // and then left in the background still waits for them.
            if (!presentedAtOpen) {
              if (settled) return;
              cleanup();
              rejectPicker(new Error('No boards found'));
              return;
            }
            // Scan window closed — drop the spinner. The picker stays open (a
            // device was found but not yet picked, or it shows the empty state).
            updateSession((current) => ({ ...current, isScanning: false }));
          },
          targetSearch
            ? {
                onTargetSearchEnded: () => {
                  if (settled || mode !== 'searching') return;
                  mode = 'list';
                  updateSession((current) => ({
                    ...current,
                    mode: 'list',
                    // A sheet nobody has seen stays off screen: the list would land
                    // on a paused activity, where nobody can pick from it (#7038).
                    presented: presentedAtOpen,
                    devices: latestDevices,
                    handleSearchAnyBoard: targetBoard ? handleSearchAnyBoard : undefined,
                  }));
                },
                onTargetFound: () => {
                  if (settled) return;
                  // The adapter settled its own selection first, so this reject only
                  // retires the picker promise.
                  releaseRejectRef();
                  rejectPicker(new Error('Device selection cancelled'));
                  // Leave by DISMISS, never by unmounting: the match can land while
                  // the sheet is still presenting. The host calls handleClosed once
                  // the dismissal has settled (at once if it never presented).
                  updateSession((current) => ({ ...current, closing: true }));
                },
              }
            : undefined,
        );
      });
    },
    [boardName, layoutId, sizeId, boardUuid, liveRememberedBoardFor],
  );

  const clearConnectionAfterDrop = useCallback(
    (expectedAdapter: BluetoothAdapter) => {
      // A callback from a replaced adapter must not tear down the new link.
      if (adapterRef.current !== expectedAdapter) return;
      unsubDisconnectRef.current?.();
      unsubDisconnectRef.current = null;
      adapterRef.current = null;
      configuredDeviceNameRef.current = undefined;
      configuredDeviceIdRef.current = undefined;
      connectedConfigIdentityRef.current = null;
      hangUpKeepsBoardRef.current = null;
      backgroundAdoptSendGateRef.current = false;
      // The seed describes what THIS link physically wrote. Left behind, the
      // next generation's first drain could consume it and record a climb as
      // already lit on a wall this app never wrote to.
      connectInitialSendRef.current = null;
      writeAbortRef.current?.abort();
      writeAbortRef.current = null;
      writeChainRef.current = Promise.resolve();
      writeActivityStore?.reset();
      moonboardWriteFailureStreakRef.current = 0;
      setIsConnected(false);
      onConnectionChange?.(false);
      // Drop the connect-time BLE diagnostic tags so a later unrelated error
      // doesn't carry stale ble_* tags from this (now-dead) connection.
      clearBleDiagnosticsTags();
      // Two callers reach here: the adapter's own disconnect event (the adapter
      // already self-cleaned, so disconnect() is now a no-op), and the
      // write-failure drop path (isDisconnectionError). In the latter the
      // RNBleAdapter's onDeviceDisconnected subscription and a possibly half-alive
      // native link would otherwise leak — dispose explicitly.
      void expectedAdapter.disconnect().catch(() => {});
    },
    [onConnectionChange, writeActivityStore],
  );

  const handleDisconnection = useCallback(
    (expectedAdapter: BluetoothAdapter, expectedGeneration: number, info?: BleDisconnectInfo) => {
      const lifetime = activeConnectionLifetimeRef.current;
      if (
        adapterRef.current !== expectedAdapter ||
        !lifetime ||
        lifetime.adapter !== expectedAdapter ||
        lifetime.generation !== expectedGeneration
      ) {
        return;
      }
      consumeConnectionLifetime(expectedAdapter, expectedGeneration, 'unexpected', 'link_drop', info);
      clearConnectionAfterDrop(expectedAdapter);
      // Setup failures already get a connect-failure alert. Once setup has
      // succeeded, this drop otherwise only closes the controls and goes silent.
      // Consuming the generation above keeps duplicate/stale callbacks silent.
      if (lifetime.setupComplete && classifyBleDisconnect(info) === 'authentication_failed') {
        Alert.alert(t('ble.authenticationFailedTitle'), t('ble.authenticationFailedBody'));
      }
    },
    [clearConnectionAfterDrop, consumeConnectionLifetime, t],
  );

  const sendFramesToBoard = useCallback(
    async (frames: string, mirrored: boolean = false, signal?: AbortSignal, sendContext?: BleSendContext) => {
      if (!adapterRef.current || !boardName || layoutId === undefined || sizeId === undefined) {
        // The auto-sender only mounts while connected, so a send arriving here
        // means a connected-but-not-ready window: the adapter was torn down, or
        // the active board props haven't propagated yet. Record it — otherwise
        // the send vanishes with no trace and reads as a dead tap. Not a Failure
        // (no write was attempted). boardName/layoutId/sizeId may be undefined
        // (that's why we bailed); undefined props are simply dropped from the event.
        track(SHARED_EVENTS.ClimbSentToBoardSkipped, {
          skipReason: !adapterRef.current ? 'no_adapter' : 'no_board_config',
          boardName,
          layoutId,
          sizeId,
          climbUuid: sendContext?.climbUuid,
          sendSource: sendContext?.sendSource,
        });
        return;
      }
      // Resolved here (where layoutId is narrowed to a number) so the nested
      // performSend closure can use it. Mini LED strips are 12 rows, standard 18.
      const moonNumRows = getMoonBoardGeometryByLayoutId(layoutId).numRows;
      const boardAnalyticsProperties = {
        boardName,
        layoutId,
        sizeId,
        mirrored,
        boardId: analyticsBoardIdRef.current ?? undefined,
        connectedViaMismatchOverride: getConnectedViaMismatchOverride?.() ?? false,
        ...sendContext,
      };

      // Lazily create the per-connection-generation controller so connect()
      // can cancel every write of the old generation at once.
      if (!writeAbortRef.current) {
        writeAbortRef.current = new AbortController();
      }
      const generationSignal = writeAbortRef.current.signal;

      // Resolve the signal the adapter write runs under. Native merges the caller
      // signal with the generation controller; web passes the caller signal
      // straight through (see resolveWriteSignal).
      const { combinedSignal, dispose: disposeWriteSignal } = resolveWriteSignal(signal, generationSignal, Platform.OS);

      // Collapse a multi-frame route to one static snapshot before any packet
      // builder sees it (#4634). Aurora (`aurora.ts` `frames.split('p')`) and
      // MoonBoard (`moonboard.ts` the same) both tokenise on `p` and understand
      // neither the `,"` frame separator nor `x<id>` off-tokens, so a raw route
      // string lights holds a later frame turned OFF and silently drops the hold
      // sitting immediately before every frame boundary (its role parses as
      // `NaN`). That is the reported "weird mix of some of the frames".
      //
      // The union is what this repo already shows for a route nothing is
      // animating: the ESP32 gym controller, the web kiosk board slot, the web
      // renderer and the mobile share card all call the same `toFlatFrames`. A
      // phone-driven wall now agrees with the wall's own controller.
      //
      // Flat strings (99.9% of the catalog) come back byte-identical via the
      // `!includes(',') && !includes('x')` fast path, so single-frame climbs are
      // untouched on every board.
      const framesToWrite = toFlatFrames(frames, boardName as BoardName);

      const sendDiagnostic = beginDiagnosticOperation('ble', 'send', {
        parentId: sendContext?.sendSource === 'connect' ? connectDiagnosticRef.current?.id : undefined,
        userInitiated: !!sendContext && sendContext.sendSource !== 'auto' && sendContext.sendSource !== 'connect',
        attributes: {
          boardName,
          layoutId,
          sizeId,
          climbUuid: sendContext?.climbUuid,
          source: sendContext?.sendSource,
          queued: true,
        },
      });
      const performSend = async (): Promise<boolean | undefined> => {
        sendDiagnostic.step('encode');
        // Transport diagnostics of the write that just settled (#3230) — iOS
        // native adapter (full flow-control story) or ble-plx (MTU/chunking
        // only); null on web-era adapters and old binaries. Read from the
        // adapter INSTANCE that performed the send, not the mutable ref: a
        // mid-write link drop runs clearConnectionAfterDrop (which nulls
        // adapterRef) before this send's catch fetches, and the failures that
        // race that way are exactly the ones whose diagnostics matter. Never
        // let the fetch itself fail an already-settled send.
        let sendAdapter: BluetoothAdapter | null = null;
        let sendGeneration: number | null = null;
        const fetchWriteDiagnostics = async (): Promise<BleWriteDiagnostics | null> => {
          const diagnostics = (await sendAdapter?.getLastWriteDiagnostics?.().catch(() => null)) ?? null;
          sendDiagnostic.step('transport-result', {
            mtu: diagnostics?.negotiatedMtu,
            chunkSize: diagnostics?.chunkSize,
            chunkCount: diagnostics?.chunkCount,
            writeType: diagnostics?.writeType,
          });
          return diagnostics;
        };
        try {
          // The send may have queued behind another write; by the time it runs
          // the connection generation may be gone (reconnect/disconnect) — bail
          // before touching the (possibly new) adapter. An aborted send is the
          // routine cancel path (unmount / generation swap) and stays silent; an
          // adapter that vanished WITHOUT an abort is the surprising "dropped
          // mid-queue" variant worth recording so it isn't a silent dead tap.
          if (combinedSignal.aborted) return;
          if (!adapterRef.current) {
            track(SHARED_EVENTS.ClimbSentToBoardSkipped, {
              ...boardAnalyticsProperties,
              skipReason: 'adapter_lost',
            });
            return;
          }
          sendAdapter = adapterRef.current;
          const activeLifetime = activeConnectionLifetimeRef.current;
          sendGeneration = activeLifetime?.adapter === sendAdapter ? activeLifetime.generation : null;

          // The collapse can drop every hold of a NON-empty route: MoonBoard
          // FOOT/AUX have no canonical code, an unrecognised role code decodes
          // to the `{holdId}={code}` sentinel which has no code either, and an
          // unknown boardName has no code table at all. Letting `''` through
          // would hit the clear-all path below, dark the wall, return true, and
          // drive the AutoSender's success path — haptic buzz plus a "climb is
          // lit" report to board presence over a dark wall. Refuse instead, the
          // same shape as the MoonBoard `!sent` branch.
          if (frames !== '' && framesToWrite === '') {
            console.warn('[BLE] Route collapsed to zero holds — climb has unrecognised hold data');
            Alert.alert(t('ble.sendFailedTitle'), t('ble.errorIncompatible'));
            track(SHARED_EVENTS.ClimbSentToBoardFailure, {
              ...boardAnalyticsProperties,
              failureReason: 'incompatible_climb',
            });
            return false;
          }

          // Mirror BEFORE the per-board dispatch, not after it. Both code-driven
          // boards return from their own branch below, so a mirror step placed
          // after them was reachable only on Aurora — which is exactly how Woods
          // shipped a working flip button that lit the un-mirrored climb (#5217).
          // One `framesToSend` for every branch, so "which variable does this
          // branch write?" can't drift apart again.
          //
          // `frames !== ''` keeps the clear-all paths out: empty frames mean
          // "dark the wall", which needs no hold map, and without this gate a
          // mirrored clear would refuse with `missing_mirror_data` instead of
          // clearing. (After the collapse guard above, `framesToWrite === ''`
          // iff `frames === ''`.)
          let framesToSend = framesToWrite;

          if (frames !== '' && mirrored && boardSupportsMirroring(boardName, layoutId)) {
            // On a board that supports mirroring, a mirrored send REQUIRES the
            // hold map to produce mirrored frames. If it's missing/empty we must
            // refuse rather than send the original (un-mirrored) frames — that
            // would light the wrong holds on the wall while the AutoSender buzzed
            // success. Web parity (use-board-bluetooth.ts:397-403).
            if (!holdsData || holdsData.length === 0) {
              console.error(
                `[BLE] Cannot mirror frames: holdsData is missing or empty for ${boardName} layout=${layoutId}`,
              );
              Alert.alert(t('ble.sendFailedTitle'), t('ble.errorIncompatible'));
              track(SHARED_EVENTS.ClimbSentToBoardFailure, {
                ...boardAnalyticsProperties,
                failureReason: 'missing_mirror_data',
              });
              return false;
            }
            try {
              // Mirroring runs on the collapsed string: `convertToMirroredFramesString`
              // is a third `split('p')`/`split('r')` tokeniser, so a raw route made
              // it emit `p<id>rNaN` or throw on a comma-mangled hold id (#4634).
              framesToSend = convertToMirroredFramesString(framesToWrite, holdsData);
            } catch (mirrorError) {
              // A hold with no mirror partner. The conversion refuses the whole
              // climb rather than dropping holds, which is right — but bare, the
              // throw lands in the outer catch, which shows no alert and files a
              // Sentry error, i.e. a silent dead tap. Give it the same visible
              // refusal as the missing-holdsData branch above.
              console.error('[BLE] Cannot mirror frames:', mirrorError);
              Alert.alert(t('ble.sendFailedTitle'), t('ble.errorIncompatible'));
              track(SHARED_EVENTS.ClimbSentToBoardFailure, {
                ...boardAnalyticsProperties,
                failureReason: 'missing_mirror_mapping',
              });
              return false;
            }
          }

          if (boardName === 'moonboard') {
            const sent = await dispatchMoonboardPacket(
              framesToSend,
              adapterRef.current.write.bind(adapterRef.current),
              combinedSignal,
              moonNumRows,
              moonboardLightAdjacentHolds,
            );
            // false = the climb encoded zero holds (every placement skipped, or
            // a degenerate frames string). The packet builder would emit the
            // clear-all packet `l##`, darking the board, so dispatchMoonboardPacket
            // refuses to write. Surface the same incompatible-climb error the
            // Aurora branch uses instead of letting the AutoSender buzz success on
            // a dark board.
            if (!sent) {
              console.warn('[BLE] All MoonBoard placements skipped — climb has unrecognised hold data');
              Alert.alert(t('ble.sendFailedTitle'), t('ble.errorIncompatible'));
              track(SHARED_EVENTS.ClimbSentToBoardFailure, {
                ...boardAnalyticsProperties,
                failureReason: 'incompatible_climb',
              });
              return false;
            }
            // A write just landed, so the link is alive — clear the dead-link streak.
            moonboardWriteFailureStreakRef.current = 0;
            if (frames === '') {
              // Deliberate clear-all just went out as `l##`: community firmware
              // (ArduinoMoonBoardLED) clears every LED on each incoming frame;
              // unverified on official Moon controllers (at worst a no-op). Only a
              // user-initiated clear counts as "lights cleared" — an auto-sent
              // climb with empty frames darks the wall (Aurora parity) but is not
              // a clear action.
              if (sendContext?.sendSource === 'clear') {
                track(SHARED_EVENTS.BoardLightsCleared, boardAnalyticsProperties);
              }
              return true;
            }
            track(SHARED_EVENTS.ClimbSentToBoardSuccess, {
              ...boardAnalyticsProperties,
              ...bleWriteDiagnosticsProperties(await fetchWriteDiagnostics()),
            });
            return true;
          }

          if (boardName === 'woods') {
            // `framesToSend`, never the raw `frames`: it carries the mirror above
            // (Woods supports mirroring) and the multi-frame collapse. Woods has
            // no route in the catalogue today, and `woods.ts` asks callers to
            // flatten upstream rather than lean on its own multi-frame refusal.
            const woodsResult = await dispatchWoodsPacket(
              framesToSend,
              sizeId,
              adapterRef.current.write.bind(adapterRef.current),
              combinedSignal,
            );

            if (woodsResult.kind === 'unknown_size') {
              console.error(`[BLE] Unknown Woods board size_id ${sizeId}; cannot map to an LED table.`);
              Alert.alert(t('ble.sendFailedTitle'), t('ble.errorLedMissing'));
              track(SHARED_EVENTS.ClimbSentToBoardFailure, {
                ...boardAnalyticsProperties,
                failureReason: 'missing_led_placements',
              });
              return false;
            }

            if (woodsResult.kind === 'incompatible') {
              console.warn('[BLE] All Woods placements skipped — climb has unrecognised hold data');
              Alert.alert(t('ble.sendFailedTitle'), t('ble.errorIncompatible'));
              track(SHARED_EVENTS.ClimbSentToBoardFailure, {
                ...boardAnalyticsProperties,
                failureReason: 'incompatible_climb',
              });
              return false;
            }

            // A partial skip still lights the wall, just short a hold or two, so it
            // must not fail the send — but it means the climb's frames disagree with
            // the board's LED table. The encoder is silent by design (library code
            // that logs nothing), so the counts it returns are the only trace.
            // Record them so a real wall reporting "two holds missing" is
            // diagnosable from the field. Matches the web MoonBoard branch's
            // partial-skip report.
            const woodsSkipped = woodsResult.skippedRoleCount + woodsResult.skippedPositionCount;
            if (woodsSkipped > 0) {
              reportHandledError(
                new Error(
                  `[BLE] ${woodsSkipped} of ${woodsResult.totalPlacements} Woods placements skipped (${woodsResult.size})`,
                ),
                {
                  level: 'warning',
                  tags: { source: 'ble-send', board: 'woods' },
                  extra: {
                    skippedRoleCount: woodsResult.skippedRoleCount,
                    skippedPositionCount: woodsResult.skippedPositionCount,
                    totalPlacements: woodsResult.totalPlacements,
                  },
                },
              );
            }

            if (woodsResult.kind === 'cleared') {
              // The bare `,!` just cleared the wall. Only a user-initiated clear
              // counts as one; an auto-sent empty climb darks the board without
              // being a clear action (MoonBoard/Aurora parity above).
              if (sendContext?.sendSource === 'clear') {
                track(SHARED_EVENTS.BoardLightsCleared, boardAnalyticsProperties);
              }
              return true;
            }
            track(SHARED_EVENTS.ClimbSentToBoardSuccess, {
              ...boardAnalyticsProperties,
              ...bleWriteDiagnosticsProperties(await fetchWriteDiagnostics()),
            });
            return true;
          }

          // Empty frames = "clear all LEDs" for Aurora boards. Only a
          // user-initiated clear is tracked; auto-sent empty frames clear the
          // wall (long-standing Aurora behaviour) without counting as one.
          if (frames === '') {
            const clearResult = getAuroraBluetoothPacket('', {}, boardName as AuroraBoardName, apiLevelRef.current);
            sendDiagnostic.step('first-write', { byteCount: clearResult.packet.length });
            await adapterRef.current.write(clearResult.packet, combinedSignal);
            if (sendContext?.sendSource === 'clear') {
              track(SHARED_EVENTS.BoardLightsCleared, boardAnalyticsProperties);
            }
            return true;
          }

          if (!cachedGetLedPlacements) {
            const mod = await import('@boardsesh/board-constants/led-placements');
            cachedGetLedPlacements = mod.getLedPlacements as GetLedPlacementsFn;
          }
          const getLedPlacementsFn = cachedGetLedPlacements;
          const placementPositions = getLedPlacementsFn(boardName, layoutId, sizeId);

          if (Object.keys(placementPositions).length === 0) {
            console.error(
              `[BLE] LED placement map is empty for ${boardName} layout=${layoutId} size=${sizeId}. Board configuration may be incorrect or LED data may need regeneration.`,
            );
            Alert.alert(t('ble.sendFailedTitle'), t('ble.errorLedMissing'));
            track(SHARED_EVENTS.ClimbSentToBoardFailure, {
              ...boardAnalyticsProperties,
              failureReason: 'missing_led_placements',
            });
            return false;
          }

          const result = getAuroraBluetoothPacket(
            framesToSend,
            placementPositions,
            boardName as AuroraBoardName,
            apiLevelRef.current,
            ledColorOverrides,
          );

          const skippedCount = result.skippedPositionCount + result.skippedRoleCount;

          if (skippedCount > 0 && result.packet.length === 0) {
            console.warn(`[BLE] All ${result.totalPlacements} placements skipped — climb incompatible with board`);
            Alert.alert(t('ble.sendFailedTitle'), t('ble.errorIncompatible'));
            track(SHARED_EVENTS.ClimbSentToBoardFailure, {
              ...boardAnalyticsProperties,
              failureReason: 'incompatible_climb',
              skippedPositionCount: result.skippedPositionCount,
              skippedRoleCount: result.skippedRoleCount,
              totalPlacements: result.totalPlacements,
            });
            return false;
          }

          // A well-formed packet that lights nothing (#4634). On API v2 the 18 W
          // power ladder walks 1.0 → 0.05 and `scaledColorV2` is
          // `floor(value * scale) >> 6`, so every rung at or below 0.25 zeroes a
          // saturated channel — and the 0.2 rung's computed power is 0, so it
          // "fits" for any climb however dense. Past roughly 135 lit holds on a
          // Kilter box (2 LEDs per hold) that is the rung the ladder picks, and
          // the board is handed a full packet of colourless LEDs: the wall goes
          // dark, `write()` resolves, and the AutoSender buzzes success and
          // reports the climb lit to board presence.
          //
          // Bare-name Kilter-built boxes advertise without `@N`, so `parseApiLevel`
          // defaults them to 2 — this is reachable on real hardware. It is a
          // pre-existing hazard for dense single-frame climbs; collapsing routes
          // to their union makes routes dense enough to reach it too, so refuse
          // here rather than dark a wall with a success buzz.
          if (result.allLedsDark) {
            console.warn(
              `[BLE] v2 power budget zeroed every LED colour for ${result.totalPlacements} placements — refusing to write a dark wall`,
            );
            Alert.alert(t('ble.sendFailedTitle'), t('ble.errorTooManyHolds'));
            track(SHARED_EVENTS.ClimbSentToBoardFailure, {
              ...boardAnalyticsProperties,
              failureReason: 'power_budget_dark',
              apiLevel: apiLevelRef.current,
              totalPlacements: result.totalPlacements,
            });
            return false;
          }

          if (skippedCount > 0) {
            console.warn(`[BLE] ${skippedCount} of ${result.totalPlacements} placements skipped`);
          }

          sendDiagnostic.step('first-write', { byteCount: result.packet.length });
          await adapterRef.current.write(result.packet, combinedSignal);
          track(SHARED_EVENTS.ClimbSentToBoardSuccess, {
            ...boardAnalyticsProperties,
            // `allLedsDark` refuses only the all-or-nothing v2 cliff. These two
            // size the partially-dark residual it lets through — a wall where the
            // power ladder dimmed SOME holds to nothing — so a refusal threshold
            // can be chosen from field data rather than guessed. With the default
            // palettes the gap should always be zero.
            ledsWritten: result.ledsWritten,
            ledsWithColour: result.ledsWithColour,
            apiLevel: apiLevelRef.current,
            ...bleWriteDiagnosticsProperties(await fetchWriteDiagnostics()),
          });
          return true;
        } catch (error) {
          // An aborted write (unmount, or a reconnect cancelling the old
          // generation) is not a failure — some adapters surface it as a
          // DOMException, others reject with their own cancellation error after
          // the signal fired, so check the signal too.
          if (combinedSignal.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
            return;
          }
          sendDiagnostic.step('write-failed', diagnosticErrorAttributes(error));
          const bleFailureReason = classifyBleFailureReason(error);
          console.error('Error sending frames to board:', error);
          const writeDiagnostics = await fetchWriteDiagnostics();
          // Diagnostics can outlive the link: a native disconnect or a deliberate
          // reconnect may consume this generation while the fetch is pending.
          // Keep that winner's attribution and never charge the replacement's
          // write-failure streak or report a takeover from this stale write.
          const currentLifetime = activeConnectionLifetimeRef.current;
          if (
            combinedSignal.aborted ||
            adapterRef.current !== sendAdapter ||
            currentLifetime?.adapter !== sendAdapter ||
            currentLifetime?.generation !== sendGeneration
          ) {
            return;
          }
          const nativeErrorCodes = blePlxErrorCodes(error);
          track(SHARED_EVENTS.ClimbSentToBoardFailure, {
            ...boardAnalyticsProperties,
            failureReason: bleFailureReason,
            ...nativeErrorCodes,
            ...bleWriteDiagnosticsProperties(writeDiagnostics),
          });
          // A write that fails because the link is gone is a lost link. The
          // predicate matches the native adapters' "not connected" / "disconnected
          // during write" wording — a definite drop — so tear down immediately.
          const lostLink = isDisconnectionError(error);
          // On a MoonBoard a genuine link-timeout drop (CoreBluetooth error 6)
          // slips past that predicate ("No board is connected") and falls into the
          // generic `write_failed` bucket — but so does a one-off transient write
          // error on a still-live link. Dropping a live MoonBoard is costly (some
          // controllers need a power cycle before a new connection), so we only
          // treat it as dead after consecutive failures with no success between:
          // a real drop fails every send, a glitch's next send resets the streak.
          // The native self-recovery buckets (`write_timeout` /
          // `write_recovery_failed`) never count — the native layer cycles those.
          const moonboardWriteFailed = boardName === 'moonboard' && bleFailureReason === 'write_failed';
          if (moonboardWriteFailed) {
            moonboardWriteFailureStreakRef.current += 1;
          }
          const moonboardDeadLink =
            moonboardWriteFailed && moonboardWriteFailureStreakRef.current >= MOONBOARD_WRITE_FAILURE_DROP_THRESHOLD;
          // A dropped link is routine on these last-connection-wins boards
          // (another climber grabbed it, or it disconnected mid-session), so keep
          // it a filterable warning rather than a full error that drowns real
          // write bugs. Already tracked above via ClimbSentToBoardFailure. Only
          // downgrade a MoonBoard `write_failed` once the streak *confirms* a dead
          // link (moonboardDeadLink) — the first, still-ambiguous failure could be
          // a genuine write bug unrelated to the supervision-timeout pattern, and
          // that should still surface as an error.
          reportHandledError(error, {
            level: lostLink || moonboardDeadLink ? 'warning' : 'error',
            tags: { source: 'ble-send', failure_reason: bleFailureReason },
            extra: writeDiagnostics ? { bleWriteDiagnostics: writeDiagnostics } : undefined,
          });
          // Mark the connection lost so the lightbulb stops showing "connected"
          // and a deliberate reconnect can run. The adapter's disconnect event may
          // never fire (or arrive only after iOS's slow supervision timeout), so a
          // failed write is often the first — sometimes only — signal we get.
          if (lostLink || moonboardDeadLink) {
            // The tug-of-war signal (another device grabbed a shared board) only
            // fits the predicate-matched case; a MoonBoard link timeout isn't a
            // steal, so don't mislabel it.
            const disconnectInfo: BleDisconnectInfo = {
              source: 'write-failure',
              bleErrorCode: nativeErrorCodes.bleErrorCode,
              androidErrorCode: nativeErrorCodes.androidErrorCode,
              iosErrorCode: nativeErrorCodes.iosErrorCode,
            };
            if (
              lostLink &&
              classifyBleDisconnect(disconnectInfo) !== 'authentication_failed' &&
              !isAndroidGattFailure(disconnectInfo)
            ) {
              track(SHARED_EVENTS.BluetoothConnectionStolen, { boardName, layoutId, sizeId });
            }
            if (sendAdapter && sendGeneration !== null) {
              handleDisconnection(sendAdapter, sendGeneration, disconnectInfo);
            }
          }
          return false;
        } finally {
          disposeWriteSignal();
        }
      };

      // Queue behind whatever write is already running or pending.
      // writeChainRef.current is never left rejected (the bookkeeping below
      // coerces both outcomes), so a single fulfilled-arm .then suffices here;
      // the rejected arm below is belt-and-suspenders so a future edit that
      // lets performSend throw still can't wedge the chain.
      const releaseWriteActivity = writeActivityStore?.begin();
      const queuedSend = writeChainRef.current.then(performSend);
      writeChainRef.current = queuedSend.then(
        () => undefined,
        () => undefined,
      );
      try {
        const sendResult = await queuedSend;
        sendDiagnostic.finish(
          combinedSignal.aborted
            ? 'cancelled'
            : sendResult === true
              ? 'success'
              : sendResult === false
                ? 'failure'
                : 'superseded',
        );
        return sendResult;
      } catch (error) {
        sendDiagnostic.finish('failure', diagnosticErrorAttributes(error));
        throw error;
      } finally {
        releaseWriteActivity?.();
      }
    },
    [
      boardName,
      layoutId,
      sizeId,
      holdsData,
      ledColorOverrides,
      moonboardLightAdjacentHolds,
      handleDisconnection,
      getConnectedViaMismatchOverride,
      writeActivityStore,
      t,
    ],
  );

  const connect = useCallback(
    async (
      initialFrames?: string,
      mirrored?: boolean,
      targetSerial?: string,
      targetDeviceId?: string,
      { afterBoardSwitch = false }: BoardConnectOptions = {},
    ) => {
      // Read and reset before any early return, so a retry's count can't leak
      // into a later, unrelated connect.
      const permissionAttempt = nextPermissionAttemptRef.current;
      nextPermissionAttemptRef.current = 1;

      if (!boardName) {
        console.error('Cannot connect to Bluetooth without board name');
        return false;
      }

      // A connect is already running (double-tapped lightbulb, or a second
      // surface racing the first). Both attempts would share the singleton BLE
      // manager and tear down each other's scans, so ignore the second tap.
      if (connectInFlightRef.current) {
        return false;
      }
      // A hang-up's 10 minutes may have run out since the caller read its
      // reconnect target (a render the expiry timer had not reached yet, or
      // Android's paused JS timers). That target is forgotten: open the list.
      // Before the in-flight flag, so native forgets the pairing too.
      const expiredHandles = expireRememberedBoards(Date.now(), { askNative: false });
      const targetExpired = expiredHandles.some(
        (handle) =>
          (targetSerial !== undefined && handle.serial === targetSerial) ||
          (targetDeviceId !== undefined && handle.deviceId === targetDeviceId),
      );
      const reconnectSerial = targetExpired ? undefined : targetSerial;
      const reconnectDeviceId = targetExpired ? undefined : targetDeviceId;
      connectInFlightRef.current = true;
      nativeReconciliationGenerationRef.current += 1;
      const connectDiagnostic = beginDiagnosticOperation('ble', 'connect', {
        userInitiated: true,
        attributes: { boardName, layoutId, sizeId, targeted: !!(targetSerial || targetDeviceId) },
      });
      connectDiagnosticRef.current = connectDiagnostic;
      // A deliberate connect re-arms native-connection adoption after an
      // earlier explicit disconnect suppressed it.
      adoptionSuppressedRef.current = false;
      keptBoardReleaseSettledRef.current = false;
      // The user asked for this link, so the off-screen-adopt gate from any
      // previous connection must not survive into it (#4499).
      backgroundAdoptSendGateRef.current = false;

      setLoading(true);

      // Hoisted so the catch can read the adapter's post-mortem connect
      // diagnostics (which services the board exposed) for a service_missing
      // report (#3480); `adapter` itself is block-scoped to the try.
      let connectAdapter: BluetoothAdapter | null = null;
      const connectionAttemptId = createBleEvidenceId();
      let attemptEvidence: BleConnectionEvidence | undefined;
      // The picker session this connect opened (an adapter opens at most one per
      // requestAndConnect), so the catch below can scope its cleanup to it.
      let connectPickerSessionId: number | null = null;
      const connectDevicePicker: DevicePickerFn = (subscribe, targetSearch) => {
        connectDiagnostic.step('picker-present');
        const pickerPromise = devicePicker(subscribe, targetSearch, () => connectAdapter?.getControllerEvidence?.());
        // The picker's executor ran synchronously, so the counter now holds its session.
        connectPickerSessionId ??= pickerSessionCounterRef.current;
        return pickerPromise;
      };
      // Set when Android answered "Don't allow" but will still show its dialog.
      // The alert that offers the retry waits for the `finally` below, so its
      // button can never land while connectInFlightRef still swallows connects.
      let offerPermissionRetry = false;

      try {
        // Bluetooth only: the Android 13+ notifications prompt waits until the
        // board is connected (below), so a first connect shows one system dialog
        // before the scan instead of two (#5654).
        connectDiagnostic.step('permission-request');
        const permissionStatus = await requestBleRuntimePermissionStatus();
        connectDiagnostic.step('permission-result', { permission: permissionStatus });
        if (permissionStatus === 'unsupported') {
          // Expo web in a browser with no Web Bluetooth. Not a denial: there is
          // nothing to allow, so no permission copy and no Permission Denied event.
          if (showBrowserBluetoothGuidance) await showBrowserBluetoothGuidance(boardName);
          else await alertBluetoothUnavailable({ reason: 'unsupported', boardName, t, tCommon });
          return false;
        }
        if (permissionStatus !== 'granted') {
          // The Alert is the only trace this path used to leave — an entire
          // class of "Bluetooth doesn't work" was invisible in telemetry.
          void describeBlePermissionDenial().then((denialContext) => {
            track(SHARED_EVENTS.BluetoothPermissionDenied, {
              ...denialContext,
              surface: 'connect',
              boardName,
              attempt: permissionAttempt,
              permission_status: permissionStatus,
            });
          });
          if (permissionStatus === 'blocked') {
            // Android stopped showing the dialog, so re-asking is a dead tap.
            await alertBluetoothUnavailable({ reason: 'unauthorized', boardName, t, tCommon });
          } else {
            offerPermissionRetry = true;
          }
          return false;
        }

        const adapter = createBluetoothAdapter(connectDevicePicker, scanFamilyForBoard(boardName), {
          ...adapterOptionsForBoard(boardName),
          onDiagnosticPhase: connectDiagnostic.step,
        });
        connectAdapter = adapter;

        connectDiagnostic.step('adapter-availability');
        const available = await adapter.isAvailable();
        if (!available) {
          // Blocked (iOS denial) and radio-off used to share "Bluetooth is off".
          if (showBrowserBluetoothGuidance) {
            await showBrowserBluetoothGuidance(boardName, { category: 'unavailable' });
          } else {
            await alertBluetoothUnavailable({ boardName, t, tCommon });
          }
          return false;
        }

        // Abort every in-flight or queued write from the previous connection
        // generation so nothing keeps writing on a potentially-disconnected
        // device, and unblock the write chain in case a write hung.
        writeAbortRef.current?.abort();
        writeAbortRef.current = null;
        writeChainRef.current = Promise.resolve();
        writeActivityStore?.reset();
        // Fresh connection generation — a stale dead-link streak must not carry over.
        moonboardWriteFailureStreakRef.current = 0;

        // Clean up any existing adapter. A live link replaced by a new connect
        // is a deliberate end of the old generation and keeps the old board's
        // snapshotted attribution.
        if (adapterRef.current) {
          const previousAdapter = adapterRef.current;
          const previousLifetime = activeConnectionLifetimeRef.current;
          if (previousLifetime?.adapter === previousAdapter) {
            consumeConnectionLifetime(previousAdapter, previousLifetime.generation, 'user', 'connection_replacement');
          }
          unsubDisconnectRef.current?.();
          unsubDisconnectRef.current = null;
          adapterRef.current = null;
          connectedConfigIdentityRef.current = null;
          configuredDeviceNameRef.current = undefined;
          configuredDeviceIdRef.current = undefined;
          hangUpKeepsBoardRef.current = null;
          try {
            await previousAdapter.disconnect();
          } catch {
            // The previous adapter may already be torn down — e.g. after a
            // write-failure disconnect (another device grabbed the board) the
            // link is dead, and disconnecting a dead handle can reject. We're
            // replacing it anyway, so swallow it rather than aborting the
            // reconnect with a spurious error.
          }
        }

        // Surface the scan on the session-recording timeline / PostHog. `reconnect`
        // distinguishes a deliberate same-board reconnect (lightbulb — by serial for
        // Aurora, by device id for MoonBoard) from a fresh picker-driven connect.
        capture(SHARED_EVENTS.BluetoothScanStarted, {
          bleEvidenceVersion: 1,
          bleConnectionAttemptId: connectionAttemptId,
          boardName,
          layoutId,
          sizeId,
          reconnect: !!reconnectSerial || !!reconnectDeviceId,
        });

        // Preparation forgets the old native pairing BEFORE staging the new
        // encoder. A cancelled picker or failed connect must leave nothing a
        // Live Activity bulb can reconnect under this configuration (#7122).
        // A preparation failure aborts the attempt instead of connecting with
        // the previous encoder still active.
        if (isNativeIosBleAdapter(adapter) && layoutId !== undefined && sizeId !== undefined) {
          await adapter.prepareBoardConnection({
            boardName,
            layoutId,
            sizeId,
            configKey: boardConfigKey(boardName, layoutId, sizeId, boardUuid),
            colorOverrides: sanitizedColorOverrides,
            numRows: moonboardNumRowsForNative(boardName, layoutId),
            lightAdjacentHolds: moonboardLightAdjacentHolds,
          });
        }

        connectDiagnostic.step('scan-and-connect');
        const connection = await adapter.requestAndConnect(reconnectSerial, reconnectDeviceId);
        attemptEvidence = connection.evidence ?? adapter.getControllerEvidence?.();
        apiLevelRef.current = parseApiLevel(connection.deviceName);
        configuredDeviceNameRef.current = connection.deviceName;
        configuredDeviceIdRef.current = connection.deviceId;

        const connectionGeneration = nextConnectionGenerationRef.current + 1;
        nextConnectionGenerationRef.current = connectionGeneration;
        adapterRef.current = adapter;
        // Assigned here, beside adapterRef, rather than after the initial send:
        // the physical link exists from this line on, and the config-switch effect
        // early-returns while this ref is null. Leaving it null across the awaited
        // initial write meant a board/layout/size/set change landing in that window
        // couldn't tear the (now-wrong) connection down. Both drop paths
        // (clearConnectionAfterDrop, teardownConnection) already clear it.
        const connectionConfig = { boardName: boardName ?? '', layoutId, sizeId, setIds, boardUuid };
        const connectionIdentity = connectionConfigIdentity(boardName, layoutId, sizeId, setIds, boardUuid);
        connectedConfigIdentityRef.current = connectionIdentity;
        unsubDisconnectRef.current = adapter.onDisconnect((info) => {
          handleDisconnection(adapter, connectionGeneration, info);
        });
        const connectionLifetime = beginConnectionLifetime(adapter, connectionGeneration, connectionIdentity);
        connectionLifetime.controllerEvidence = attemptEvidence;
        const connectionHandle = createConnectionHandle(
          adapter,
          connectionGeneration,
          connectionIdentity,
          connectionConfig,
          parseAnyBoardTypeFromDeviceName(connection.deviceName),
        );

        // Push board configuration into the native BoardBleManager so the
        // Dynamic Island widget intent path (next/prev tapped while the app
        // is backgrounded) can encode wall packets from queue items stored in
        // the App Group without going through JS. No-op on Android.
        if (
          isNativeIosBleAdapter(adapter) &&
          typeof adapter.configureBoard === 'function' &&
          layoutId !== undefined &&
          sizeId !== undefined
        ) {
          try {
            await adapter.configureBoard({
              boardName,
              layoutId,
              sizeId,
              configKey: boardConfigKey(boardName, layoutId, sizeId, boardUuid),
              deviceId: connection.deviceId,
              apiLevel: apiLevelRef.current,
              deviceName: connection.deviceName,
              colorOverrides: sanitizedColorOverrides,
              numRows: moonboardNumRowsForNative(boardName, layoutId),
              lightAdjacentHolds: moonboardLightAdjacentHolds,
              appActive: isAppActive(),
            });
          } catch (error) {
            console.warn('[BLE] Failed to push board configuration to native side:', error);
          }
        }

        // Fixture MoonBoards may carry a serial suffix; stock controllers
        // still reconnect by peripheral id. MoonBoard has no Aurora API level.
        let parsedSerial: string | null = null;
        if (connection.deviceName) {
          parsedSerial = parseSerialNumber(connection.deviceName) ?? null;
          if (parsedSerial && boardName && layoutId !== undefined && sizeId !== undefined && setIds) {
            recordBoardSerial({
              serialNumber: parsedSerial,
              boardName,
              layoutId,
              sizeId,
              setIds,
              ...(boardName === 'moonboard' ? {} : { apiLevel: apiLevelRef.current }),
              // A hidden board picked from a signed-out scan is geometry with
              // uuid ''. The backend's RecordBoardSerialInputSchema declares
              // `boardUuid: UUIDSchema.optional()`, so '' would fail the whole
              // mutation and the serial mapping would never save.
              boardUuid: boardUuid || undefined,
            });
          }
        }

        // Remember the board (keyed to the config it was paired against) so an
        // involuntary drop can be recovered by a one-tap reconnect. Aurora boards
        // reconnect by their parseable serial; a MoonBoard or a serial-less
        // Kilter-built box (`Kilter Board`) has none, so we remember its BLE
        // peripheral id and reconnect by matching that on the next scan.
        // Without a full config there is no usable key (the reconnect comparison
        // against currentConfigKey could never match).
        let rememberedConfigKey: string | null = null;
        let rememberedByDeviceId = false;
        if (
          !('persistConnection' in adapter && adapter.persistConnection === false) &&
          layoutId !== undefined &&
          sizeId !== undefined
        ) {
          const configKey = boardConfigKey(boardName, layoutId, sizeId, boardUuid);
          if (parsedSerial) {
            rememberConnectedBoard({ configKey, serial: parsedSerial });
            rememberedConfigKey = configKey;
          } else if (boardName === 'moonboard' || isSerialLessBoxOfBoard(connection.deviceName, boardName)) {
            rememberConnectedBoard({ configKey, deviceId: connection.deviceId });
            rememberedConfigKey = configKey;
            rememberedByDeviceId = true;
          }
        }
        // A hang-up keeps a remembered board for 10 minutes, but not one this
        // connect knew to be the wrong box: picked through the board-config
        // mismatch's "Connect anyway", or advertising another board type. The
        // climber hanging up on it needs the board list, not a silent reconnect.
        const wrongBoxConnect =
          (getConnectedViaMismatchOverride?.() ?? false) || advertisesAnotherBoard(connection.deviceName, boardName);
        hangUpKeepsBoardRef.current = wrongBoxConnect ? null : rememberedConfigKey;
        // Identity, not a reconnect target: the board picker's in-range rows
        // name this serial-less box as this board from now on, on this phone
        // (recognized-board-devices-store.ts). A wrong-box connect proves the
        // box is not this board, so a recognition saying it is goes instead.
        // Fire-and-forget; neither call rejects.
        if (wrongBoxConnect) {
          void forgetRecognizedBoardDevice(connection.deviceId, boardUuid);
        } else if (rememberedByDeviceId) {
          void rememberRecognizedBoardDevice(connection.deviceId, { uuid: boardUuid, boardType: boardName });
        }

        // Send initial frames if provided. `sendSource: 'connect'` makes the
        // resulting Climb Sent to Board Success/Failure/Skipped attributable to
        // this connect-time write instead of having to be inferred from a
        // millisecond gap against Bluetooth Connection Success.
        const connectionDiagnostics = (await adapter.getConnectionDiagnostics?.().catch(() => null)) ?? null;
        // The diagnostic read yields to disconnect/config-switch teardown too.
        // Never write or restore tags for a connection that ended during that await.
        if (adapterRef.current !== adapter) {
          connectInitialSendRef.current = null;
          connectDiagnostic.finish('cancelled');
          return false;
        }
        setBleDiagnosticsTags(connectionDiagnostics);
        connectDiagnostic.step('transport-ready', {
          mtu: connectionDiagnostics?.negotiatedMtu,
          chunkSize: connectionDiagnostics?.chunkSize,
          writeType: connectionDiagnostics?.chosenWriteType,
          supportsWriteWithResponse: connectionDiagnostics?.supportsWriteWithResponse,
          supportsWriteWithoutResponse: connectionDiagnostics?.supportsWriteWithoutResponse,
        });
        let initialSendResult: boolean | undefined;
        if (initialFrames) {
          connectDiagnostic.step('initial-write');
          initialSendResult = await sendFramesToBoard(initialFrames, mirrored, undefined, { sendSource: 'connect' });
        }

        // The initial write can kill the link it just rode in on: out of range
        // during the handshake, the box powered off, or a second phone stealing a
        // last-connection-wins board. Both teardown routes (sendFramesToBoard's
        // isDisconnectionError branch, and the adapter's own onDisconnect
        // subscription registered above) run clearConnectionAfterDrop, which nulls
        // adapterRef. Without this check connect() went on to setIsConnected(true)
        // over a null adapter: a lit lightbulb, every later send early-returning
        // with skipReason 'no_adapter', and onConnectSuccess claiming a board hold
        // in board presence that we cannot write to (#3875).
        //
        // A third, non-drop route reaches this bail: the config-switch effect
        // below. Its deps (boardName/layoutId/sizeId/setIds) are route-derived provider
        // state, so navigating to a different board while the awaited write is in
        // flight re-runs it, and — since connectedConfigIdentityRef is assigned when
        // the link opens rather than after this send — it tears the now-stale
        // connection down. Bailing is right (the adapter really is gone), but the
        // alert then reads "move closer" for what was a deliberate switch. Accepted:
        // the copy is mildly wrong on a path where the user has already navigated
        // away, and the alternative is streaming the new config's LED map to the old
        // wall. Revisit with a distinct reason if it shows up in support.
        //
        // The signal is adapter IDENTITY, not initialSendResult. Do not "simplify"
        // this to `if (initialSendResult === false)`:
        //   - false does NOT mean the link died. It is also returned for
        //     incompatible_climb, missing_mirror_data, missing_led_placements and
        //     every ordinary write rejection (write_failed, write_timeout,
        //     characteristic_unavailable). Failing the connect on those would
        //     strand a live adapter behind a dark bulb — the mirror-image bug.
        //   - false is NOT returned when the adapter's onDisconnect fires during
        //     the write: write() resolves, the send reports success, and the
        //     teardown has already happened. The boolean misses that case entirely.
        if (adapterRef.current !== adapter || activeConnectionLifetimeRef.current !== connectionLifetime) {
          // clearConnectionAfterDrop already flipped isConnected to false, aborted
          // this write generation, disposed the adapter and cleared the Sentry BLE
          // tags — including onConnectionChange?.(false) without a preceding true,
          // which no consumer reads today but a future one must tolerate.
          connectInitialSendRef.current = null;
          capture(SHARED_EVENTS.BluetoothConnectionFailed, {
            ...bleEvidenceProperties(attemptEvidence ?? connectAdapter?.getControllerEvidence?.()),
            bleConnectionAttemptId: connectionAttemptId,
            boardName,
            layoutId,
            sizeId,
            // Sits alongside the classifyBleFailure categories used by the catch
            // block below; this one is only reachable from the initial write.
            failureReason: 'dropped_after_connect',
          });
          if (showBrowserBluetoothGuidance) {
            await showBrowserBluetoothGuidance(boardName, { category: 'connect_failed', afterBoardSwitch });
          } else {
            Alert.alert(t('ble.connectionFailedTitle'), tCommon('bluetooth.connectFailed'));
          }
          return false;
        }

        // Seed the AutoSender's dedup with what was written so it doesn't
        // immediately repeat the identical frame (and its success haptic) when it
        // mounts on isConnected — but ONLY when the write actually landed. Seeding
        // after a failed write told the AutoSender the wall already showed this
        // climb, so it (a) skipped the write and left a connected board dark until
        // the climber navigated away and back, and (b) hit the byte-identical
        // branch that fires onWallConfirmed, reporting a lit climb to the party /
        // presence feed over a dark wall. Assigned on every exit path (including
        // the bail above), so a later native-connection adoption — which never
        // assigns this ref — can't inherit a stale seed either.
        //
        // Accepted cost: an incompatible initialFrames no longer suppresses the
        // AutoSender's own attempt, so the climber can see ble.errorIncompatible
        // twice. That is deliberate — suppressing the second alert also suppresses
        // the truthful "nothing is on the wall" state and puts a phantom
        // onWallConfirmed on the party feed. One extra alert beats telling the
        // crew a climb is lit when the wall is dark.
        connectInitialSendRef.current =
          initialFrames && initialSendResult === true
            ? { frames: initialFrames, mirrored: !!mirrored, colorSignature, encodingSignature }
            : null;

        connectionLifetime.setupComplete = true;
        setIsConnected(true);
        onConnectionChange?.(true);
        onConnectSuccess?.(parsedSerial, connectionHandle);
        // Android 13+ only, and not awaited: the board is connected, and the
        // dialog doesn't hold up the write that lights the climb (#5654).
        void requestOptionalNotificationPermission();
        // Connect-time BLE write diagnostics (iOS native adapter only; null on
        // Android/web and on binaries too old to report them). Set as global
        // Sentry tags so they ride any later write-stall report, and recorded on
        // the success event so PostHog can correlate the chosen write type with
        // send failures (#3181 follow-up).
        // Never let a diagnostics fetch failure skip the success analytics below
        // (getNativeBleConnectedDevice already swallows native errors → null, but
        // be explicit so analytics parity can't regress).
        const nativeConnectionDiagnostics = await getNativeBleConnectedDevice().catch(() => null);
        // A disconnect or deliberate replacement can win while diagnostics are
        // pending. Do not restore its tags or report success for a dead generation.
        if (adapterRef.current !== adapter || activeConnectionLifetimeRef.current !== connectionLifetime) {
          return false;
        }
        if (
          nativeConnectionDiagnostics?.deviceId === connection.deviceId &&
          nativeConnectionDiagnostics.controllerEvidence?.deviceId === connection.deviceId
        ) {
          const nativeEvidence = nativeControllerEvidence(
            connection.deviceId,
            nativeConnectionDiagnostics.controllerEvidence,
          );
          // The generation-checked native record adds discovery diagnostics;
          // the selected scan remains the immutable record of this attempt.
          attemptEvidence = { ...nativeEvidence, scan: attemptEvidence?.scan ?? nativeEvidence.scan };
          connectionLifetime.controllerEvidence = attemptEvidence;
        }
        setBleDiagnosticsTags(nativeConnectionDiagnostics ?? connectionDiagnostics);
        // Reuse transport diagnostics captured before the initial write. Android
        // gets these from its adapter; native iOS supplies its actual transport.
        connectDiagnostic.step('connected', {
          mtu: connectionDiagnostics?.negotiatedMtu,
          chunkSize: connectionDiagnostics?.chunkSize,
          writeType: connectionDiagnostics?.chosenWriteType,
          supportsWriteWithResponse: connectionDiagnostics?.supportsWriteWithResponse,
          supportsWriteWithoutResponse: connectionDiagnostics?.supportsWriteWithoutResponse,
        });
        // apiLevel is the level parseApiLevel actually picked; deviceNamePresent
        // records whether an advertised name was even available. parseApiLevel
        // silently defaults to v2 when the name is missing/unparseable, and v2
        // encoding drops LED positions > 1023 — so a v3 board connecting with no
        // advertised name would light only part of the wall. These two props let
        // us see in PostHog whether that fallback ever fires in the wild.
        capture(SHARED_EVENTS.BluetoothConnectionSuccess, {
          ...bleEvidenceProperties(attemptEvidence ?? connectAdapter?.getControllerEvidence?.()),
          bleConnectionAttemptId: connectionAttemptId,
          boardName,
          layoutId,
          sizeId,
          apiLevel: apiLevelRef.current,
          deviceNamePresent: !!connection.deviceName,
          boardId: analyticsBoardIdRef.current ?? undefined,
          connectedViaMismatchOverride: getConnectedViaMismatchOverride?.() ?? false,
          retrySucceeded: connection.retrySucceeded === true,
          // Denominator for retrySucceeded: 0 = never reached the GATT connect,
          // 1 = one attempt, 2 = the Android retry ran. Key is dropped on native
          // iOS and web, whose adapters don't count attempts.
          connectAttempts: connectAdapter?.getLastConnectAttemptCount?.(),
          ...connectRetryProperties(connectAdapter),
          afterBoardSwitch,
          bleChosenWriteType: connectionDiagnostics?.chosenWriteType,
          bleSupportsWithoutResponse: connectionDiagnostics?.supportsWriteWithoutResponse,
          bleCharProperties: connectionDiagnostics?.characteristicProperties,
          // Negotiated write lengths too, so a future MTU-related stall (vs a
          // write-type one) is visible in PostHog (see #3230).
          bleMaxWriteWithResponse: connectionDiagnostics?.maxWriteWithResponse,
          bleMaxWriteWithoutResponse: connectionDiagnostics?.maxWriteWithoutResponse,
          // Advertisement recon (parsed nowhere yet): newer bare-name boxes may
          // carry their serial / LED generation here instead of in the name.
          // Captured so we can find the layout across the fleet, then teach
          // parseSerialNumber/parseApiLevel to read it. Absent → fields dropped.
          bleManufacturerData: connection.manufacturerData ?? undefined,
          bleManufacturerCompanyId: manufacturerCompanyId(connection.manufacturerData),
          bleServiceData: connection.serviceData ? JSON.stringify(connection.serviceData) : undefined,
        });
        connectDiagnostic.finish('success', { degraded: initialSendResult === false });
        return true;
      } catch (error) {
        // Classify once, up front: it decides both whether this reaches error
        // tracking and the user copy below. A user dismissing the device picker
        // ('user_cancelled') isn't a failure — don't log it as one or report it.
        // Board/radio problems and blocked browser access are environmental,
        // not app bugs, so they go in as warnings. Genuine
        // faults (unavailable / service_missing / unknown) stay at error level.
        const failureCategory = classifyBleFailure(error);
        connectDiagnostic.finish(failureCategory === 'user_cancelled' ? 'cancelled' : 'failure', {
          ...diagnosticErrorAttributes(error),
          failureCategory,
        });
        const reportLevel = bleConnectReportLevel(failureCategory);
        if (reportLevel === null) {
          console.warn('Bluetooth device selection cancelled by user');
        } else {
          console.error('Error connecting to Bluetooth:', error);
          // For service_missing, tag the report with the services the board
          // actually exposed so the next occurrence is diagnosable: empty means
          // nothing was discovered (stale iOS GATT cache or a decoy peripheral),
          // unfamiliar UUIDs point at an unhandled controller generation (#3480).
          let discoveredServicesTag: string | undefined;
          if (failureCategory === 'service_missing') {
            const connectDiagnostics = await connectAdapter?.getLastConnectDiagnostics?.().catch(() => null);
            const discoveredServices = connectDiagnostics?.discoveredServices;
            if (discoveredServices) {
              discoveredServicesTag = discoveredServices.length > 0 ? discoveredServices.join(',') : 'none';
            }
          }
          reportHandledError(error, {
            level: reportLevel,
            tags: {
              source: 'ble-connect',
              failure_category: failureCategory,
              ...(discoveredServicesTag ? { ble_discovered_services: discoveredServicesTag } : {}),
            },
          });
        }
        setIsConnected(false);

        // Dismiss the picker sheet if it's still showing. When the scan fails
        // while the picker is open (a scan error, Bluetooth switched off), the
        // adapter rejects the selection promise without settling the picker's
        // own promise — so the sheet (and its spinner) would otherwise stay
        // mounted until the user swipes it away. A scan that simply ends empty
        // doesn't come through here: the picker stays up with its empty state
        // and Scan again (#5654). Settle the dangling picker promise (matching
        // the unmount cleanup) so it can't leak. Idempotent: the picker may
        // already be settled, or already closing after an auto-select (#5658).
        // The sheet leaves by dismissal, not by unmounting, because a scan error
        // can land while it is still presenting; the host clears the state once
        // the dismissal settles.
        // Scoped to the picker session THIS connect opened: a stale connect's
        // failure must never settle or close a newer picker. connectInFlightRef
        // keeps connects from overlapping today; this keeps it true without it.
        if (connectPickerSessionId !== null) {
          const ownPickerSessionId = connectPickerSessionId;
          if (pickerRejectRef.current?.sessionId === ownPickerSessionId) {
            pickerRejectRef.current.reject(new Error('Connection failed'));
            pickerRejectRef.current = null;
          }
          setPickerState((prev) => (prev && prev.sessionId === ownPickerSessionId ? { ...prev, closing: true } : prev));
        }

        // failureCategory (classified above) maps to actionable user copy via the
        // shared, deliberately-tight predicate. A previous bare `/cancel/i` regex
        // here also matched CoreBluetooth's "operation cancelled" / ble-plx's
        // "Operation was cancelled", so those real failures showed nothing — the
        // connect just looked like a dead tap. Only an explicit user-cancel stays
        // silent now. Literal-key switch (the i18n linter forbids `t(variable)`).
        // A connect that followed a board switch says so: the climber is now on
        // another board than the one they tapped from, and "move closer" alone
        // reads as if the old board had failed.
        // A dismissed picker gets its own event rather than being counted as a
        // connect failure (#3088) — it used to be 2,478 of 3,467 'Bluetooth
        // Connection Failed' events, so the reported failure rate read 15.5%
        // against a real 5.0%. Branch on `failureCategory`, matching the alert
        // switch above; deliberately NOT on `reportLevel === null`, since that
        // knob governs error tracking, not analytics. No failureReason and no
        // ble-plx codes here: a dismissal has neither.
        // Known fidelity gap: the unmount cleanup also rejects the picker with
        // 'Device selection cancelled' (to keep the alert suppressed), so a
        // provider teardown mid-picker lands here too. That's app teardown, not
        // a dismissal. #3088 tracks distinguishing these sources before using
        // this event as a metric of deliberate user dismissals.
        if (failureCategory === 'user_cancelled') {
          capture(SHARED_EVENTS.BluetoothConnectionCancelled, {
            ...bleEvidenceProperties(attemptEvidence ?? connectAdapter?.getControllerEvidence?.()),
            bleConnectionAttemptId: connectionAttemptId,
            boardName,
            layoutId,
            sizeId,
          });
        } else {
          capture(SHARED_EVENTS.BluetoothConnectionFailed, {
            ...bleEvidenceProperties(attemptEvidence ?? connectAdapter?.getControllerEvidence?.()),
            bleConnectionAttemptId: connectionAttemptId,
            boardName,
            layoutId,
            sizeId,
            failureReason: failureCategory === 'unknown' ? classifyBleFailureReason(error) : failureCategory,
            // 0 = never reached the GATT connect (board not found, scan error),
            // 1 = one attempt, 2 = the Android retry ran. Key is dropped on
            // native iOS and web.
            connectAttempts: connectAdapter?.getLastConnectAttemptCount?.(),
            // 2 alone does NOT mean the retry lost: a recovered GATT connect can
            // still fail at MTU negotiation or service discovery, and that lands
            // here too. `retrySucceeded: true` on a failure event is exactly that
            // case — the retry saved the connect, something later broke it — so
            // the retry hit rate is `retrySucceeded` over `connectAttempts = 2`
            // across BOTH events, not success events over attempts = 2.
            retrySucceeded: connectAdapter?.getLastConnectRetrySucceeded?.(),
            ...connectRetryProperties(connectAdapter),
            afterBoardSwitch,
            // Raw ble-plx codes (Android) so the real connect-failure cause and the
            // low-level GATT status are visible for re-measurement (#3608). Empty on
            // web / native iOS.
            ...blePlxErrorCodes(error),
          });
        }

        // Record the failure before awaiting the dialog: restarting Brave from
        // its instructions must not lose the connection-failure event.
        if (showBrowserBluetoothGuidance && failureCategory !== 'user_cancelled') {
          await showBrowserBluetoothGuidance(boardName, { category: failureCategory, afterBoardSwitch });
        } else {
          switch (failureCategory) {
            case 'user_cancelled':
              break;
            case 'permission_denied':
              await alertBluetoothUnavailable({ reason: 'unauthorized', boardName, t, tCommon });
              break;
            case 'unavailable':
              await alertBluetoothUnavailable({ boardName, t, tCommon });
              break;
            case 'board_not_found':
              Alert.alert(t('ble.connectionFailedTitle'), tCommon('bluetooth.boardNotFound'));
              break;
            case 'service_missing':
              Alert.alert(t('ble.connectionFailedTitle'), tCommon('bluetooth.serviceMissing'));
              break;
            case 'connect_failed':
              Alert.alert(
                t('ble.connectionFailedTitle'),
                afterBoardSwitch ? tCommon('bluetooth.boardSwitchConnectFailed') : tCommon('bluetooth.connectFailed'),
              );
              break;
            default:
              Alert.alert(
                t('ble.connectionFailedTitle'),
                afterBoardSwitch ? tCommon('bluetooth.boardSwitchConnectFailed') : tCommon('bluetooth.unknownError'),
              );
          }
        }
      } finally {
        connectDiagnostic.finish('failure', { failureCategory: 'incomplete-connect' });
        if (connectDiagnosticRef.current === connectDiagnostic) connectDiagnosticRef.current = null;
        connectInFlightRef.current = false;
        setLoading(false);
        if (offerPermissionRetry) {
          // Android shows its dialog again for a plain "Don't allow", so the
          // retry is a real second ask rather than a dead end (#6003). A second
          // refusal comes back as 'blocked' on the tap after it and gets the
          // Open Settings alert above.
          const deniedConfigIdentity = connectionConfigIdentity(boardName, layoutId, sizeId, setIds, boardUuid);
          alertBluetoothPermissionDenied({
            t,
            onRetry: () => {
              const retryConnect = connectRef.current;
              if (!retryConnect || activeConfigIdentityRef.current !== deniedConfigIdentity) return;
              // A link came up behind the alert (another connect, or a grant in
              // Settings followed by native adoption). Connecting again would
              // drop it and re-scan.
              if (adapterRef.current) return;
              nextPermissionAttemptRef.current = permissionAttempt + 1;
              void retryConnect(initialFrames, mirrored, targetSerial, targetDeviceId, { afterBoardSwitch });
            },
          });
        }
      }

      return false;
    },
    [
      handleDisconnection,
      beginConnectionLifetime,
      consumeConnectionLifetime,
      createConnectionHandle,
      boardName,
      layoutId,
      sizeId,
      setIds,
      boardUuid,
      onConnectionChange,
      onConnectSuccess,
      getConnectedViaMismatchOverride,
      rememberConnectedBoard,
      expireRememberedBoards,
      sendFramesToBoard,
      sanitizedColorOverrides,
      moonboardLightAdjacentHolds,
      colorSignature,
      encodingSignature,
      writeActivityStore,
      devicePicker,
      showBrowserBluetoothGuidance,
      t,
      tCommon,
    ],
  );

  // Keep the permission-denied alert's "Try again" pointed at the current
  // connect, and at nothing once this hook is gone.
  useEffect(() => {
    connectRef.current = connect;
    return () => {
      connectRef.current = null;
    };
  }, [connect]);

  const teardownConnection = useCallback(
    async (
      disconnectTrigger: Exclude<BleDisconnectTrigger, 'link_drop'>,
      { keepBoard = false }: { keepBoard?: boolean } = {},
    ) => {
      // Suppress native-connection adoption until the next deliberate connect:
      // the native disconnect below is async, so a backgrounding/foregrounding
      // app could otherwise see getConnectedDevice still report the device this
      // teardown is closing and silently re-adopt it.
      adoptionSuppressedRef.current = true;
      keptBoardReleaseSettledRef.current = false;
      nativeReconciliationGenerationRef.current += 1;
      const teardownGeneration = nativeReconciliationGenerationRef.current;
      backgroundAdoptSendGateRef.current = false;
      unsubDisconnectRef.current?.();
      unsubDisconnectRef.current = null;
      const adapter = adapterRef.current;
      const lifetime = activeConnectionLifetimeRef.current;
      if (adapter && lifetime?.adapter === adapter) {
        consumeConnectionLifetime(adapter, lifetime.generation, 'user', disconnectTrigger);
      }
      adapterRef.current = null;
      configuredDeviceNameRef.current = undefined;
      configuredDeviceIdRef.current = undefined;
      connectedConfigIdentityRef.current = null;
      hangUpKeepsBoardRef.current = null;
      // Same reason as clearConnectionAfterDrop: a seed set by this generation
      // must never be consumed by the next one's first drain.
      connectInitialSendRef.current = null;
      // Cancel every in-flight and queued write of this connection generation,
      // and unblock the write chain for the next connect.
      writeAbortRef.current?.abort();
      writeAbortRef.current = null;
      writeChainRef.current = Promise.resolve();
      writeActivityStore?.reset();
      setIsConnected(false);
      onConnectionChange?.(false);
      clearBleDiagnosticsTags();
      // A release that keeps the board remembered (a hang-up, or freeing the
      // board as a drive ends) keeps its native pairing too; every other
      // teardown forgets it natively.
      await adapter?.disconnect({ keepBoard });
      if (
        keepBoard &&
        adoptionSuppressedRef.current &&
        nativeReconciliationGenerationRef.current === teardownGeneration
      ) {
        keptBoardReleaseSettledRef.current = true;
      }
    },
    [consumeConnectionLifetime, onConnectionChange, writeActivityStore],
  );

  const disconnect = useCallback(
    async (reason: BluetoothDisconnectReason = 'user') => {
      // Disconnect Bluetooth when driving ends keeps the remembered handle with
      // no limit, so the next Put on board silently reconnects to the same board.
      if (reason === 'driving_ended') {
        await teardownConnection('driving_ended', { keepBoard: true });
        return;
      }
      // A hang-up frees the board for the next climber but keeps it
      // remembered for HANG_UP_REMEMBER_MS, natively too: a mistaken tap on a
      // lit bulb (there is no confirm and no Undo) reconnects with one more
      // tap, not the board list. The stamp runs out on its own
      // (expireRememberedBoards). A wrong-box connect, a connection nothing
      // was remembered for, or a Disconnect with no link held forgets at once,
      // persisted copy and native pairing included, so the next launch doesn't
      // resurrect it. (The provider coalesces racing Disconnects, so a second
      // one never forgets what the first kept.)
      const keptConfigKey = hangUpKeepsBoardRef.current;
      const remembered = lastConnectedBoardRef.current;
      if (adapterRef.current && keptConfigKey !== null && remembered?.configKey === keptConfigKey) {
        rememberConnectedBoard({ ...remembered, forgetAfter: Date.now() + HANG_UP_REMEMBER_MS });
        await teardownConnection('explicit_user', { keepBoard: true });
        return;
      }
      forgetConnectedBoard();
      await teardownConnection('explicit_user');
    },
    [forgetConnectedBoard, rememberConnectedBoard, teardownConnection],
  );

  // If the active board changes while a connection is live, tear it down.
  // BluetoothProvider is mounted once globally; without this a board/layout/size/set
  // switch would keep the old physical link but encode sends with the NEW
  // config's LED placement map — wrong-format packets streamed to the OLD wall.
  // A uuid-only change (two identically-configured walls at one gym) encodes
  // fine but still streams to the wrong wall, so it tears down here too.
  useEffect(() => {
    const connectedIdentity = connectedConfigIdentityRef.current;
    if (!adapterRef.current || !connectedIdentity) return;
    const activeIdentity = connectionConfigIdentity(boardName, layoutId, sizeId, setIds, boardUuid);
    if (activeIdentity === connectedIdentity) return;
    // teardownConnection sets adoptionSuppressedRef on purpose: named adoption
    // checks type and known serials, but cannot identify native's current layout.
    // A same-controller layout switch (kilter/8/17 -> kilter/8/25) could still
    // race the async disconnect and re-adopt the old config. A deliberate connect re-arms
    // adoption. lastConnectedBoard is PRESERVED so switching back offers a silent
    // reconnect (reconnectSerialForCurrentBoard self-guards on configKey).
    void teardownConnection('config_switch').catch(() => {});
    // isConnected is a dep so a config switch that lands while a connect is
    // still in flight (adapterRef not yet set when this effect last ran) is
    // re-checked the moment the connect completes and flips isConnected.
    // clearConnectionAfterDrop can also race here: if a native drop already
    // nulled adapterRef.current the early-return above prevents a double
    // teardown, which is intentional.
  }, [boardName, layoutId, sizeId, setIds, boardUuid, isConnected, teardownConnection]);

  // iOS-only: adopt a connection the native BoardBleManager established
  // outside JS — the Dynamic Island lightbulb's reconnect-by-last-known-board,
  // or CoreBluetooth state restoration after a relaunch. Without this the wall
  // re-lights (native drives it) but the in-app lightbulb stays dark and climb
  // navigation stops pushing until the user taps it again. Listens for the
  // bridged `connected` event and re-checks on foreground (events fired while
  // JS was suspended are missed). No-op on Android and on binaries older than
  // the `getConnectedDevice` surface.
  useEffect(() => {
    // A board this binary's native code can't drive never rides the native
    // adapter, so there is no native connection to adopt — and no point
    // building a throwaway adapter just to learn that from
    // isNativeIosBleAdapter below. Two gates: the static product capability,
    // and the running binary's actual encoder support (an OTA'd JS can be
    // newer than the installed Swift — see nativeBleSupportsBoard).
    if (!getBoardCapabilities(boardName).nativeBoardControl || !nativeBleSupportsBoard(boardName)) return;
    if (!lastConnectedBoardHydrated) return;
    let cancelled = false;
    const supportsPreparedConnections = nativeBleSupportsPreparedConnections();
    // A native connect the Live Activity bulb made after a settled release that
    // kept the board (a hang-up, or a driving-ends release): the one connection
    // adoption takes back despite a deliberate teardown.
    const adoptsBulbReconnect = (connectOrigin: string | undefined) =>
      keptBoardReleaseSettledRef.current && connectOrigin === 'liveActivityIntent';
    const adopt = (
      deviceId: string,
      rawDeviceName?: string,
      nativeConfigKey?: string,
      connectOrigin?: string,
      nativeRecord?: NativeBleConnectedDevice,
    ) => {
      if (cancelled) return;
      // The bridge sends '' for a missing name — normalise so name parsing
      // (board type, serial, API level) sees undefined instead.
      const deviceName = rawDeviceName || undefined;
      // JS already has (or is establishing) its own adapter — nothing to adopt.
      if (adapterRef.current || connectInFlightRef.current) return;
      // The user explicitly disconnected; don't re-adopt the connection the
      // (possibly still in-flight) native disconnect is tearing down. After a
      // settled release that kept the board, the Live Activity bulb's own
      // reconnect is the climber taking the board back, so that one is adopted.
      if (adoptionSuppressedRef.current && !adoptsBulbReconnect(connectOrigin)) return;
      // A hang-up's 10 minutes ran out while JS slept. Native has no clock for
      // them, so the Lock Screen went on offering "Tap to reconnect". The
      // bulb's reconnect of that board is the climber taking it back (owner's
      // call, 2026-11-02): it is remembered again and adopted below, which
      // clears the stamp. Any other link is not: JS has forgotten that board,
      // so native forgets it too (which drops the link) and nothing is
      // adopted. JS memory may have let the board go already, while native's
      // answer to the expiry is still on its way (expiringKeptBoardRef).
      const lastRemembered = lastConnectedBoardRef.current;
      const lastExpired = lastRemembered !== null && isRememberedBoardExpired(lastRemembered, Date.now());
      const expiredBoard = lastExpired ? lastRemembered : expiringKeptBoardRef.current;
      if (expiredBoard) {
        if (!isLockScreenTakeBack(connectOrigin, nativeConfigKey, expiredBoard)) {
          if (lastExpired) expireRememberedBoards(Date.now(), { askNative: false });
          else forgetNativeBoardWhileIdle();
          return;
        }
        rememberConnectedBoard({ ...expiredBoard, forgetAfter: Date.now() + HANG_UP_REMEMBER_MS });
      }
      if (!boardName || layoutId === undefined || sizeId === undefined) return;
      // Only adopt a device positively identified as the active config's board
      // type, or a nameless native reconnect for the exact config we most
      // recently paired. The latter covers CoreBluetooth retrieval/state
      // restoration paths that can become write-ready without a fresh
      // advertisement name.
      const adoptedBoardType = parseAnyBoardTypeFromDeviceName(deviceName);
      const currentConfigKey = boardConfigKey(boardName, layoutId, sizeId, boardUuid);
      // The native pairing is authoritative on newer binaries, including when
      // both boards share a brand and neither has a known advertised serial.
      if (supportsPreparedConnections && nativeConfigKey !== currentConfigKey) return;
      const currentConnectionConfig = { boardName, layoutId, sizeId, setIds, boardUuid };
      const currentConnectionIdentity = connectionConfigIdentity(boardName, layoutId, sizeId, setIds, boardUuid);
      const rememberedBoard = lastConnectedBoardRef.current;
      const rememberedForCurrentConfig = rememberedBoard?.configKey === currentConfigKey ? rememberedBoard : null;
      const serial = deviceName
        ? (parseSerialNumber(deviceName) ?? null)
        : (rememberedForCurrentConfig?.serial ?? null);
      // A named native restore can belong to the identical wall next door. Both
      // independent known identities must agree before creating an adapter or
      // mutating native configuration, callbacks, lifetimes, or persisted memory.
      if (
        deviceName &&
        serial &&
        ((rememberedForCurrentConfig?.serial && rememberedForCurrentConfig.serial !== serial) ||
          (boardSerialNumber && boardSerialNumber !== serial))
      ) {
        return;
      }
      const canAdoptNamelessRememberedBoard =
        !adoptedBoardType && (rememberedForCurrentConfig !== null || supportsPreparedConnections);
      if (
        (!adoptedBoardType && !canAdoptNamelessRememberedBoard) ||
        (adoptedBoardType && adoptedBoardType !== boardName)
      ) {
        return;
      }

      const adapter: BluetoothAdapter = createBluetoothAdapter(
        (subscribe, targetSearch) => devicePicker(subscribe, targetSearch, () => adapter.getControllerEvidence?.()),
        scanFamilyForBoard(boardName),
        adapterOptionsForBoard(boardName),
      );
      if (!isNativeIosBleAdapter(adapter) || typeof adapter.configureBoard !== 'function') return;
      // Arm the JS re-light gate before anything can flip `isConnected`: an
      // adopt that happens while the app is off screen is a wake nobody asked
      // for until native's verdict says otherwise (#4499).
      const adoptedOffScreen = !isAppActive();
      backgroundAdoptSendGateRef.current = adoptedOffScreen;
      adapter.adoptConnection(deviceId);
      apiLevelRef.current = parseApiLevel(deviceName);
      configuredDeviceNameRef.current = deviceName;
      configuredDeviceIdRef.current = deviceId;
      const connectionGeneration = nextConnectionGenerationRef.current + 1;
      nextConnectionGenerationRef.current = connectionGeneration;
      adapterRef.current = adapter;
      // This phone holds a link JS owns again, as after a connect.
      adoptionSuppressedRef.current = false;
      keptBoardReleaseSettledRef.current = false;
      connectedConfigIdentityRef.current = currentConnectionIdentity;
      unsubDisconnectRef.current = adapter.onDisconnect((info) => {
        handleDisconnection(adapter, connectionGeneration, info);
      });
      const connectionLifetime = beginConnectionLifetime(adapter, connectionGeneration, currentConnectionIdentity);
      connectionLifetime.controllerEvidence = nativeControllerEvidence(deviceId, nativeRecord?.controllerEvidence);
      const connectionHandle = createConnectionHandle(
        adapter,
        connectionGeneration,
        currentConnectionIdentity,
        currentConnectionConfig,
        parseAnyBoardTypeFromDeviceName(deviceName),
      );
      void adapter
        .configureBoard({
          boardName,
          layoutId,
          sizeId,
          configKey: currentConfigKey,
          deviceId,
          apiLevel: apiLevelRef.current,
          deviceName,
          colorOverrides: sanitizedColorOverrides,
          numRows: moonboardNumRowsForNative(boardName, layoutId),
          lightAdjacentHolds: moonboardLightAdjacentHolds,
          appActive: isAppActive(),
        })
        .catch(() => {});

      // A box with no serial (a MoonBoard, or a Kilter-built box named for this
      // board) is remembered by its peripheral id. A nameless restore is that
      // box only when its id is the one remembered for this config.
      const rememberDeviceId =
        boardName === 'moonboard' ||
        (deviceName
          ? isSerialLessBoxOfBoard(deviceName, boardName)
          : rememberedForCurrentConfig?.deviceId === deviceId);
      if (serial) {
        rememberConnectedBoard({ configKey: currentConfigKey, serial });
      } else if (rememberDeviceId) {
        rememberConnectedBoard({ configKey: currentConfigKey, deviceId });
        // Same identity as a connect records (see connect()); fire-and-forget.
        void rememberRecognizedBoardDevice(deviceId, { uuid: boardUuid, boardType: boardName });
      }
      // Adoption only takes a box named for this board (or the one paired for
      // it), so a hang-up keeps whatever was just remembered.
      hangUpKeepsBoardRef.current = serial || rememberDeviceId ? currentConfigKey : null;
      connectionLifetime.setupComplete = true;
      setIsConnected(true);
      onConnectionChange?.(true);
      onConnectSuccess?.(serial, connectionHandle);
      // Surface this adopted connection's write diagnostics to Sentry too
      // (widget reconnect / state restoration paths, not just JS connect).
      // Fire-and-forget; a native rejection is intentionally ignored.
      void getNativeBleConnectedDevice()
        .then((device) => {
          setBleDiagnosticsTags(device);
          if (!adoptedOffScreen) return;
          // Native authorised this connection's implicit re-light (lightbulb
          // reconnect, write-stall recovery), so the auto-sender may drive the
          // wall even though we adopted off screen. `undefined` is an older
          // binary with no verdict to report: stay armed, fail closed.
          //
          // The release is asynchronous and can land after the auto-sender's
          // first drain. That is safe by construction: arming happens
          // synchronously above, before `setIsConnected`, so the gate can only
          // ever fail closed. On an authorised link the cost is at most one
          // skipped JS write, and native already re-lit the wall itself at its
          // own success point — every later write (a party peer's climb change)
          // sees the released gate.
          if (device?.implicitRelightSuppressed === false) {
            backgroundAdoptSendGateRef.current = false;
            return;
          }
          track(SHARED_EVENTS.BleImplicitRelightSuppressed, {
            surface: 'native_connect',
            connectOrigin: device?.connectOrigin || undefined,
            boardName,
            layoutId,
            sizeId,
          });
        })
        .catch(() => {});
    };

    const checkNativeConnection = () => {
      // A query begun during permission/availability awaits could capture the
      // old pairing before preparation, then resolve after this attempt fails.
      if (cancelled || connectInFlightRef.current) return;
      if (adoptionSuppressedRef.current && !keptBoardReleaseSettledRef.current) return;
      const reconciliationGeneration = nativeReconciliationGenerationRef.current;
      void getNativeBleConnectedDevice().then((device) => {
        if (cancelled || reconciliationGeneration !== nativeReconciliationGenerationRef.current) return;
        if (device) adopt(device.deviceId, device.name, device.configKey, device.connectOrigin, device);
      });
    };
    const connectedSubscription = subscribeNativeBleConnected((payload) => {
      if (cancelled) return;
      // Expo buffers events across JS suspension. The event can describe a
      // pairing invalidated since it fired, so reconcile current native state.
      if (supportsPreparedConnections) checkNativeConnection();
      else adopt(payload.deviceId, payload.deviceName);
    });
    // null = platform/binary without the adoption surface — nothing to do.
    if (!connectedSubscription) return;

    checkNativeConnection();
    recheckNativeConnectionRef.current = checkNativeConnection;
    const appStateSubscription = AppState.addEventListener('change', (appState) => {
      if (appState === 'active') checkNativeConnection();
    });

    return () => {
      cancelled = true;
      if (recheckNativeConnectionRef.current === checkNativeConnection) recheckNativeConnectionRef.current = null;
      connectedSubscription.remove();
      appStateSubscription.remove();
    };
  }, [
    boardName,
    beginConnectionLifetime,
    createConnectionHandle,
    layoutId,
    sizeId,
    setIds,
    boardUuid,
    boardSerialNumber,
    lastConnectedBoardHydrated,
    devicePicker,
    expireRememberedBoards,
    forgetNativeBoardWhileIdle,
    handleDisconnection,
    onConnectionChange,
    onConnectSuccess,
    rememberConnectedBoard,
    sanitizedColorOverrides,
    moonboardLightAdjacentHolds,
  ]);

  useEffect(() => {
    const adapter = adapterRef.current;
    if (!adapter || !isNativeIosBleAdapter(adapter) || typeof adapter.configureBoard !== 'function' || !isConnected) {
      return;
    }
    if (!boardName || layoutId === undefined || sizeId === undefined) return;
    void adapter
      .configureBoard({
        boardName,
        layoutId,
        sizeId,
        configKey: boardConfigKey(boardName, layoutId, sizeId, boardUuid),
        deviceId: configuredDeviceIdRef.current,
        apiLevel: apiLevelRef.current,
        deviceName: configuredDeviceNameRef.current,
        colorOverrides: sanitizedColorOverrides,
        numRows: moonboardNumRowsForNative(boardName, layoutId),
        lightAdjacentHolds: moonboardLightAdjacentHolds,
        appActive: isAppActive(),
      })
      .catch(() => {});
  }, [boardName, layoutId, sizeId, boardUuid, isConnected, sanitizedColorOverrides, moonboardLightAdjacentHolds]);

  // Serial to silently reconnect to for the board currently in view, or null
  // when nothing is remembered or the user switched boards (in which case the
  // caller opens the device picker instead).
  //
  // Deliberately keyed on board+layout+size only — NOT set_ids, which the tracked
  // connection identity above does include. Reconnect targeting identifies the
  // same physical controller and the LED placement map keys on layout+size; the
  // lifetime still ends on a set-only route switch so attribution cannot bleed.
  const currentConfigKey =
    boardName && layoutId !== undefined && sizeId !== undefined
      ? boardConfigKey(boardName, layoutId, sizeId, boardUuid)
      : null;
  // The remembered board only counts while the route still points at the same
  // config; a stored handle for a different board is never offered as a target.
  // The last board held wins; otherwise this board's own handle from an earlier
  // visit (#7076), so a walk back to it at a gym reconnects. A hang-up's handle
  // leaves the state when its stamp runs out (the expiry effect below); a tap
  // in between is caught by connect()'s own expiry check.
  const rememberedForCurrentBoard =
    lastConnectedBoard && currentConfigKey && lastConnectedBoard.configKey === currentConfigKey
      ? lastConnectedBoard
      : findKnownBoardDevice(knownBoardDevices, currentConfigKey);
  // Aurora reconnects by serial; a box with no serial (MoonBoard, Kilter-built)
  // reconnects by BLE device id. The lightbulb passes whichever is set so the
  // tap reconnects to the same board (the picker shows "searching" meanwhile)
  // instead of the board list.
  const reconnectSerialForCurrentBoard = rememberedForCurrentBoard?.serial ?? null;
  const reconnectDeviceIdForCurrentBoard = rememberedForCurrentBoard?.deviceId ?? null;

  // A hang-up keeps the iOS native pairing so the Live Activity bulb can take
  // the board back, but only while the route still shows that board, the same
  // rule as the JS memory above. Native keeps that board's LED map, and on a
  // bulb reconnect it lights the queue's current climb, which says nothing
  // about its board. Once the route shows another board, that tap would light
  // the old wall with this board's climbs (#7122), so native forgets the
  // pairing on the switch. The JS handle keeps its stamp: walking back within
  // the 10 minutes still reconnects silently from the app. Disconnect
  // Bluetooth when driving ends and a link drop keep the pairing across a
  // switch; that gap stays with #7122. A switch that lands while a connect runs
  // is skipped (forgetNativeBoardWhileIdle), so `loading` and `isConnected`
  // re-run this once it settles: a connect that fails before its preparation
  // (Bluetooth off, permission denied) leaves the old pairing in place.
  useEffect(() => {
    const kept = lastConnectedBoard;
    if (kept?.forgetAfter === undefined || !currentConfigKey || kept.configKey === currentConfigKey) return;
    if (nativeForgotForStampRef.current === kept.forgetAfter) return;
    if (forgetNativeBoardWhileIdle()) nativeForgotForStampRef.current = kept.forgetAfter;
  }, [currentConfigKey, lastConnectedBoard, loading, isConnected, forgetNativeBoardWhileIdle]);

  // Rehydrate the remembered board from storage on mount so a one-tap silent
  // reconnect survives a cold start / provider remount, not just the in-memory
  // session (#3609). Any deliberate remember/forget during the read wins over
  // its stale result, including an explicit disconnect. reconnectSerialForCurrentBoard
  // self-guards on configKey, so a stored board for a different config is simply
  // never offered as a reconnect target. This only sets the target for a user
  // tap; it never auto-connects, so the no-auto-reconnect policy is untouched.
  useEffect(() => {
    let cancelled = false;
    const intentGeneration = rememberedBoardIntentGenerationRef.current;
    const settleHydration = (stored: StoredLastConnectedBoard | null) => {
      if (cancelled) return;
      const readWins = rememberedBoardIntentGenerationRef.current === intentGeneration;
      // A hang-up whose 10 minutes ran out while the app was closed: the board
      // is forgotten before anything (adoption included) can read it, and
      // native forgets the pairing it kept for the Live Activity bulb, unless
      // that bulb already reconnected it (forgetNativeBoardUnlessTakenBack).
      const storedExpired = readWins && stored !== null && isRememberedBoardExpired(stored, Date.now());
      const board = readWins ? (storedExpired ? null : stored) : lastConnectedBoardRef.current;
      lastConnectedBoardRef.current = board;
      setRememberedBoardState({ board, hydrated: true });
      if (storedExpired) {
        void clearStoredLastConnectedBoard().catch(() => {});
        forgetNativeBoardUnlessTakenBack(stored);
      }
    };
    // A rejected read is terminal too: roster identity can still reject a
    // foreign controller, and an unavailable store must not wedge adoption.
    void getStoredLastConnectedBoard().then(settleHydration, () => settleHydration(null));
    return () => {
      cancelled = true;
    };
  }, [forgetNativeBoardUnlessTakenBack]);

  // The per-board handles (#7076), read once on mount. A remember or forget
  // made during the read wins for its board; the stored handles for every other
  // board are kept, so an early connect can't erase them.
  useEffect(() => {
    let cancelled = false;
    const intentGeneration = knownBoardDevicesIntentGenerationRef.current;
    void getStoredKnownBoardDevices().then(
      (storedDevices) => {
        if (cancelled) return;
        // A sign-out during the read forgot every board, stored ones included,
        // and a hang-up's handle whose 10 minutes ran out is forgotten too.
        const nowMs = Date.now();
        const stored = knownBoardDevicesSignedOutRef.current
          ? []
          : storedDevices.filter((device) => !isRememberedBoardExpired(device, nowMs));
        // Plain read only if this session touched no board yet. A forget on an
        // empty list changes nothing to bump the generation with, and the stored
        // handle for the board just released must still stay gone.
        if (
          knownBoardDevicesIntentGenerationRef.current === intentGeneration &&
          knownBoardDevicesTouchedRef.current.size === 0
        ) {
          knownBoardDevicesRef.current = stored;
          setKnownBoardDevices(stored);
          return;
        }
        writeKnownBoardDevices(
          mergeKnownBoardDevices(knownBoardDevicesRef.current, stored, knownBoardDevicesTouchedRef.current),
        );
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [writeKnownBoardDevices]);

  // Whether this phone has a handle for a board, the one it holds now included.
  // A hang-up's handle whose stamp ran out does not count.
  const hasRememberedDeviceForConfigKey = useCallback(
    (configKey: string) => liveRememberedBoardFor(configKey) !== null,
    [liveRememberedBoardFor],
  );

  // A hang-up's memory runs out after HANG_UP_REMEMBER_MS. The timer covers an
  // app on screen; JS timers stop while iOS suspends the app or Android pauses
  // the activity, so coming back to the foreground checks again, and so do
  // connect() and the native adoption path. A timer that fires early re-arms.
  useEffect(() => {
    const soonest = soonestForgetAfter([lastConnectedBoard, ...knownBoardDevices]);
    if (soonest === null) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      timer = setTimeout(
        () => {
          if (Date.now() < soonest) arm();
          else expireRememberedBoards(Date.now());
        },
        Math.max(0, soonest - Date.now()),
      );
    };
    arm();
    const appStateSubscription = AppState.addEventListener('change', (appState) => {
      if (appState === 'active') expireRememberedBoards(Date.now());
    });
    return () => {
      clearTimeout(timer);
      appStateSubscription.remove();
    };
  }, [lastConnectedBoard, knownBoardDevices, expireRememberedBoards]);

  // A sign-out forgets every board this phone remembers, the iOS native pairing
  // included, so the next account's first tap opens the board list. A live
  // link is left to its own teardown: sign-out clears the active board, and
  // that config switch forgets the pairing natively.
  useEffect(
    () =>
      subscribeRememberedBoardsSignOut(() => {
        forgetConnectedBoard();
        knownBoardDevicesSignedOutRef.current = true;
        for (const device of knownBoardDevicesRef.current) knownBoardDevicesTouchedRef.current.add(device.configKey);
        writeKnownBoardDevices([]);
        hangUpKeepsBoardRef.current = null;
        forgetNativeBoardWhileIdle();
      }),
    [forgetConnectedBoard, forgetNativeBoardWhileIdle, writeKnownBoardDevices],
  );

  // Clean up on unmount
  useEffect(() => {
    return () => {
      // Reject with the explicit user-cancel signature so a connect that's
      // still awaiting the picker classifies as `user_cancelled` (silent)
      // rather than popping an alert over whatever screen comes next.
      pickerRejectRef.current?.reject(new Error('Device selection cancelled'));
      pickerRejectRef.current = null;
      unsubDisconnectRef.current?.();
      unsubDisconnectRef.current = null;
      writeAbortRef.current?.abort();
      writeActivityStore?.reset();
      const adapter = adapterRef.current;
      const lifetime = activeConnectionLifetimeRef.current;
      if (adapter && lifetime?.adapter === adapter) {
        // A provider unmount is component teardown, not an observed BLE end:
        // its analytics/presence callback owners are unmounting too. Ordinary
        // navigation keeps this global provider mounted, while user-triggered
        // disconnects go through teardownConnection and do notify. Consume this
        // lifetime silently so the native disconnect callback cannot emit it
        // later after the subscription and owners are gone.
        consumeConnectionLifetime(adapter, lifetime.generation, 'user', 'explicit_user', undefined, false);
      }
      adapterRef.current = null;
      void adapter?.disconnect();
    };
  }, [consumeConnectionLifetime, writeActivityStore]);

  // Asked by the auto-sender immediately before each write it is about to make:
  // `true` means refuse this one (#4499). Kept in the hook rather than read from
  // a ref by the provider so the AppState reading and the gate's release rule
  // stay in one place, next to the adopt path that arms it.
  //
  // The release is checked here, not at arm time, because the queue snapshot can
  // hydrate long after the adopt: the user may already be back on screen by the
  // time a write is first on the table, and then they should get their wall.
  const consumeBackgroundAdoptSendGate = useCallback(() => {
    if (!backgroundAdoptSendGateRef.current) return false;
    if (isAppActive()) {
      backgroundAdoptSendGateRef.current = false;
      return false;
    }
    return true;
  }, []);

  return {
    isConnected,
    loading,
    connect,
    disconnect,
    sendFramesToBoard,
    pickerState,
    reconnectSerialForCurrentBoard,
    reconnectDeviceIdForCurrentBoard,
    hasRememberedDeviceForConfigKey,
    nativeBoardForgets,
    connectInitialSendRef,
    consumeBackgroundAdoptSendGate,
  };
}
