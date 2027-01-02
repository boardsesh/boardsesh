// What the app-open scan heard, as the rows the decision reads. Pure: the scan,
// the lookup and this phone's memory of boxes come in from the hook.

import type { UserBoard } from '@boardsesh/shared-schema';
import { toBoardName } from '@boardsesh/board-config';
import {
  buildQuickstartRows,
  type QuickstartLookupState,
  type QuickstartRow,
} from '../../components/board-discovery/quickstart-scan-rows';
import type { QuickstartScanDevice, QuickstartSerialDevice } from '../ble/quickstart-scan-device';
import {
  indexRecognizedBoardDevices,
  normalizeBoardDeviceId,
  type RecognizedBoardDevices,
} from '../ble/recognized-board-devices-store';
import { boardUuidOrNull } from '../boards/board-identity';

/** The lookup answers for this many serials; the rest would only spend its limit. */
export const ARRIVAL_MAX_SERIALS = 20;

/**
 * The boxes a lookup can name. One whose name says no board type is left out:
 * board makers reuse each other's serials, and a scan nobody watches must not guess.
 */
const typedSerialBoxes = (devices: readonly QuickstartScanDevice[]): QuickstartSerialDevice[] =>
  devices.filter((device): device is QuickstartSerialDevice => device.kind === 'serial' && device.boardType !== null);

/** Serials to look up: the strongest, sorted after the cut so the query's key is steady. */
export function serialsToLookUp(devices: readonly QuickstartScanDevice[]): string[] {
  return typedSerialBoxes(devices)
    .slice(0, ARRIVAL_MAX_SERIALS)
    .map((device) => device.serial)
    .sort();
}

/** The boxes with a serial the server said nothing about: past the cut, or all of them when the lookup failed. */
export function notLookedUp(
  devices: readonly QuickstartScanDevice[],
  lookup: QuickstartLookupState,
): QuickstartSerialDevice[] {
  return typedSerialBoxes(devices).slice(lookup === 'failed' ? 0 : ARRIVAL_MAX_SERIALS);
}

/**
 * Whether the climber's own board is among the boxes heard, without asking the
 * server: by its serial and type, or by a box this phone knows it by. It ends
 * the scan early, and in most openings saves the lookup too.
 */
export function isBoardHeard(
  board: UserBoard,
  devices: readonly QuickstartScanDevice[],
  recognizedDevices: RecognizedBoardDevices,
): boolean {
  const boardType = toBoardName(board.boardType);
  const boardUuid = boardUuidOrNull(board.uuid);
  const serial = board.serialNumber?.trim().toUpperCase();
  const recognizedById = indexRecognizedBoardDevices(recognizedDevices);
  return devices.some((device) => {
    if (boardType === null || device.boardType !== boardType) {
      return false;
    }
    if (serial && device.kind === 'serial' && device.serial.trim().toUpperCase() === serial) {
      return true;
    }
    const recognized = recognizedById.get(normalizeBoardDeviceId(device.deviceId));
    return boardUuid !== null && recognized?.boardUuid === boardUuid && recognized.boardType === boardType;
  });
}

/**
 * Whether a box says a serial this phone doesn't know the board of. When nobody
 * looked it up, such a box may be any board, the climber's own gym's too.
 */
export function hasUnknownSerial(
  devices: readonly QuickstartScanDevice[],
  recognizedDevices: RecognizedBoardDevices,
): boolean {
  const recognizedById = indexRecognizedBoardDevices(recognizedDevices);
  return devices.some(
    (device) =>
      device.kind === 'serial' &&
      device.boardType !== null &&
      recognizedById.get(normalizeBoardDeviceId(device.deviceId))?.boardType !== device.boardType,
  );
}

/** What the gym's Wi-Fi has to say, for what a position need not be asked (use-arrival-wifi.ts). */
export type WifiAnswer = {
  isPending: boolean;
  gym: { boards: readonly UserBoard[]; isSurelyHere: boolean } | null;
};

/**
 * What a position could still tell, or null: which board a box with no serial
 * is, or where the climber is when a whole scan named nothing. Without signal
 * nobody could answer, unless a box is there to ask about.
 *
 * Nothing when the Wi-Fi says which gym it is, unless a box is of a type that the
 * gym doesn't list. A network's name alone answers nothing. While the Wi-Fi is
 * still read, a position waits for it.
 */
export function positionNeed(
  rows: readonly QuickstartRow[],
  lookup: QuickstartLookupState,
  hasListenedInFull: boolean,
  wifi: WifiAnswer,
): 'box' | 'position' | null {
  if (wifi.isPending) {
    return null;
  }
  const wifiGym = wifi.gym?.isSurelyHere ? wifi.gym : null;
  const unnamed = rows.flatMap((row) => (row.kind === 'moonboard' || row.kind === 'bare_name' ? [row.boardType] : []));
  if (unnamed.length > 0) {
    const isListed = (boardType: string) =>
      wifiGym?.boards.some((board) => toBoardName(board.boardType) === boardType) === true;
    return unnamed.every(isListed) ? null : 'box';
  }
  if (wifiGym) {
    return null;
  }
  const isLookedUp = lookup === 'none' || lookup === 'resolved';
  const isNamed = rows.some((row) => row.kind === 'board' && boardUuidOrNull(row.board.uuid) !== null);
  return hasListenedInFull && isLookedUp && !isNamed ? 'position' : null;
}

export function buildArrivalRows({
  devices,
  lookup,
  lookupBoards,
  recognizedDevices,
  knownBoards,
}: {
  devices: readonly QuickstartScanDevice[];
  lookup: QuickstartLookupState;
  /** The boards the lookup named, after `selectBleBoardCandidates`. */
  lookupBoards: readonly UserBoard[];
  recognizedDevices: RecognizedBoardDevices;
  /** The climber's own and followed boards, and the one they are on. */
  knownBoards: readonly UserBoard[];
}): QuickstartRow[] {
  const recognizedById = indexRecognizedBoardDevices(recognizedDevices);
  // With no signal (most gyms have a dead corner), or for a box past the cut, the
  // lookup can't answer, but this phone still knows the boxes it has connected
  // to, whatever they say their serial is. Read as serial-less, they are named by
  // their Bluetooth id.
  const unanswered = new Set<QuickstartScanDevice>(notLookedUp(devices, lookup));
  const named = devices.map((device): QuickstartScanDevice => {
    const recognized = unanswered.has(device) ? recognizedById.get(normalizeBoardDeviceId(device.deviceId)) : undefined;
    return device.kind === 'serial' && recognized !== undefined && recognized.boardType === device.boardType
      ? { ...device, kind: 'bare_name', serial: null, boardType: recognized.boardType }
      : device;
  });
  return buildQuickstartRows({
    devices: named,
    boards: lookupBoards,
    lookup,
    recognition: { devices: recognizedDevices, knownBoards },
  });
}
