const { createRunOncePlugin, withEntitlementsPlist, withInfoPlist } = require('expo/config-plugins');

// What modules/background-work needs to ask iOS 26 to keep the app running while the climber's posts are made ready
// and go up (BGContinuedProcessingTask). Idempotent: re-running prebuild sets the same keys to the same values.

// Background GPU Access, so a post's on-phone cut carries on with the phone locked on devices whose
// BGTaskScheduler.supportedResources has the GPU. The capability must also be enabled on the com.boardsesh.app App ID
// and be in its provisioning profile, or signing fails. ios-testflight-rn.yml checks the profile before it builds.
const GPU_ENTITLEMENT = 'com.apple.developer.background-tasks.continued-processing.gpu';

// The module registers one identifier per task under this wildcard, right before it submits the request. Apple's
// wildcard form is the bundle id, a name, then `.*`. No UIBackgroundModes entry goes with it.
const POSTING_IDENTIFIERS = '$(PRODUCT_BUNDLE_IDENTIFIER).posting.*';

/** @param {Record<string, unknown>} entitlements */
function addGpuEntitlement(entitlements) {
  entitlements[GPU_ENTITLEMENT] = true;
  return entitlements;
}

/** @param {Record<string, unknown>} infoPlist */
function addPostingIdentifiers(infoPlist) {
  const existing = Array.isArray(infoPlist.BGTaskSchedulerPermittedIdentifiers)
    ? infoPlist.BGTaskSchedulerPermittedIdentifiers
    : [];
  infoPlist.BGTaskSchedulerPermittedIdentifiers = existing.includes(POSTING_IDENTIFIERS)
    ? existing
    : [...existing, POSTING_IDENTIFIERS];
  return infoPlist;
}

function withBackgroundWork(config) {
  const withEntitlement = withEntitlementsPlist(config, (modConfig) => {
    addGpuEntitlement(modConfig.modResults);
    return modConfig;
  });
  return withInfoPlist(withEntitlement, (modConfig) => {
    addPostingIdentifiers(modConfig.modResults);
    return modConfig;
  });
}

module.exports = createRunOncePlugin(withBackgroundWork, 'with-background-work', '1.0.0');
module.exports.GPU_ENTITLEMENT = GPU_ENTITLEMENT;
module.exports.POSTING_IDENTIFIERS = POSTING_IDENTIFIERS;
module.exports.addGpuEntitlement = addGpuEntitlement;
module.exports.addPostingIdentifiers = addPostingIdentifiers;
