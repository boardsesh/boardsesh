import { PermissionsAndroid, Platform } from 'react-native';
import { androidApiLevel } from '../ble/android-location-permission';

/**
 * Android's runtime permission for joining a Wi-Fi network by name with a
 * WifiNetworkSpecifier. Android 10–12 need precise location; Android 13+ moved
 * Wi-Fi discovery to Nearby Wi-Fi devices. Without it the join fails as if the
 * hotspot were not there. Since Android 12 precise location is only offered
 * together with approximate location, so both are asked in one request.
 * Other platforms and Android 9 (where the module reports unsupported) need nothing.
 */
export async function ensureHotspotPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  const apiLevel = androidApiLevel();
  if (apiLevel < 29) return true;
  const { ACCESS_FINE_LOCATION, ACCESS_COARSE_LOCATION, NEARBY_WIFI_DEVICES } = PermissionsAndroid.PERMISSIONS;
  const nearby = apiLevel >= 33 ? [NEARBY_WIFI_DEVICES] : [];
  try {
    const held = await Promise.all([ACCESS_FINE_LOCATION, ...nearby].map((name) => PermissionsAndroid.check(name)));
    if (held.some(Boolean)) return true;
    const results = await PermissionsAndroid.requestMultiple([ACCESS_FINE_LOCATION, ACCESS_COARSE_LOCATION, ...nearby]);
    const granted = (name: (typeof PermissionsAndroid.PERMISSIONS)[keyof typeof PermissionsAndroid.PERMISSIONS]) =>
      results[name] === PermissionsAndroid.RESULTS.GRANTED;
    return granted(ACCESS_FINE_LOCATION) || nearby.some(granted);
  } catch {
    // Let the join itself report what is wrong rather than blocking on a broken check.
    return true;
  }
}
