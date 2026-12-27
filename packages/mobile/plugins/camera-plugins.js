// The camera prompt's base/en string, written by both expo-image-picker (spray
// wall photos) and expo-camera (scanning and recording). locales/en.json repeats
// it, checked by scripts/mobile-locales-parity.test.ts.
const CAMERA_PERMISSION =
  'Boardsesh uses your camera to record attempts, scan a board code, and photograph a wall to set climbs.';

const PHOTO_LIBRARY_INFO_PLIST = {
  NSPhotoLibraryAddUsageDescription: 'Boardsesh saves the cards, stickers and videos you choose to your photo library.',
  // With access to some videos only, iOS would otherwise ask again by itself on every launch.
  PHPhotoLibraryPreventAutomaticLimitedAccessAlert: true,
};

/** @returns {NonNullable<import('expo/config').ExpoConfig['plugins']>} */
function cameraPlugins() {
  return [
    // Linking to videos in the library uses this prompt. Picking alone needs
    // none. Saving artwork has its own iOS add-only prompt, above. Android
    // uses the system picker without requesting READ_MEDIA_IMAGES.
    [
      'expo-image-picker',
      {
        photosPermission:
          'Boardsesh opens the videos you pick or film right from your library, saves new ones there, and lets you choose photos for your profile, wall or feedback.',
        cameraPermission: CAMERA_PERMISSION,
      },
    ],
    // The in-app "Scan a board code" camera (src/lib/board-code-scanner).
    // Native change, ships on the next build (not OTA); the JS hides the Scan
    // button on binaries without this module. `cameraPermission` repeats
    // expo-image-picker's string so whichever plugin's Info.plist mod runs
    // last writes the same prompt (the localized ones come from locales/).
    // Videos record without audio: `microphonePermission` is left unset for the same
    // reason as expo-audio's (`false` would delete the string
    // expo-image-picker adds), and `recordAudioAndroid: false` keeps this
    // plugin from asking for RECORD_AUDIO. The barcode scanner stays on: it
    // is what reads the code.
    [
      'expo-camera',
      {
        cameraPermission: CAMERA_PERMISSION,
        recordAudioAndroid: false,
        barcodeScannerEnabled: true,
      },
    ],
    // Leaves expo-camera's unused document scanner (Google's
    // play-services-mlkit-document-scanner) out of the Android app: sets
    // expo-camera's own gradle switch and excludes the artifact the prebuilt
    // AAR pulls in regardless. Android-only, deterministic.
    './plugins/with-android-camera-no-document-scanner',
  ];
}

module.exports = { cameraPlugins, PHOTO_LIBRARY_INFO_PLIST };
