const { createRunOncePlugin, withMainActivity } = require('expo/config-plugins');

const MARKER = 'boardsesh-content-capture';

// Android 17's MainContentCaptureSession asks React Native for descriptions of
// captured views on the UI thread. Nested groups repeatedly walk the same
// descendants. Opt out at the activity level because capture v2 ignores view
// importance. Accessibility services and screenshots remain available.
function disableContentCapture(contents) {
  if (contents.includes(MARKER)) {
    return contents;
  }
  if (/\bfun\s+onPostCreate\s*\(/.test(contents)) {
    throw new Error('with-android-content-capture: integrate with the existing MainActivity.onPostCreate.');
  }
  const anchor = contents.match(/^([ \t]*)override fun onCreate\(/m);
  if (!anchor) {
    throw new Error('with-android-content-capture: missing MainActivity.onCreate.');
  }

  const indent = anchor[1];
  const guard = [
    `${indent}// ${MARKER}`,
    `${indent}@Suppress("DEPRECATION") // Supported while the app targets API 36.`,
    `${indent}private fun disableSystemContentCapture() {`,
    `${indent}  if (android.os.Build.VERSION.SDK_INT >= 37) {`,
    `${indent}    getSystemService(android.view.contentcapture.ContentCaptureManager::class.java)?.setContentCaptureEnabled(false)`,
    `${indent}  }`,
    `${indent}}`,
    '',
    `${indent}override fun onPostCreate(savedInstanceState: android.os.Bundle?) {`,
    `${indent}  // Set the opt-out flag before Android starts its capture session.`,
    `${indent}  disableSystemContentCapture()`,
    `${indent}  super.onPostCreate(savedInstanceState)`,
    `${indent}  // Disable the new session before first draw, without waiting for the service reply.`,
    `${indent}  disableSystemContentCapture()`,
    `${indent}}`,
    '',
    '',
  ].join('\n');
  return contents.slice(0, anchor.index) + guard + contents.slice(anchor.index);
}

function withAndroidContentCapture(config) {
  return withMainActivity(config, (modConfig) => {
    if (modConfig.modResults.language !== 'kt') {
      throw new Error('with-android-content-capture: expected a Kotlin MainActivity.');
    }
    modConfig.modResults.contents = disableContentCapture(modConfig.modResults.contents);
    return modConfig;
  });
}

module.exports = createRunOncePlugin(withAndroidContentCapture, 'with-android-content-capture', '1.0.0');
module.exports.disableContentCapture = disableContentCapture;
