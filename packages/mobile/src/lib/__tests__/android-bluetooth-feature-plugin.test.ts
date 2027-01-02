import { createRequire } from 'node:module';

import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);

type UsesFeature = {
  $: Record<string, string>;
};

type AndroidManifestShape = {
  manifest: {
    $?: Record<string, string>;
    'uses-feature'?: UsesFeature[];
    'uses-permission'?: UsesFeature[];
    'uses-permission-sdk-23'?: UsesFeature[];
  };
};

/** The single argument @expo/config-plugins hands a manifest mod. */
type ManifestModConfig = {
  modResults: AndroidManifestShape;
  modRequest: Record<string, unknown>;
  modRawConfig: Record<string, unknown>;
};

type ExpoConfigWithMods = {
  name: string;
  slug: string;
  mods?: {
    android?: {
      manifest?: (modConfig: ManifestModConfig) => Promise<ManifestModConfig>;
    };
  };
};

type BluetoothFeaturePlugin = ((config: ExpoConfigWithMods) => ExpoConfigWithMods) & {
  addBluetoothLeFeature(androidManifest: AndroidManifestShape): AndroidManifestShape;
  addCompanionDeviceFeature(androidManifest: AndroidManifestShape): AndroidManifestShape;
  removeNeverForLocationScanFlag(androidManifest: AndroidManifestShape): AndroidManifestShape;
  FEATURE_NAME: string;
  COMPANION_FEATURE_NAME: string;
  SCAN_PERMISSION_NAME: string;
};

const plugin = require('../../../plugins/with-android-bluetooth-feature.js') as BluetoothFeaturePlugin;

function emptyManifest(): AndroidManifestShape {
  return { manifest: { $: { 'xmlns:android': 'http://schemas.android.com/apk/res/android' } } };
}

describe.each([
  { feature: 'Bluetooth LE', add: plugin.addBluetoothLeFeature, name: plugin.FEATURE_NAME },
  { feature: "Android's device picker", add: plugin.addCompanionDeviceFeature, name: plugin.COMPANION_FEATURE_NAME },
])('the optional uses-feature for $feature', ({ add, name }) => {
  const entriesOf = (result: AndroidManifestShape) =>
    (result.manifest['uses-feature'] ?? []).filter((feature) => feature.$['android:name'] === name);

  it('is not required, so Play hides the app from nobody', () => {
    expect(entriesOf(add(emptyManifest()))).toEqual([{ $: { 'android:name': name, 'android:required': 'false' } }]);
  });

  it('keeps the features already there', () => {
    const camera = { $: { 'android:name': 'android.hardware.camera', 'android:required': 'false' } };
    const result = add({ manifest: { 'uses-feature': [camera] } });
    expect(result.manifest['uses-feature']).toContainEqual(camera);
    expect(entriesOf(result)).toHaveLength(1);
  });

  it('is added once however often the plugin runs', () => {
    expect(entriesOf(add(add(emptyManifest())))).toHaveLength(1);
  });
});

/** What Expo's base `android.permissions` mod leaves behind before our mod runs. */
function manifestWithBaseScanPermission(): AndroidManifestShape {
  return {
    manifest: {
      $: { 'xmlns:android': 'http://schemas.android.com/apk/res/android' },
      'uses-permission': [{ $: { 'android:name': plugin.SCAN_PERMISSION_NAME } }],
    },
  };
}

function scanPermissionOf(result: AndroidManifestShape): UsesFeature | undefined {
  return (result.manifest['uses-permission'] ?? []).find(
    (permission) => permission.$['android:name'] === plugin.SCAN_PERMISSION_NAME,
  );
}

describe('removeNeverForLocationScanFlag', () => {
  it('tells the manifest merger to drop the flag react-native-ble-plx declares', () => {
    // Leaving the flag out is not enough: the merger copies a library's
    // attribute onto the app's element, and ble-plx's manifest carries it.
    const scanPermission = scanPermissionOf(plugin.removeNeverForLocationScanFlag(manifestWithBaseScanPermission()));
    expect(scanPermission?.$).toEqual({
      'android:name': plugin.SCAN_PERMISSION_NAME,
      'tools:remove': 'android:usesPermissionFlags',
    });
  });

  it('takes the flag off an app manifest that already has it', () => {
    const result = plugin.removeNeverForLocationScanFlag({
      manifest: {
        ...emptyManifest().manifest,
        'uses-permission': [
          {
            $: { 'android:name': plugin.SCAN_PERMISSION_NAME, 'android:usesPermissionFlags': 'neverForLocation' },
          },
        ],
      },
    });
    expect(scanPermissionOf(result)?.$['android:usesPermissionFlags']).toBeUndefined();
  });

  it('declares BLUETOOTH_SCAN when nothing else has yet', () => {
    // Otherwise a change in mod order would bring the library's flag back silently.
    const result = plugin.removeNeverForLocationScanFlag(emptyManifest());
    expect(result.manifest['uses-permission']).toHaveLength(1);
    expect(scanPermissionOf(result)?.$['tools:remove']).toBe('android:usesPermissionFlags');
  });

  it('leaves one entry after a second pass', () => {
    const twice = plugin.removeNeverForLocationScanFlag(
      plugin.removeNeverForLocationScanFlag(manifestWithBaseScanPermission()),
    );
    expect(twice.manifest['uses-permission']).toHaveLength(1);
    expect(scanPermissionOf(twice)?.$['tools:remove']).toBe('android:usesPermissionFlags');
  });

  it('declares the tools namespace, without which the build fails', () => {
    const result = plugin.removeNeverForLocationScanFlag(manifestWithBaseScanPermission());
    expect(result.manifest.$?.['xmlns:tools']).toBe('http://schemas.android.com/tools');
  });
});

/**
 * Runs the android manifest mod the way prebuild does. The tests above call the
 * transforms directly, so this is the only thing that notices one of them
 * falling out of `withAndroidBluetoothFeature`.
 */
async function runPluginManifestMod(androidManifest: AndroidManifestShape): Promise<AndroidManifestShape> {
  const config = plugin({ name: 'Boardsesh', slug: 'boardsesh' });
  const manifestMod = config.mods?.android?.manifest;
  if (!manifestMod) {
    throw new Error('the plugin did not register an android.manifest mod');
  }

  const result = await manifestMod({ modResults: androidManifest, modRequest: {}, modRawConfig: {} });
  return result.modResults;
}

describe('withAndroidBluetoothFeature (the plugin as prebuild runs it)', () => {
  it('applies all three changes to one manifest', async () => {
    const modResults = await runPluginManifestMod(manifestWithBaseScanPermission());

    expect((modResults.manifest['uses-feature'] ?? []).map((feature) => feature.$)).toEqual([
      { 'android:name': plugin.FEATURE_NAME, 'android:required': 'false' },
      { 'android:name': plugin.COMPANION_FEATURE_NAME, 'android:required': 'false' },
    ]);
    expect(scanPermissionOf(modResults)?.$['tools:remove']).toBe('android:usesPermissionFlags');
    expect(modResults.manifest.$?.['xmlns:tools']).toBe('http://schemas.android.com/tools');
  });

  it('never caps or flags a location permission: the gym finder and the scan both need it on Android 12+', async () => {
    const location = ['android.permission.ACCESS_FINE_LOCATION', 'android.permission.ACCESS_COARSE_LOCATION'].map(
      (name) => ({ $: { 'android:name': name } }),
    );
    const modResults = await runPluginManifestMod({
      manifest: {
        ...emptyManifest().manifest,
        'uses-permission': [{ $: { 'android:name': plugin.SCAN_PERMISSION_NAME } }, ...structuredClone(location)],
        'uses-permission-sdk-23': structuredClone(location.slice(0, 1)),
      },
    });

    expect(modResults.manifest['uses-permission']?.slice(1)).toEqual(location);
    expect(modResults.manifest['uses-permission-sdk-23']).toEqual(location.slice(0, 1));
  });
});
