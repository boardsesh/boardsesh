import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { ConfigContext } from 'expo/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import createExpoConfig from '../../../app.config';

const require = createRequire(import.meta.url);
const { disableContentCapture } = require('../../../plugins/with-android-content-capture.js') as {
  disableContentCapture: (contents: string) => string;
};
const { addShareIntentHandling } = require('../../../plugins/with-android-share-intent.js') as {
  addShareIntentHandling: (contents: string) => string;
};
const { addTabletOrientation } = require('../../../plugins/with-android-tablet-orientation.js') as {
  addTabletOrientation: (contents: string) => string;
};

const MAIN_ACTIVITY = `class MainActivity : ReactActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(null)
  }
}`;

afterEach(() => vi.unstubAllEnvs());

describe('Android 17 content capture', () => {
  it('opts out only on Android 17+ and tolerates a missing system service', () => {
    const result = disableContentCapture(MAIN_ACTIVITY);
    expect(result).toContain('if (android.os.Build.VERSION.SDK_INT >= 37) {');
    expect(result).toContain(
      'getSystemService(android.view.contentcapture.ContentCaptureManager::class.java)?.setContentCaptureEnabled(false)',
    );
    expect(result).not.toMatch(/FLAG_SECURE|importantForAccessibility/);
  });

  it('opts out before session startup and immediately disables the newly created session', () => {
    const result = disableContentCapture(MAIN_ACTIVITY);
    const lifecycle = result.slice(
      result.indexOf('override fun onPostCreate'),
      result.indexOf('override fun onCreate'),
    );
    expect(
      lifecycle
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.endsWith(')')),
    ).toEqual([
      'disableSystemContentCapture()',
      'super.onPostCreate(savedInstanceState)',
      'disableSystemContentCapture()',
    ]);
  });

  it('survives the other activity plugins and a second prebuild', () => {
    const shared = addShareIntentHandling(MAIN_ACTIVITY);
    const result = addTabletOrientation(disableContentCapture(shared));
    expect(disableContentCapture(result)).toBe(result);
    expect(result.match(/setContentCaptureEnabled/g)).toHaveLength(1);
    expect(result.indexOf('savedInstanceState != null')).toBeLessThan(result.indexOf('super.onCreate(null)'));
    expect(result).toContain('smallestScreenWidthDp');
  });

  it('fails prebuild if the activity template loses its hook', () => {
    expect(() => disableContentCapture('class MainActivity : ReactActivity()')).toThrow(/onCreate/);
    const existing = MAIN_ACTIVITY.replace('fun onCreate', 'fun onPostCreate');
    expect(() => disableContentCapture(existing)).toThrow(/existing MainActivity.onPostCreate/);
  });

  it('ships in the app and calls an API that still honors our target SDK', () => {
    vi.stubEnv('TAILSCALE_HOSTS', '');
    const config = createExpoConfig({
      config: { name: 'Boardsesh', slug: 'boardsesh' },
      projectRoot: fileURLToPath(new URL('../../..', import.meta.url)),
    } as ConfigContext);
    expect(config.plugins).toContain('./plugins/with-android-content-capture');

    const reactNativeRoot = dirname(require.resolve('react-native/package.json'));
    const versions = readFileSync(join(reactNativeRoot, 'gradle', 'libs.versions.toml'), 'utf8');
    const targetSdk = Number(/^targetSdk = "(\d+)"/m.exec(versions)?.[1]);
    expect(targetSdk, 'At target 37 Android ignores setContentCaptureEnabled. Revisit the ANR fix.').toBeLessThan(37);
  });
});
