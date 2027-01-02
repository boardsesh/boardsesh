import { Platform } from 'react-native';
import * as Application from 'expo-application';
import { androidApiLevel } from '../ble/android-location-permission';
import { manifestHasNeverForLocation } from '../ble/android-scan-location-gate';

/**
 * Whether Android throws beacons away before this app sees them. Android 12 and newer do that for a build that promises
 * not to work out a location from Bluetooth. Names, such as a TV's, still come through.
 */
export const androidHidesBeacons = (): boolean =>
  Platform.OS === 'android' && androidApiLevel() >= 31 && manifestHasNeverForLocation(Application.nativeBuildVersion);
