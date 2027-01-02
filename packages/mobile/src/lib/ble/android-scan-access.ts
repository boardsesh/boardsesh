// Whether an Android 12+ phone may scan for Bluetooth devices right now, and
// how to find one when it may not.
//
// Every app build until 2027-01 promised Android (`neverForLocation` on
// BLUETOOTH_SCAN) that a scan is never used for location, so a scan needed no
// location permission. Builds from then on drop that promise, and Android asks
// for two things before such a build may scan: the precise location permission,
// and Location switched on. Without either, ble-plx's scan fails at once.
//
// A climber who says no to location still gets to their board, by one of two
// ways that need no scan: connecting to an address this phone already knows
// (known-device-addresses-store.ts), or Android's own device list
// (android-system-list.ts), which the system scans for.
//
// The answer comes from the installed app's own manifest through a native read,
// never from a version number. This file ships over the air to older builds too:
// on those, on iOS, below Android 12 and behind an installed transport
// `androidScanNeedsLocation` is false, and everything scans as it always has.
//
// Nothing here asks for a permission except `requestPreciseAndroidLocation`,
// which runs from a button the climber taps after reading why.

import { PermissionsAndroid, Platform } from 'react-native';
import { isCompanionPairingInstalled, isScanNeverForLocation } from '../../../modules/companion-pairing/src/index';
import { getAndroidLocationServicesState } from './android-location-services';
import { bluetoothTransport } from './transport-runtime';

/** What Android wants before this build may scan. Location off wins: a permission alone would not help. */
export type AndroidScanBlock = 'location_permission' | 'location_off';

export function isAndroidScanBlock(reason: string | null): reason is AndroidScanBlock {
  return reason === 'location_permission' || reason === 'location_off';
}

const ANDROID_12 = 31;

/**
 * Whether scans by this build need location at all. The native read comes
 * first: a binary without the module scans as it always has, and nothing else
 * is looked at. One with the module was built after the promise went, so on
 * Android 12 and newer an unreadable answer counts as "no promise": a panel
 * beats a scan that ends in an error.
 */
export function androidScanNeedsLocation(): boolean {
  const promised = isScanNeverForLocation();
  if (promised === true || (promised === null && !isCompanionPairingInstalled())) {
    return false;
  }
  if (Platform.OS !== 'android' || bluetoothTransport() !== undefined) {
    return false;
  }
  return promised === false || Number(Platform.Version) >= ANDROID_12;
}

/**
 * What keeps this build from scanning right now, or null when it may scan.
 * Never asks. Location reported as unknown counts as on: the scan itself then
 * finds out.
 */
export async function readAndroidScanBlock(): Promise<AndroidScanBlock | null> {
  if (!androidScanNeedsLocation()) {
    return null;
  }
  if ((await getAndroidLocationServicesState()) === false) {
    return 'location_off';
  }
  try {
    const precise = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION);
    return precise ? null : 'location_permission';
  } catch {
    return 'location_permission';
  }
}

/**
 * Ask for location, and say whether the answer was "Precise": a scan gets
 * nothing from "Approximate". Both are asked for at once because Android 12
 * ignores a request for the precise one alone. Once Android stops showing the
 * dialog this resolves false straight away.
 */
export async function requestPreciseAndroidLocation(): Promise<boolean> {
  const { ACCESS_FINE_LOCATION, ACCESS_COARSE_LOCATION } = PermissionsAndroid.PERMISSIONS;
  try {
    const answers = await PermissionsAndroid.requestMultiple([ACCESS_FINE_LOCATION, ACCESS_COARSE_LOCATION]);
    return answers[ACCESS_FINE_LOCATION] === PermissionsAndroid.RESULTS.GRANTED;
  } catch {
    return false;
  }
}
