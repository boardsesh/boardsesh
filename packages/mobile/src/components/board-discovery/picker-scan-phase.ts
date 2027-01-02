// What the board picker's in-range slot shows, and when it scans by itself.
// Pure: every input is a flag the hook (use-picker-board-scan.ts) reads from
// the platform, so each phase and each reason not to scan is a table row in
// the tests.
//
// The slot scans by itself only when nothing about it can surprise the climber:
//   - Bluetooth is already allowed. The iOS alert and the Android dialog only
//     ever appear from the slot's button (`start`), never on picker open.
//   - Not in a browser: the Expo web BLE manager's scan does nothing and would
//     end in a false "no boards in range".
//   - This phone holds no board link: a connected box may stop advertising, so
//     the scan would not find the board the climber is on.
//   - No picker scan ended in the last 30 s. Opening the picker again shows the
//     button instead, which also keeps Android under its limit of 5 scan
//     starts per 30 s.
//   - Once per picker visit. A pick, or a scan already run, ends it.

import type { BoardScanStatus, BoardScanUnavailableReason } from '../../lib/ble/use-board-scan';
import type { BluetoothAuthorization } from '../../lib/ble/bluetooth-authorization';
import {
  BOARD_SCAN_COOLDOWN_MS,
  isWithinBoardScanCooldown,
  MIN_TRUSTED_LISTEN_MS,
} from '../../lib/ble/recent-board-scan';
import { silentScanPermissionFromAuthorization, type SilentScanPermission } from '../../lib/ble/silent-scan-permission';
import type { QuickstartLookupState } from './quickstart-scan-rows';

export type PickerScanPhase =
  /** Not shown: a browser, Bluetooth LE unsupported (a simulator, known only after a try), or a phone already connected to a board. */
  | 'hidden'
  /** Bluetooth not allowed yet. The button asks (the iOS alert, the Android dialog), then scans. */
  | 'needs_permission'
  /** An Android "Don't allow" just now, which can still be asked again: say what is missing, and the button asks. */
  | 'permission_refused'
  /** Bluetooth refused for good (iOS denied or restricted, Android "don't ask again"): only Settings fixes it. */
  | 'blocked_denied'
  /** Bluetooth is off. */
  | 'blocked_off'
  /**
   * The radio could not be used for a reason the scan could not read (still
   * resetting, a platform answer it does not know). Bluetooth may well be on,
   * so the slot says it could not reach it rather than "Turn on Bluetooth".
   */
  | 'unreachable'
  /**
   * This Android build may not scan without location, learned from a tap: say
   * why, and offer location or Android's own device list.
   */
  | 'needs_location'
  /** Ready, waiting for a tap: auto-scan is switched off, a picker scan ended under 30 s ago, or another scan held the radio. */
  | 'tap_to_scan'
  /** Scanning, or about to. Rows may already hold boards heard so far. */
  | 'scanning'
  /** The scan ended and the rows are final. They may be empty. */
  | 'done';

/**
 * Bluetooth permission as read WITHOUT asking (`SilentScanPermission`), plus
 * 'checking': not read yet (Android's check is async; iOS reads at once).
 */
export type PickerScanPermission = 'checking' | Exclude<SilentScanPermission, 'unreadable'>;

/** How long after a picker scan ends the next picker open waits for a tap. */
export const PICKER_SCAN_COOLDOWN_MS = BOARD_SCAN_COOLDOWN_MS;

export type PickerScanInputs = {
  /** False in a browser (Expo web) or behind an installed test transport. */
  canScan: boolean;
  /** This phone holds a board link. */
  connectedToBoard: boolean;
  /** The picker is the screen on top. */
  focused: boolean;
  /** The app is not in the background. */
  appActive: boolean;
  /** The remote switch: false scans only on a tap. */
  autoStart: boolean;
  permission: PickerScanPermission;
  /** A picker scan ended under PICKER_SCAN_COOLDOWN_MS ago (`isWithinPickerScanCooldown`). */
  scannedRecently: boolean;
  /** This picker visit already scanned by itself, or a board was picked. */
  autoStartUsed: boolean;
  /**
   * A start is between its call and the radio: asking for permission, waiting
   * for the radio, or held until the app is 'active' again.
   */
  starting: boolean;
  scanStatus: BoardScanStatus;
  unavailableReason: BoardScanUnavailableReason | null;
  lookup: QuickstartLookupState;
};

export type PickerScanResolution = {
  phase: PickerScanPhase;
  /** Start a scan now, by itself ('picker_auto'). */
  autoStart: boolean;
};

/**
 * The silent read as the slot uses it. 'unreadable' is a binary with no native
 * read, which asked at launch, so a scan never prompts there.
 */
export function pickerScanPermission(permission: SilentScanPermission): Exclude<SilentScanPermission, 'unreadable'> {
  return permission === 'unreadable' ? 'granted' : permission;
}

/** iOS authorization as the slot reads it (`silentScanPermissionFromAuthorization`). */
export function pickerScanPermissionFromAuthorization(
  authorization: BluetoothAuthorization | null,
  hasNativeRead: boolean,
): PickerScanPermission {
  return pickerScanPermission(silentScanPermissionFromAuthorization(authorization, hasNativeRead));
}

/** Whether a picker scan that ended at `lastEndedAtMs` is under PICKER_SCAN_COOLDOWN_MS old. */
export const isWithinPickerScanCooldown = isWithinBoardScanCooldown;

/** Every rule for scanning by itself except the permission and the scan state. */
function wouldScanByItself(inputs: PickerScanInputs): boolean {
  return (
    inputs.canScan &&
    !inputs.connectedToBoard &&
    inputs.focused &&
    inputs.appActive &&
    inputs.autoStart &&
    !inputs.scannedRecently &&
    !inputs.autoStartUsed
  );
}

function phaseForUnavailable(reason: BoardScanUnavailableReason | null): PickerScanPhase {
  switch (reason) {
    // No Bluetooth LE at all (a simulator, a browser): nothing to offer.
    case 'unsupported':
      return 'hidden';
    case 'unauthorized':
      return 'blocked_denied';
    // An Android "Don't allow" in the dialog: the same card again would look
    // like the tap did nothing (#9018).
    case 'permission_denied':
      return 'permission_refused';
    case 'location_permission':
    case 'location_off':
      return 'needs_location';
    // An iOS alert left unanswered: the button asks again.
    case 'not_asked':
      return 'needs_permission';
    case 'powered_off':
      return 'blocked_off';
    // A radio the scan couldn't use for a reason it couldn't read (still
    // resetting, say). "Turn on Bluetooth" would be wrong when it is on, so the
    // slot says it couldn't reach Bluetooth, with Scan again.
    case 'unknown':
    case null:
      return 'unreachable';
  }
}

/**
 * How long the scan must have listened before a serial-less row standing for
 * one box can be trusted to mean one box: a second MoonBoard in the same gym
 * may simply not have been heard yet. A scan that ran to its end (15 s) always
 * qualifies; one the climber's tap cut short at 2 s does not.
 */
export const SOLE_BOX_MIN_LISTEN_MS = MIN_TRUSTED_LISTEN_MS;

/**
 * Whether the scan behind the rows listened long enough for "one box" to mean
 * one box. `endedAtMs` is null while it still runs (read at `nowMs`), and
 * `startedAtMs` null when no scan ran.
 */
export function listenedLongEnoughForSoleBox({
  startedAtMs,
  endedAtMs,
  nowMs,
}: {
  startedAtMs: number | null;
  endedAtMs: number | null;
  nowMs: number;
}): boolean {
  if (startedAtMs === null) {
    return false;
  }
  return (endedAtMs ?? nowMs) - startedAtMs >= SOLE_BOX_MIN_LISTEN_MS;
}

export function resolvePickerScan(inputs: PickerScanInputs): PickerScanResolution {
  const scansByItself = wouldScanByItself(inputs);
  const autoStart =
    scansByItself && inputs.permission === 'granted' && inputs.scanStatus === 'idle' && !inputs.starting;
  return { phase: resolvePhase(inputs, scansByItself), autoStart };
}

function resolvePhase(inputs: PickerScanInputs, scansByItself: boolean): PickerScanPhase {
  if (!inputs.canScan || inputs.connectedToBoard) {
    return 'hidden';
  }
  // A start on its way (asking, waiting on the radio, held for the app) reads
  // as scanning whatever the last scan ended at: after an Allow, the old
  // refusal's Continue card must not come back while the new start runs.
  if (inputs.starting) {
    return 'scanning';
  }
  switch (inputs.scanStatus) {
    // Another owner held ble-plx's one scan (the rest timer, an Android
    // connect). "No boards in range" would be untrue; the button tries again.
    case 'busy':
      return 'tap_to_scan';
    case 'unavailable':
      return phaseForUnavailable(inputs.unavailableReason);
    case 'scanning':
      return 'scanning';
    // The radio stops before the serial lookup has named what it heard.
    case 'done':
      return inputs.lookup === 'pending' || inputs.lookup === 'updating' ? 'scanning' : 'done';
    case 'idle':
      break;
  }
  switch (inputs.permission) {
    case 'blocked':
      return 'blocked_denied';
    case 'not_asked':
      return 'needs_permission';
    // Nobody asked for a scan yet: the plain Scan card. Its tap finds out why
    // not, and only then does the slot talk about location.
    case 'needs_location':
      return 'tap_to_scan';
    // Android's read takes a moment. Show what a granted read would, so the
    // common case doesn't flash the button before the scan starts.
    case 'checking':
    case 'granted':
      return scansByItself ? 'scanning' : 'tap_to_scan';
  }
}
