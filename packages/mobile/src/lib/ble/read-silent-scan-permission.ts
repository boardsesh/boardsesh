// The platform reads behind silent-scan-permission.ts. Nothing here can show a
// system dialog: iOS is read without creating a Bluetooth manager, and Android
// through `PermissionsAndroid.check`.

import { Platform } from 'react-native';
import { androidScanNeedsLocation, readAndroidScanBlock } from './android-scan-access';
import { hasBluetoothAuthorizationRead, readBluetoothAuthorization } from './bluetooth-authorization';
import { silentScanPermissionFromAuthorization, type SilentScanPermission } from './silent-scan-permission';
import { bluetoothTransport } from './transport-runtime';
import { hasAndroidBleScanPermissions } from './use-ble-permissions';

/**
 * Whether this app can scan at all. Not in a browser, whose Bluetooth manager
 * hears nothing, nor behind an installed transport (the screenshot fake), which
 * owns discovery.
 */
export function canScanForBoards(): boolean {
  return Platform.OS !== 'web' && bluetoothTransport() === undefined;
}

export function readIosSilentScanPermission(): SilentScanPermission {
  return silentScanPermissionFromAuthorization(readBluetoothAuthorization(), hasBluetoothAuthorizationRead());
}

export async function readSilentScanPermission(): Promise<SilentScanPermission> {
  if (Platform.OS !== 'android') {
    return readIosSilentScanPermission();
  }
  // A check that threw reads as not granted: only a tap may find out.
  if ((await hasAndroidBleScanPermissions()) !== true) {
    return 'not_asked';
  }
  // Asked only of a build whose scans need location, so the others answer as soon as they did.
  return androidScanNeedsLocation() && (await readAndroidScanBlock()) ? 'needs_location' : 'granted';
}
