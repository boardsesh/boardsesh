// Which remembered address is the Quantum controller a connect is for.

import { parseQuantumDeviceSerial } from '@boardsesh/ble-protocol/quantum';
import type { ScanlessDevice } from './connect-without-scan';
import { findKnownDeviceAddress } from './known-device-addresses-store';

export function sameSerial(first?: string, second?: string): boolean {
  return first !== undefined && second !== undefined && first.toLowerCase() === second.toLowerCase();
}

/** The controller as this phone can reach it with no scan, or null. Never rejects. */
export function findKnownQuantumController(
  targetSerial?: string,
  targetDeviceId?: string,
): Promise<ScanlessDevice | null> {
  if (!targetSerial && !targetDeviceId) {
    return Promise.resolve(null);
  }
  return findKnownDeviceAddress(
    'quantum',
    ({ deviceId, name }) => deviceId === targetDeviceId || sameSerial(parseQuantumDeviceSerial(name), targetSerial),
  );
}
