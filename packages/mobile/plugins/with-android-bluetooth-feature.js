const { AndroidConfig, createRunOncePlugin, withAndroidManifest } = require('expo/config-plugins');

// Owns the app's Android Bluetooth manifest bits:
//   1. the optional `<uses-feature>` declarations for Bluetooth LE and for
//      Android's own device picker (CompanionDeviceManager), and
//   2. taking `neverForLocation` off `<uses-permission BLUETOOTH_SCAN>`.
// None of them is expressible through `app.config.ts`'s `android.permissions`
// list.

// Declares BLE as a *recommended* (not required) hardware feature. Play uses
// <uses-feature> for store filtering and device-catalogue ranking. We use
// required="false" on purpose: the app is fully usable without a board (browse
// climbs, manage the queue, view the logbook), so required="true" would
// needlessly hide the listing from BLE-less devices and emulators and drag down
// the Play pre-launch report. The boolean lives in an attribute so the marker
// is the feature name itself — re-running prebuild finds it and no-ops.
const FEATURE_NAME = 'android.hardware.bluetooth_le';

// Android's own device picker, which modules/companion-pairing opens for a
// climber who keeps location off. The system refuses the call unless the app
// declares the feature. Optional, like BLE: the module checks for it first.
const COMPANION_FEATURE_NAME = 'android.software.companion_device_setup';

const SCAN_PERMISSION_NAME = 'android.permission.BLUETOOTH_SCAN';

/**
 * Adds `<uses-feature android:name="…" android:required="false" />` to the
 * parsed AndroidManifest. Idempotent: a second pass (or a double-registered
 * plugin) leaves the manifest unchanged. Pure transform over the
 * @expo/config-plugins manifest object for testability.
 *
 * @param {{ manifest: { 'uses-feature'?: Array<{ $: Record<string, string> }> } }} androidManifest
 * @param {string} featureName
 * @returns {typeof androidManifest}
 */
function addOptionalFeature(androidManifest, featureName) {
  const manifest = androidManifest.manifest;
  const usesFeature = manifest['uses-feature'] ?? [];

  const alreadyDeclared = usesFeature.some((feature) => feature?.$?.['android:name'] === featureName);
  if (alreadyDeclared) {
    return androidManifest;
  }

  usesFeature.push({
    $: {
      'android:name': featureName,
      'android:required': 'false',
    },
  });
  manifest['uses-feature'] = usesFeature;

  return androidManifest;
}

/** @param {Parameters<typeof addOptionalFeature>[0]} androidManifest */
function addBluetoothLeFeature(androidManifest) {
  return addOptionalFeature(androidManifest, FEATURE_NAME);
}

/** @param {Parameters<typeof addOptionalFeature>[0]} androidManifest */
function addCompanionDeviceFeature(androidManifest) {
  return addOptionalFeature(androidManifest, COMPANION_FEATURE_NAME);
}

/**
 * Takes `android:usesPermissionFlags="neverForLocation"` off `BLUETOOTH_SCAN`.
 *
 * The flag promises Android that no scan result is ever used to tell where the
 * phone is. Android then drops every beacon frame before the app sees it, and
 * a gym's beacons are exactly that: a way to tell where the phone is.
 *
 * Not setting the flag is not enough. react-native-ble-plx declares
 * `BLUETOOTH_SCAN` with the flag in its own library manifest, and the manifest
 * merger copies a library's attribute onto the app's element when the app's
 * doesn't carry it. `tools:remove` is the merger's way to say no to one
 * attribute (checked against merger 32.3.1: without it the merged manifest
 * still has the flag).
 *
 * The cost: on Android 12+ a scan now needs precise location allowed and
 * Location switched on. A climber who keeps either off is served by
 * src/lib/ble/android-scan-access.ts and modules/companion-pairing, which read
 * the flag off the installed app, so JS never has to guess which build it is in.
 *
 * Find-or-create rather than find-only, so it holds whatever Expo's base
 * permissions mod has declared by the time this runs. Location permissions are
 * never touched here: they stay uncapped on purpose.
 *
 * @param {{ manifest: { $?: Record<string, string>, 'uses-permission'?: Array<{ $: Record<string, string> }> } }} androidManifest
 * @returns {typeof androidManifest}
 */
function removeNeverForLocationScanFlag(androidManifest) {
  // A tools: attribute without the tools namespace on <manifest> fails the build.
  const withTools = AndroidConfig.Manifest.ensureToolsAvailable(androidManifest);
  const manifest = withTools.manifest;
  const usesPermission = manifest['uses-permission'] ?? [];

  let scanPermission = usesPermission.find((permission) => permission?.$?.['android:name'] === SCAN_PERMISSION_NAME);
  if (!scanPermission) {
    scanPermission = { $: { 'android:name': SCAN_PERMISSION_NAME } };
    usesPermission.push(scanPermission);
    manifest['uses-permission'] = usesPermission;
  }

  delete scanPermission.$['android:usesPermissionFlags'];
  scanPermission.$['tools:remove'] = 'android:usesPermissionFlags';

  return withTools;
}

function withAndroidBluetoothFeature(config) {
  return withAndroidManifest(config, (modConfig) => {
    modConfig.modResults = addBluetoothLeFeature(modConfig.modResults);
    modConfig.modResults = addCompanionDeviceFeature(modConfig.modResults);
    modConfig.modResults = removeNeverForLocationScanFlag(modConfig.modResults);
    return modConfig;
  });
}

module.exports = createRunOncePlugin(withAndroidBluetoothFeature, 'with-android-bluetooth-feature', '1.2.0');
module.exports.addBluetoothLeFeature = addBluetoothLeFeature;
module.exports.addCompanionDeviceFeature = addCompanionDeviceFeature;
module.exports.removeNeverForLocationScanFlag = removeNeverForLocationScanFlag;
module.exports.FEATURE_NAME = FEATURE_NAME;
module.exports.COMPANION_FEATURE_NAME = COMPANION_FEATURE_NAME;
module.exports.SCAN_PERMISSION_NAME = SCAN_PERMISSION_NAME;
