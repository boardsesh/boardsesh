const {
  AndroidConfig,
  createRunOncePlugin,
  withAndroidManifest,
  withEntitlementsPlist,
  withInfoPlist,
} = require('expo/config-plugins');

// What modules/background-work needs to keep the app running for long work the climber started: on iOS 26 a
// BGContinuedProcessingTask, on Android 14 a user-initiated data transfer job, and on every Android a foreground service
// for work on the phone itself. Idempotent: re-running prebuild sets the same keys to the same values.

// The app's provisioning profile must include each capability enabled in app.config.ts.
// Background GPU Access lets a cut continue when BGTaskScheduler offers the GPU and accepts the request.
const GPU_ENTITLEMENT = 'com.apple.developer.background-tasks.continued-processing.gpu';
// Read by BackgroundWorkModule.swift: it asks for the GPU only when this is true.
const GPU_INFO_KEY = 'BoardseshBackgroundGpu';

// Background Inference lets Vision use the Neural Engine on iOS 27 while the phone is locked.
// iOS 26 and Vision stages without a Neural Engine still use the CPU in the background.
const INFERENCE_ENTITLEMENT = 'com.apple.developer.background-tasks.continued-processing.inference';
// Read by modules/attempt-storage/ios/PoseCompute.swift: it picks the Neural Engine behind only when this is true.
const INFERENCE_INFO_KEY = 'BoardseshBackgroundInference';

// The module registers one identifier per task under this wildcard, right before it submits the request. Apple's
// wildcard form is the bundle id, a name, then `.*`. No UIBackgroundModes entry goes with it.
const WORK_IDENTIFIERS = '$(PRODUCT_BUNDLE_IDENTIFIER).work.*';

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
  infoPlist.BGTaskSchedulerPermittedIdentifiers = existing.includes(WORK_IDENTIFIERS)
    ? existing
    : [...existing, WORK_IDENTIFIERS];
  infoPlist[GPU_INFO_KEY] = gpu;
  infoPlist[INFERENCE_INFO_KEY] = inference;
  return infoPlist;
}

// Android 14's user-initiated job: the service that the system binds, and the normal (install-time, no prompt)
// permission to schedule it. The permission is here and not in app.config.ts's android.permissions so the whole of
// it is in one place. Android 13 and older ignore the permission, and the module never schedules this job there.
const JOB_SERVICE = 'com.boardsesh.backgroundwork.WorkJobService';
// Sends the parts of a video with the app closed. Android 13 and older run it as an ordinary job.
const UPLOAD_JOB_SERVICE = 'com.boardsesh.backgroundwork.upload.UploadJobService';
// Hears a tap on the button of the job's notification.
const ACTION_RECEIVER = 'com.boardsesh.backgroundwork.WorkActionReceiver';
const JOB_PERMISSION = 'android.permission.RUN_USER_INITIATED_JOBS';
const BIND_JOB_SERVICE = 'android.permission.BIND_JOB_SERVICE';

// The foreground service for work that needs no network. `mediaProcessing` (Android 15 and later) is for photos and
// videos, `dataSync` for other local work and for older versions (`ServiceTypes` in WorkNeeds.kt picks). A kind that
// startForeground names must be in the manifest with its permission. Each one also needs a declaration in the Play
// Console: docs/operations/mobile-store-release.md. The plain FOREGROUND_SERVICE permission is there for the board
// session too, in app.config.ts. WAKE_LOCK keeps the processor going with the screen off, which the service doesn't.
const FOREGROUND_SERVICE = 'com.boardsesh.backgroundwork.WorkForegroundService';
const FOREGROUND_SERVICE_TYPES = 'dataSync|mediaProcessing';
const FOREGROUND_SERVICE_PERMISSIONS = [
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_DATA_SYNC',
  'android.permission.FOREGROUND_SERVICE_MEDIA_PROCESSING',
  'android.permission.WAKE_LOCK',
];

/**
 * Adds the job services, the receiver for the notification's button and the permission to the generated
 * AndroidManifest.xml. Keyed on the names, so a second prebuild changes nothing.
 *
 * @param {import('@expo/config-plugins').AndroidConfig.Manifest.AndroidManifest} androidManifest
 */
function addWorkJob(androidManifest) {
  AndroidConfig.Permissions.ensurePermission(androidManifest, JOB_PERMISSION);
  const application = AndroidConfig.Manifest.getMainApplicationOrThrow(androidManifest);
  application.service = application.service ?? [];
  for (const name of [JOB_SERVICE, UPLOAD_JOB_SERVICE]) {
    if (!application.service.some((entry) => entry?.$?.['android:name'] === name)) {
      // BIND_JOB_SERVICE: without it the system ignores the service. Not exported: only the system starts it.
      application.service.push({
        $: { 'android:name': name, 'android:permission': BIND_JOB_SERVICE, 'android:exported': 'false' },
      });
    }
  }
  application.receiver = application.receiver ?? [];
  if (!application.receiver.some((entry) => entry?.$?.['android:name'] === ACTION_RECEIVER)) {
    // Not exported and without an intent filter: only this app's own pending intent reaches it, by its name.
    application.receiver.push({ $: { 'android:name': ACTION_RECEIVER, 'android:exported': 'false' } });
  }
  return androidManifest;
}

/**
 * Adds the foreground service and its permissions. Keyed on the names, so a second prebuild changes nothing.
 *
 * @param {import('@expo/config-plugins').AndroidConfig.Manifest.AndroidManifest} androidManifest
 */
function addWorkForegroundService(androidManifest) {
  for (const permission of FOREGROUND_SERVICE_PERMISSIONS) {
    AndroidConfig.Permissions.ensurePermission(androidManifest, permission);
  }
  const application = AndroidConfig.Manifest.getMainApplicationOrThrow(androidManifest);
  application.service = application.service ?? [];
  if (!application.service.some((entry) => entry?.$?.['android:name'] === FOREGROUND_SERVICE)) {
    application.service.push({
      $: {
        'android:name': FOREGROUND_SERVICE,
        'android:exported': 'false',
        'android:foregroundServiceType': FOREGROUND_SERVICE_TYPES,
      },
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
    modConfig.modResults = addWorkForegroundService(addWorkJob(modConfig.modResults));
    return modConfig;
  });
}

module.exports = createRunOncePlugin(withBackgroundWork, 'with-background-work', '1.0.0');
module.exports.GPU_ENTITLEMENT = GPU_ENTITLEMENT;
module.exports.GPU_INFO_KEY = GPU_INFO_KEY;
module.exports.WORK_IDENTIFIERS = WORK_IDENTIFIERS;
module.exports.setGpuEntitlement = setGpuEntitlement;
module.exports.INFERENCE_ENTITLEMENT = INFERENCE_ENTITLEMENT;
module.exports.INFERENCE_INFO_KEY = INFERENCE_INFO_KEY;
module.exports.setInferenceEntitlement = setInferenceEntitlement;
module.exports.setInfoPlist = setInfoPlist;
module.exports.JOB_SERVICE = JOB_SERVICE;
module.exports.UPLOAD_JOB_SERVICE = UPLOAD_JOB_SERVICE;
module.exports.ACTION_RECEIVER = ACTION_RECEIVER;
module.exports.JOB_PERMISSION = JOB_PERMISSION;
module.exports.addWorkJob = addWorkJob;
module.exports.FOREGROUND_SERVICE = FOREGROUND_SERVICE;
module.exports.addWorkForegroundService = addWorkForegroundService;
