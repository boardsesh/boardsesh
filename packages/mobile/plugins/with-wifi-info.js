const { createRunOncePlugin, withEntitlementsPlist } = require('expo/config-plugins');

// Access Wi-Fi Information: without it iOS never says which network the phone is on, not even one this app added.
// modules/wifi-join reads it to see that a guest join worked, and gym arrival to know the gym by its Wi-Fi
// (docs/product/gym-arrival.md). iOS asks the climber nothing for it.
//
// The capability must be on for the com.boardsesh.app App ID, and the provisioning profile made again, before a build
// with this is signed (docs/operations/mobile-store-release.md). Registered for every build, never behind a variant:
// signing fails at once instead of in the one profile nobody tried.
const WIFI_INFO_ENTITLEMENT = 'com.apple.developer.networking.wifi-info';

/** @param {Record<string, unknown>} entitlements */
function setWifiInfoEntitlement(entitlements) {
  entitlements[WIFI_INFO_ENTITLEMENT] = true;
  return entitlements;
}

/** @param {import('expo/config').ExpoConfig} config */
function withWifiInfo(config) {
  return withEntitlementsPlist(config, (modConfig) => {
    modConfig.modResults = setWifiInfoEntitlement(modConfig.modResults);
    return modConfig;
  });
}

module.exports = createRunOncePlugin(withWifiInfo, 'with-wifi-info', '1.0.0');
module.exports.WIFI_INFO_ENTITLEMENT = WIFI_INFO_ENTITLEMENT;
module.exports.setWifiInfoEntitlement = setWifiInfoEntitlement;
