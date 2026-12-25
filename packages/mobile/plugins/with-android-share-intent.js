const { createRunOncePlugin, withMainActivity } = require('expo/config-plugins');

// Marker so a second prebuild pass (or a double-registered plugin) is a no-op.
const MARKER = 'boardsesh-share-intent';

/**
 * Two things about a share on Android that only MainActivity can see. They apply when Android closed the app
 * to free memory but kept its task, or closed only the activity, for a new font size for example. The task
 * then brings the activity back with the intent it was first made with, and with a saved state.
 *
 * 1. If that first intent was a share, it was dealt with already. Without this, opening Boardsesh from its
 *    icon would copy last week's video again and ask for its climb. The check in the patched
 *    ExpoShareIntentReactActivityLifecycleListener.kt sees only a task that was finished.
 * 2. If it is a new share that brings the app back, it comes as a new intent straight after. JS isn't running
 *    yet, or the new activity hasn't loaded, so React Native and Expo both drop it. The patched
 *    ExpoShareIntentSingleton.kt keeps it.
 *
 * Kotlin only (Expo templates). Names are fully qualified so that no import is needed. A pure string change
 * for testability, and idempotent through the marker.
 *
 * @param {string} contents MainActivity.kt source
 * @returns {string}
 */
function addShareIntentHandling(contents) {
  if (contents.includes(MARKER)) {
    return contents;
  }
  if (contents.includes('fun onNewIntent(')) {
    throw new Error(
      'with-android-share-intent: MainActivity has an `onNewIntent` already. Call keepUntilAsked from that one.',
    );
  }
  const onCreate = contents.match(/^([ \t]*)override fun onCreate\(savedInstanceState: Bundle\?\) \{[ \t]*$/m);
  const superOnCreate = contents.match(/^([ \t]*)super\.onCreate\(.*\)[ \t]*$/m);
  if (!onCreate || !superOnCreate || superOnCreate.index < onCreate.index) {
    throw new Error(
      'with-android-share-intent: could not find `onCreate` and its `super.onCreate(...)` in MainActivity. ' +
        'The Expo template may have changed; update the anchors.',
    );
  }

  const outer = onCreate[1];
  const newIntent = [
    `${outer}// ${MARKER}: keeps a share that comes before JS can hear about it.`,
    `${outer}override fun onNewIntent(intent: android.content.Intent) {`,
    `${outer}  expo.modules.shareintent.ExpoShareIntentSingleton.keepUntilAsked(intent)`,
    `${outer}  super.onNewIntent(intent)`,
    `${outer}}`,
    '',
    '',
  ].join('\n');

  const inner = superOnCreate[1];
  const oldShare = [
    `${inner}// A saved state means that this activity was here before, and its share was dealt with then.`,
    `${inner}if (savedInstanceState != null && intent?.action == android.content.Intent.ACTION_SEND) {`,
    `${inner}  intent = android.content.Intent(android.content.Intent.ACTION_MAIN)`,
    `${inner}}`,
    '',
  ].join('\n');

  return (
    contents.slice(0, onCreate.index) +
    newIntent +
    contents.slice(onCreate.index, superOnCreate.index) +
    oldShare +
    contents.slice(superOnCreate.index)
  );
}

function withAndroidShareIntent(config) {
  return withMainActivity(config, (modConfig) => {
    if (modConfig.modResults.language !== 'kt') {
      throw new Error(
        `with-android-share-intent: expected a Kotlin MainActivity, got '${modConfig.modResults.language}'.`,
      );
    }
    modConfig.modResults.contents = addShareIntentHandling(modConfig.modResults.contents);
    return modConfig;
  });
}

module.exports = createRunOncePlugin(withAndroidShareIntent, 'with-android-share-intent', '1.0.0');
module.exports.addShareIntentHandling = addShareIntentHandling;
module.exports.MARKER = MARKER;
