import { Platform } from 'react-native';

// Pixel 5 (redfin) on Android 14 can segfault inside libGLESv2_adreno during
// a board draw. A native signal never reaches the overlay's onRenderError.
export function isBoardGpuDriverBlocked(): boolean {
  return (
    Platform.OS === 'android' &&
    Platform.Version === 34 &&
    Platform.constants.Model === 'Pixel 5' &&
    Platform.constants.Manufacturer.toLowerCase() === 'google'
  );
}
