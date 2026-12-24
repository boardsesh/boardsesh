import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';

/** An app from before the video player can still receive the flag over the air. */
export const canCompareVideos = Platform.OS !== 'web' && requireOptionalNativeModule('ExpoVideo') !== null;
