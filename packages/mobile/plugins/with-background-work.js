const {
  AndroidConfig,
  createRunOncePlugin,
  withAndroidManifest,
  withEntitlementsPlist,
  withInfoPlist,
} = require('expo/config-plugins');

// What modules/background-work needs to keep the app running while the climber's posts are made ready and go up: on
// iOS 26 a BGContinuedProcessingTask, on Android 14 a user-initiated data transfer job. Idempotent: re-running prebuild
// sets the same keys to the same values.

// Background GPU Access, so a post's on-phone cut carries on with the phone locked on devices whose
// BGTaskScheduler.supportedResources has the GPU. Off until the capability is enabled on the com.boardsesh.app App ID
// and the provisioning profile is made again with it: signing fails without both. Turning it on is the `gpu` option
// in app.config.ts. Until then uploads carry on in the background and the cut waits for the app.
const GPU_ENTITLEMENT = 'com.apple.developer.background-tasks.continued-processing.gpu';
// Read by BackgroundWorkModule.swift: it asks for the GPU only when this is true.
const GPU_INFO_KEY = 'BoardseshBackgroundGpu';

// Background Inference (iOS 27), so the check of how videos end can read poses on the Neural Engine with the phone
// locked. Apple requires it "for any Neural Engine access while your app is in the background". Off until the
// capability is enabled on the App ID and the profile is made again, as for the GPU: signing fails without both.
// Turning it on is the `inference` option in app.config.ts. Until then the check reads on the CPU in the background.
const INFERENCE_ENTITLEMENT = 'com.apple.developer.background-tasks.continued-processing.inference';
// Read by modules/attempt-storage/ios/PoseCompute.swift: it picks the Neural Engine behind only when this is true.
const INFERENCE_INFO_KEY = 'BoardseshBackgroundInference';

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
 * @param {Record<string, unknown>} entitlements
 * @param {boolean} inference
 */
function setInferenceEntitlement(entitlements, inference) {
  if (inference) {
    entitlements[INFERENCE_ENTITLEMENT] = true;
  } else {
    delete entitlements[INFERENCE_ENTITLEMENT];
  }
  return entitlements;
}

/**
 * @param {Record<string, unknown>} infoPlist
 * @param {boolean} gpu
 * @param {boolean} [inference]
 */
function setInfoPlist(infoPlist, gpu, inference = false) {
  const existing = Array.isArray(infoPlist.BGTaskSchedulerPermittedIdentifiers)
    ? infoPlist.BGTaskSchedulerPermittedIdentifiers
    : [];
  infoPlist.BGTaskSchedulerPermittedIdentifiers = existing.includes(POSTING_IDENTIFIERS)
    ? existing
    : [...existing, POSTING_IDENTIFIERS];
  infoPlist[GPU_INFO_KEY] = gpu;
  infoPlist[INFERENCE_INFO_KEY] = inference;
  return infoPlist;
}

// Android 14's user-initiated job: the service that the system binds, and the normal (install-time, no prompt)
// permission to schedule it. The permission is here and not in app.config.ts's android.permissions so the whole of
// it is in one place. Android 13 and older ignore both: the module never schedules there.
const JOB_SERVICE = 'com.boardsesh.backgroundwork.PostingJobService';
const JOB_PERMISSION = 'android.permission.RUN_USER_INITIATED_JOBS';
const BIND_JOB_SERVICE = 'android.permission.BIND_JOB_SERVICE';

/**
 * Adds the job service and the permission to the generated AndroidManifest.xml. Keyed on the names, so a second
 * prebuild changes nothing.
 *
 * @param {import('@expo/config-plugins').AndroidConfig.Manifest.AndroidManifest} androidManifest
 */
function addPostingJob(androidManifest) {
  AndroidConfig.Permissions.ensurePermission(androidManifest, JOB_PERMISSION);
  const application = AndroidConfig.Manifest.getMainApplicationOrThrow(androidManifest);
  application.service = application.service ?? [];
  if (!application.service.some((entry) => entry?.$?.['android:name'] === JOB_SERVICE)) {
    // BIND_JOB_SERVICE: without it the system ignores the service. Not exported: only the system starts it.
    application.service.push({
      $: { 'android:name': JOB_SERVICE, 'android:permission': BIND_JOB_SERVICE, 'android:exported': 'false' },
    });
  }
  return androidManifest;
}

/**
 * @param {import('expo/config').ExpoConfig} config
 * @param {{ gpu?: boolean; inference?: boolean } | undefined} options
 */
function withBackgroundWork(config, options) {
  const gpu = options?.gpu === true;
  const inference = options?.inference === true;
  const withEntitlement = withEntitlementsPlist(config, (modConfig) => {
    setGpuEntitlement(modConfig.modResults, gpu);
    setInferenceEntitlement(modConfig.modResults, inference);
    return modConfig;
  });
  const withIos = withInfoPlist(withEntitlement, (modConfig) => {
    setInfoPlist(modConfig.modResults, gpu, inference);
    return modConfig;
  });
  return withAndroidManifest(withIos, (modConfig) => {
    modConfig.modResults = addPostingJob(modConfig.modResults);
    return modConfig;
  });
}

module.exports = createRunOncePlugin(withBackgroundWork, 'with-background-work', '1.0.0');
module.exports.GPU_ENTITLEMENT = GPU_ENTITLEMENT;
module.exports.GPU_INFO_KEY = GPU_INFO_KEY;
module.exports.POSTING_IDENTIFIERS = POSTING_IDENTIFIERS;
module.exports.setGpuEntitlement = setGpuEntitlement;
module.exports.INFERENCE_ENTITLEMENT = INFERENCE_ENTITLEMENT;
module.exports.INFERENCE_INFO_KEY = INFERENCE_INFO_KEY;
module.exports.setInferenceEntitlement = setInferenceEntitlement;
module.exports.setInfoPlist = setInfoPlist;
module.exports.JOB_SERVICE = JOB_SERVICE;
module.exports.JOB_PERMISSION = JOB_PERMISSION;
module.exports.addPostingJob = addPostingJob;
