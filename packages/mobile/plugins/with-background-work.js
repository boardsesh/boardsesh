const { createRunOncePlugin, withEntitlementsPlist, withInfoPlist } = require('expo/config-plugins');

// What modules/background-work needs to ask iOS 26 to keep the app running while the climber's posts are made ready
// and go up (BGContinuedProcessingTask). Idempotent: re-running prebuild sets the same keys to the same values.

// Background GPU Access, so a post's on-phone cut carries on with the phone locked on devices whose
// BGTaskScheduler.supportedResources has the GPU. Off until the capability is enabled on the com.boardsesh.app App ID
// and the provisioning profile is made again with it: signing fails without both. Turning it on is the `gpu` option
// in app.config.ts. Until then uploads carry on in the background and the cut waits for the app.
const GPU_ENTITLEMENT = 'com.apple.developer.background-tasks.continued-processing.gpu';
// Read by BackgroundWorkModule.swift: it asks for the GPU only when this is true.
const GPU_INFO_KEY = 'BoardseshBackgroundGpu';

// The module registers one identifier per task under this wildcard, right before it submits the request. Apple's
// wildcard form is the bundle id, a name, then `.*`. No UIBackgroundModes entry goes with it.
const POSTING_IDENTIFIERS = '$(PRODUCT_BUNDLE_IDENTIFIER).posting.*';

/**
 * @param {Record<string, unknown>} entitlements
 * @param {boolean} gpu
 */
function setGpuEntitlement(entitlements, gpu) {
  if (gpu) {
    entitlements[GPU_ENTITLEMENT] = true;
  } else {
    delete entitlements[GPU_ENTITLEMENT];
  }
  return entitlements;
}

/**
 * @param {Record<string, unknown>} infoPlist
 * @param {boolean} gpu
 */
function setInfoPlist(infoPlist, gpu) {
  const existing = Array.isArray(infoPlist.BGTaskSchedulerPermittedIdentifiers)
    ? infoPlist.BGTaskSchedulerPermittedIdentifiers
    : [];
  infoPlist.BGTaskSchedulerPermittedIdentifiers = existing.includes(POSTING_IDENTIFIERS)
    ? existing
    : [...existing, POSTING_IDENTIFIERS];
  infoPlist[GPU_INFO_KEY] = gpu;
  return infoPlist;
}

/**
 * @param {import('expo/config').ExpoConfig} config
 * @param {{ gpu?: boolean } | undefined} options
 */
function withBackgroundWork(config, options) {
  const gpu = options?.gpu === true;
  const withEntitlement = withEntitlementsPlist(config, (modConfig) => {
    setGpuEntitlement(modConfig.modResults, gpu);
    return modConfig;
  });
  return withInfoPlist(withEntitlement, (modConfig) => {
    setInfoPlist(modConfig.modResults, gpu);
    return modConfig;
  });
}

module.exports = createRunOncePlugin(withBackgroundWork, 'with-background-work', '1.0.0');
module.exports.GPU_ENTITLEMENT = GPU_ENTITLEMENT;
module.exports.GPU_INFO_KEY = GPU_INFO_KEY;
module.exports.POSTING_IDENTIFIERS = POSTING_IDENTIFIERS;
module.exports.setGpuEntitlement = setGpuEntitlement;
module.exports.setInfoPlist = setInfoPlist;
