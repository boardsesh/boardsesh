import { PermissionsAndroid, Platform } from 'react-native';
import { androidApiLevel } from '../ble/android-location-permission';

/**
 * Android's runtime permission for joining a Wi-Fi network by name with a
 * WifiNetworkSpecifier. Android 10–12 need precise location; since Android 12
 * precise is only offered together with approximate, so both go in one request.
 * Android 13+ needs Nearby Wi-Fi devices only, and location is not asked: it
 * shares the "Nearby devices" group with Bluetooth, so an app that already has
 * Bluetooth access gets it without a prompt (seen on Android 17, where the join
 * works with location denied). Without it the join fails as if the hotspot
 * were not there. Other platforms and Android 9 (where the module reports
 * unsupported) need nothing.
 */
export async function ensureHotspotPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') {
    return true;
  }
  const apiLevel = androidApiLevel();
  if (apiLevel < 29) {
    return true;
  }
  const { ACCESS_FINE_LOCATION, ACCESS_COARSE_LOCATION, NEARBY_WIFI_DEVICES } = PermissionsAndroid.PERMISSIONS;
  // The one permission the join needs, and what is asked together with it.
  const needed = apiLevel >= 33 ? NEARBY_WIFI_DEVICES : ACCESS_FINE_LOCATION;
  const asked = apiLevel >= 33 ? [NEARBY_WIFI_DEVICES] : [ACCESS_FINE_LOCATION, ACCESS_COARSE_LOCATION];
  try {
    if (await PermissionsAndroid.check(needed)) {
      return true;
    }
    const results = await PermissionsAndroid.requestMultiple(asked);
    return results[needed] === PermissionsAndroid.RESULTS.GRANTED;
  } catch {
    // Let the join itself report what is wrong rather than blocking on a broken check.
    return true;
  }
}
