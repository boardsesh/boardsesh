// A shared video (#9081). Without this patch the iOS extension can run out of memory on a frame of it and
// never close, a video that comes with words is lost, the app crashes when a link and a video follow each
// other, and Android copies all of a video on the main thread and loses a share that has to start the app or
// make its activity again. None of it shows in a type check.
const SHARE_INTENT = 'expo-share-intent';
const PATCHED_KEY = 'expo-share-intent@9.0.0';
const ANDROID = 'android/src/main/java/expo/modules/shareintent';

export const expoShareIntentPatchRules = [
  {
    package: SHARE_INTENT,
    file: 'plugin/build/ios/ShareExtensionViewController.swift',
    sentinels: [
      'nonisolated static func keepVideo(at source: URL?, group: String) -> SharedMediaFile {',
      'let video = Self.keepVideo(at: source, group: group)',
      'if size > 0 && size <= largestVideoBytes && free - Int64(size) > Int64(leaveFreeBytes) {',
      'if media.count > 1 && hasVideo && !hasLink {',
      'if media.count == 1 && hasVideo && !hasLink',
    ],
    forbiddenSubstrings: ['AVAssetImageGenerator'],
    patchedKey: PATCHED_KEY,
  },
  {
    package: SHARE_INTENT,
    file: 'plugin/build/ios/writeIosShareExtensionFiles.js',
    sentinels: ['NSPrivacyAccessedAPICategoryDiskSpace'],
    patchedKey: PATCHED_KEY,
  },
  {
    package: SHARE_INTENT,
    file: 'ios/ExpoShareIntentModule.swift',
    sentinels: [
      'guard let sharedArray = decodeMedia(data: json) else { return "empty" }',
      'guard let sharedArray = decodeWebUrl(data: json) else { return "empty" }',
    ],
    forbiddenSubstrings: ['return encodedData!', 'let sharedArray = decodeMedia(data: json)\n'],
    patchedKey: PATCHED_KEY,
  },
  {
    package: SHARE_INTENT,
    file: `${ANDROID}/ExpoShareIntentModule.kt`,
    sentinels: [
      'private fun getVideoInfo(uri: Uri, type: String): Map<String, String?> {',
      'if (uri != null && intent.type!!.startsWith("video/")) {',
      'instance?.appContext?.backgroundCoroutineScope?.launch {',
      'listOf(getVideoInfo(uri, type))',
      '?.use { it.statSize }?.takeIf { it >= 0 }?.toString()',
      'ExpoShareIntentSingleton.hasAsked = true',
      'if (ExpoShareIntentSingleton.hasAsked) {',
      'val kept = ExpoShareIntentSingleton.take()',
      'val share = if (it.action == Intent.ACTION_SEND) ExpoShareIntentSingleton.take() else it',
    ],
    // Reading it without taking it out is how one share would be handled twice. Clearing it is how a share
    // that nobody has seen yet would be lost.
    forbiddenSubstrings: ['ExpoShareIntentSingleton.intent!!', 'ExpoShareIntentSingleton.intent = null'],
    patchedKey: PATCHED_KEY,
  },
  {
    // MainActivity calls this one: plugins/with-android-share-intent.js.
    package: SHARE_INTENT,
    file: `${ANDROID}/ExpoShareIntentSingleton.kt`,
    sentinels: ['@Synchronized fun keepUntilAsked(newIntent: Intent) {', '@Synchronized fun take(): Intent? {'],
    forbiddenSubstrings: ['!hasAsked'],
    patchedKey: PATCHED_KEY,
  },
  {
    package: SHARE_INTENT,
    file: `${ANDROID}/ExpoShareIntentReactActivityLifecycleListener.kt`,
    sentinels: ['(flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0'],
    patchedKey: PATCHED_KEY,
  },
];
