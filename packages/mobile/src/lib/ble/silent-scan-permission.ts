// Whether a scan may start by itself: the rules, without the platform reads
// (read-silent-scan-permission.ts). Two scans start with nobody asking, the
// board picker's In range slot and the one on app open (lib/gym-arrival), and
// neither may ever raise the Bluetooth question.

import type { BluetoothAuthorization } from './bluetooth-authorization';

/**
 * Bluetooth permission as read WITHOUT asking:
 * - 'granted': a scan would run without a prompt.
 * - 'not_asked': a scan would ask first. Every Android "not granted" lands
 *   here: Android cannot tell never-asked from blocked without asking.
 * - 'blocked': iOS denied or restricted.
 * - 'unreadable': an iOS binary older than the native read. It asked at launch,
 *   so the picker scans there; the app-open scan doesn't, since it can't know.
 * - 'needs_location': Bluetooth is allowed, but this Android build may not scan
 *   without precise location and the Location switch (android-scan-access.ts).
 *   Nothing scans by itself and nothing is asked until a tap.
 */
export type SilentScanPermission = 'granted' | 'not_asked' | 'blocked' | 'unreadable' | 'needs_location';

/**
 * The iOS authorization as a scan nobody asked for reads it. A null from a
 * binary that HAS the read is one that threw or answered something unknown: the
 * question may still be open, and scanning would show the alert.
 */
export function silentScanPermissionFromAuthorization(
  authorization: BluetoothAuthorization | null,
  hasNativeRead: boolean,
): SilentScanPermission {
  if (authorization === null) {
    return hasNativeRead ? 'not_asked' : 'unreadable';
  }
  if (authorization === 'notDetermined') {
    return 'not_asked';
  }
  if (authorization === 'denied' || authorization === 'restricted') {
    return 'blocked';
  }
  return 'granted';
}
