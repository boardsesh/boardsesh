import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';

/** An app from before the video player can still get this code over the air. */
export const canCompareVideos = Platform.OS !== 'web' && requireOptionalNativeModule('ExpoVideo') !== null;
