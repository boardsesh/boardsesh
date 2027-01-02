// Asking for a gym's guest password, with what the phone already knows about where it is: the boards it heard when
// the app opened and the one it is connected to, then its position. Nothing here asks the climber for a permission,
// and nothing starts a scan. Without any of it the server still answers the gym's own staff.

import { toBoardName } from '@boardsesh/board-config';
import type { RevealGymGuestWifiPasswordInput } from '@boardsesh/graphql/operations/gym-guest-wifi';
import { getStoredLastConnectedBoard } from '../ble/last-connected-board-store';
import { lastAppOpenScan } from '../ble/recent-board-scan';
import { reportHandledError } from '../error-reporting';
import { isUsablePosition } from '../gym-arrival/arrival-decision';
import { VISIT_MAX_GAP_MS } from '../gym-arrival/arrival-visit';
import { readPositionIfAllowed } from '../use-device-location';
import { revealGuestWifiPassword, type GymGuestWifiPassword } from './guest-wifi-requests';
import { passwordTrouble, type PasswordTrouble } from './guest-wifi-trouble';

type HeardBoard = NonNullable<RevealGymGuestWifiPasswordInput['heardBoards']>[number];

/** The server takes no more than this, so the nearest go. */
export const MAX_HEARD_BOARDS = 10;
const POSITION_TIMEOUT_MS = 8_000;

/** A connected box says nothing more over the air, so it is in no scan. It is the nearest there is. */
async function connectedBoard(): Promise<HeardBoard[]> {
  const stored = await getStoredLastConnectedBoard().catch(() => null);
  const boardType = toBoardName(stored?.configKey.split('::')[0]);
  return stored?.serial && boardType ? [{ boardType, observedSerialNumber: stored.serial }] : [];
}

/** The boards around the phone, nearest first. */
export async function boardsInReach(isConnected: boolean, nowMs: number = Date.now()): Promise<HeardBoard[]> {
  const scan = lastAppOpenScan();
  const ageMs = scan === null ? Infinity : nowMs - scan.endedAtMs;
  const heard = scan !== null && ageMs >= 0 && ageMs < VISIT_MAX_GAP_MS ? scan.devices : [];
  const nearestFirst = [...heard].sort((first, second) => (second.rssi ?? -Infinity) - (first.rssi ?? -Infinity));
  const boards = isConnected ? await connectedBoard() : [];
  for (const { serial, boardType } of nearestFirst) {
    const isNew = !boards.some((board) => board.boardType === boardType && board.observedSerialNumber === serial);
    if (serial !== null && boardType !== null && isNew) {
      boards.push({ boardType, observedSerialNumber: serial });
    }
  }
  return boards.slice(0, MAX_HEARD_BOARDS);
}

export type PasswordAnswer = { kind: 'password'; network: GymGuestWifiPassword } | PasswordTrouble;

/**
 * The gym's password, or why not. Only from a tap. The position goes only when the boards weren't enough. `isStaff`
 * needs neither, so nothing about where they are is sent. Never rejects.
 */
export async function askWifiPassword({
  gymUuid,
  isStaff,
  isConnected,
}: {
  gymUuid: string;
  isStaff: boolean;
  isConnected: boolean;
}): Promise<PasswordAnswer> {
  const ask = async (evidence: Omit<RevealGymGuestWifiPasswordInput, 'gymUuid'>) =>
    revealGuestWifiPassword({ gymUuid, ...evidence });
  try {
    let network: GymGuestWifiPassword | null = null;
    if (isStaff) {
      network = await ask({});
    } else {
      const heardBoards = await boardsInReach(isConnected);
      if (heardBoards.length > 0) {
        network = await ask({ heardBoards });
      }
      if (network === null) {
        const fix = await readPositionIfAllowed(POSITION_TIMEOUT_MS);
        if (fix !== null && isUsablePosition(fix)) {
          network = await ask({ position: { latitude: fix.latitude, longitude: fix.longitude } });
        } else if (heardBoards.length === 0) {
          // Costs them nothing, and staff on Home get theirs.
          network = await ask({});
        }
      }
    }
    if (network === null) {
      // Staff are never too far away: the password is gone, or guest Wi-Fi was switched off.
      return { kind: isStaff ? 'failed' : 'notHere' };
    }
    return { kind: 'password', network };
  } catch (error) {
    const trouble = passwordTrouble(error);
    if (trouble.kind === 'failed') {
      reportHandledError(error, { tags: { source: 'gym-wifi', op: 'reveal' } });
    }
    return trouble;
  }
}
