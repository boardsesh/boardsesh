import { requireOptionalNativeModule } from 'expo-modules-core';
import { Platform } from 'react-native';
import { classifyInstallSource, type InstallSource, type NativeInstallSource } from './classify-install-source';

export type { InstallSource } from './classify-install-source';

type InstallSourceNativeModule = {
  getInstallSource(): Promise<NativeInstallSource | null>;
};

// The module is Android-only and absent from older installed binaries. Optional
// lookup also allows the UI to continue working in Expo Go and on the web.
const installSourceNative =
  Platform.OS === 'android' ? requireOptionalNativeModule<InstallSourceNativeModule>('InstallSource') : null;

export async function getInstallSource(): Promise<InstallSource | null> {
  if (!installSourceNative) {
    return null;
  }
  try {
    return classifyInstallSource(await installSourceNative.getInstallSource());
  } catch {
    return null;
  }
}
