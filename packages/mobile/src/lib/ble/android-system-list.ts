// Android's own list of nearby Bluetooth devices (CompanionDeviceManager): the
// way to a board for a climber who keeps location from the app
// (android-scan-access.ts). The system scans, so the app needs no location
// permission, but Android hears nothing with Location switched off.

import { AURORA_ADVERTISED_SERVICE_UUID, REDBEARLAB_SERVICE_UUID, UART_SERVICE_UUID } from '@boardsesh/ble-protocol';
import { AURORA_BOARDS } from '@boardsesh/ble-protocol/aurora';
import { WLED_BLE_SERVICE_UUID } from '@boardsesh/wled-ble-protocol';
import { forgetPicksExcept, isSystemPickerAvailable, pickDevice } from '../../../modules/companion-pairing/src/index';
import { knownDeviceIds } from './known-device-addresses-store';
import { noteSystemListPick } from './recent-system-list-pick';
import type { DiscoveredDevice } from './types';

/** What the climber is looking for, which decides what Android's list shows. */
export type SystemListTarget = 'board' | 'quantum' | 'timer' | 'wled';

/** The name as every board family may write it: any case, spaces or dashes between letters ("So iLL"). */
const AURORA_NAME = AURORA_BOARDS.map((board) => board.split('').join('[\\s-]*')).join('|');

/**
 * Java regexes and services behind Android's list: the system keeps a device
 * that matches the name OR any service, as the app's own scan filters do
 * (board-device-filter.ts, rogue-timer.ts, codec.ts, protocol.ts).
 *
 * All board families are listed together. The picker's own check warns about a
 * box of another type after the pick, in words; an empty system list would not.
 */
export const SYSTEM_LIST_FILTERS: Record<SystemListTarget, { namePattern?: string; serviceUuids?: string[] }> = {
  board: {
    namePattern: `(?i)^(${AURORA_NAME}|moonboard|woods)|#[a-z0-9-]+@\\d+$`,
    serviceUuids: [AURORA_ADVERTISED_SERVICE_UUID, UART_SERVICE_UUID, REDBEARLAB_SERVICE_UUID],
  },
  quantum: { namePattern: '^QBB?_' },
  // By name only: the timer's FFE0 service is every cheap serial module's.
  timer: { namePattern: '(?i)(rogue|echo).*tim|tim.*(rogue|echo)' },
  wled: { serviceUuids: [WLED_BLE_SERVICE_UUID] },
};

// Android 12 opens its list only once it hears a match, and says nothing when
// it never does. The same order as the app's own 30 s scan window.
const SYSTEM_LIST_TIMEOUT_MS = 25_000;

export type SystemListResult =
  | { status: 'picked'; device: DiscoveredDevice }
  | { status: 'cancelled' | 'none_found' | 'failed' };

export function canPickFromSystemList(): boolean {
  return isSystemPickerAvailable();
}

/**
 * Each pick adds a companion device on the phone. Keep only the boxes this app
 * remembers and the new one, so the list can't grow with every visit. A box
 * that is connected is always remembered.
 */
async function forgetOldPicks(pickedDeviceId: string): Promise<void> {
  const remembered = await knownDeviceIds();
  if (remembered) {
    await forgetPicksExcept([pickedDeviceId, ...remembered]);
  }
}

/** Let the climber pick from Android's own list. Needs no location permission. Never rejects. */
export async function pickFromSystemList(target: SystemListTarget, signal?: AbortSignal): Promise<SystemListResult> {
  const answer = await pickDevice({ ...SYSTEM_LIST_FILTERS[target], timeoutMs: SYSTEM_LIST_TIMEOUT_MS, signal });
  if (answer.status !== 'picked') {
    return answer;
  }
  const device: DiscoveredDevice = {
    deviceId: answer.deviceId,
    ...(answer.name ? { name: answer.name } : {}),
    // Android 14's association carries no signal strength: as weak as it gets.
    rssi: answer.rssi ?? -100,
  };
  noteSystemListPick(target, device);
  void forgetOldPicks(answer.deviceId);
  return { status: 'picked', device };
}
