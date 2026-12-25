import { createRequire } from 'node:module';

import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);

type ShareIntentPlugin = {
  addShareIntentHandling: (contents: string) => string;
  MARKER: string;
};
type OrientationPlugin = { addTabletOrientation: (contents: string) => string };

const { addShareIntentHandling, MARKER } =
  require('../../../plugins/with-android-share-intent.js') as ShareIntentPlugin;
const { addTabletOrientation } = require('../../../plugins/with-android-tablet-orientation.js') as OrientationPlugin;

const MAIN_ACTIVITY = `package com.boardsesh.app

import android.os.Bundle
import com.facebook.react.ReactActivity

class MainActivity : ReactActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    setTheme(R.style.AppTheme);
    super.onCreate(null)
  }

  override fun getMainComponentName(): String = "main"
}
`;

describe('with-android-share-intent', () => {
  it('drops the share an activity came back with, before Expo reads it', () => {
    const result = addShareIntentHandling(MAIN_ACTIVITY);

    // expo-share-intent takes the intent inside super.onCreate, so the check has to come first.
    expect(result).toContain(`    setTheme(R.style.AppTheme);
    // A saved state means that this activity was here before, and its share was dealt with then.
    if (savedInstanceState != null && intent?.action == android.content.Intent.ACTION_SEND) {
      intent = android.content.Intent(android.content.Intent.ACTION_MAIN)
    }
    super.onCreate(null)
`);
  });

  it('keeps a share that comes before JS can hear about it', () => {
    expect(addShareIntentHandling(MAIN_ACTIVITY))
      .toContain(`  override fun onNewIntent(intent: android.content.Intent) {
    expo.modules.shareintent.ExpoShareIntentSingleton.keepUntilAsked(intent)
    super.onNewIntent(intent)
  }

  override fun onCreate(savedInstanceState: Bundle?) {
`);
  });

  it('works on the same activity as the tablet plugin, in either order', () => {
    const shareFirst = addTabletOrientation(addShareIntentHandling(MAIN_ACTIVITY));
    const tabletFirst = addShareIntentHandling(addTabletOrientation(MAIN_ACTIVITY));

    expect(shareFirst).toBe(tabletFirst);
    expect(shareFirst.indexOf('savedInstanceState != null')).toBeLessThan(shareFirst.indexOf('super.onCreate(null)'));
    expect(shareFirst.indexOf('super.onCreate(null)')).toBeLessThan(shareFirst.indexOf('smallestScreenWidthDp'));
  });

  it('changes nothing the second time', () => {
    const once = addShareIntentHandling(MAIN_ACTIVITY);

    expect(addShareIntentHandling(once)).toBe(once);
    expect(once.split(MARKER)).toHaveLength(2);
  });

  it('stops the build when the template no longer has what it hooks into', () => {
    expect(() => addShareIntentHandling('class MainActivity : ReactActivity() {\n}\n')).toThrow(/onCreate/);
    expect(() => addShareIntentHandling(MAIN_ACTIVITY.replace('super.onCreate(null)', ''))).toThrow(/onCreate/);
  });

  it('stops the build when something else hears about new intents too', () => {
    const taken = MAIN_ACTIVITY.replace(
      '  override fun getMain',
      '  override fun onNewIntent(intent: Intent) {}\n\n  override fun getMain',
    );

    expect(() => addShareIntentHandling(taken)).toThrow(/onNewIntent/);
  });
});
