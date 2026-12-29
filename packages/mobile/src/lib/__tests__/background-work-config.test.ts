import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { ConfigContext } from 'expo/config';
import { describe, expect, it } from 'vitest';

import createExpoConfig from '../../../app.config';

type BackgroundWorkPlugin = {
  GPU_ENTITLEMENT: string;
  GPU_INFO_KEY: string;
  WORK_IDENTIFIERS: string;
  setGpuEntitlement: (entitlements: Record<string, unknown>, gpu: boolean) => Record<string, unknown>;
  setInfoPlist: (infoPlist: Record<string, unknown>, gpu: boolean, inference?: boolean) => Record<string, unknown>;
  INFERENCE_ENTITLEMENT: string;
  INFERENCE_INFO_KEY: string;
  setInferenceEntitlement: (entitlements: Record<string, unknown>, inference: boolean) => Record<string, unknown>;
  JOB_SERVICE: string;
  UPLOAD_JOB_SERVICE: string;
  ACTION_RECEIVER: string;
  JOB_PERMISSION: string;
  addWorkJob: (manifest: Manifest) => Manifest;
  FOREGROUND_SERVICE: string;
  addWorkForegroundService: (manifest: Manifest) => Manifest;
};

type Element = { $: Record<string, string> };
type Manifest = {
  manifest: {
    'uses-permission'?: Element[];
    application?: { $: Record<string, string>; service?: Element[]; receiver?: Element[] }[];
  };
};

const plugin = createRequire(import.meta.url)('../../../plugins/with-background-work.js') as BackgroundWorkPlugin;

describe('background work native config', () => {
  it('enables background GPU access for cuts and inference for scans together', () => {
    const previousTailscaleHosts = process.env.TAILSCALE_HOSTS;
    process.env.TAILSCALE_HOSTS = '';
    try {
      const config = createExpoConfig({ config: { name: 'Boardsesh', slug: 'boardsesh' } } as ConfigContext);
      expect(config.plugins).toContainEqual(['./plugins/with-background-work', { gpu: true, inference: true }]);
    } finally {
      if (previousTailscaleHosts === undefined) {
        delete process.env.TAILSCALE_HOSTS;
      } else {
        process.env.TAILSCALE_HOSTS = previousTailscaleHosts;
      }
    }
  });

  it('asks for Background GPU Access only with the switch on', () => {
    expect(plugin.GPU_ENTITLEMENT).toBe('com.apple.developer.background-tasks.continued-processing.gpu');
    expect(plugin.setGpuEntitlement({ 'aps-environment': 'production' }, true)).toEqual({
      'aps-environment': 'production',
      'com.apple.developer.background-tasks.continued-processing.gpu': true,
    });
    expect(
      plugin.setGpuEntitlement(
        { 'aps-environment': 'production', 'com.apple.developer.background-tasks.continued-processing.gpu': true },
        false,
      ),
    ).toEqual({ 'aps-environment': 'production' });
  });

  it('tells the module whether it may ask for the GPU', () => {
    expect(plugin.GPU_INFO_KEY).toBe('BoardseshBackgroundGpu');
    expect(plugin.setInfoPlist({}, false).BoardseshBackgroundGpu).toBe(false);
    expect(plugin.setInfoPlist({}, true).BoardseshBackgroundGpu).toBe(true);
  });

  it('asks for Background Inference only with its switch on, and tells the scan', () => {
    expect(plugin.INFERENCE_ENTITLEMENT).toBe('com.apple.developer.background-tasks.continued-processing.inference');
    expect(plugin.setInferenceEntitlement({ 'aps-environment': 'production' }, true)).toEqual({
      'aps-environment': 'production',
      'com.apple.developer.background-tasks.continued-processing.inference': true,
    });
    expect(
      plugin.setInferenceEntitlement(
        { 'com.apple.developer.background-tasks.continued-processing.inference': true },
        false,
      ),
    ).toEqual({});
    expect(plugin.INFERENCE_INFO_KEY).toBe('BoardseshBackgroundInference');
    expect(plugin.setInfoPlist({}, false).BoardseshBackgroundInference).toBe(false);
    expect(plugin.setInfoPlist({}, false, true).BoardseshBackgroundInference).toBe(true);
    expect(plugin.setInfoPlist({}, true, false).BoardseshBackgroundGpu).toBe(true);
  });

  it('keeps both capabilities independent when switching back to CPU scans', () => {
    const entitlements = plugin.setGpuEntitlement({ 'aps-environment': 'production' }, true);
    const plist = plugin.setInfoPlist({}, true, true);
    expect(plugin.setInferenceEntitlement(entitlements, true)).toEqual({
      'aps-environment': 'production',
      [plugin.GPU_ENTITLEMENT]: true,
      [plugin.INFERENCE_ENTITLEMENT]: true,
    });
    expect(plist).toMatchObject({ BoardseshBackgroundGpu: true, BoardseshBackgroundInference: true });
    expect(plugin.setInferenceEntitlement(entitlements, false)).toEqual({
      'aps-environment': 'production',
      [plugin.GPU_ENTITLEMENT]: true,
    });
    expect(plugin.setInfoPlist(plist, true, false)).toMatchObject({
      BoardseshBackgroundGpu: true,
      BoardseshBackgroundInference: false,
    });
  });

  it('permits the wildcard identifiers once, beside any already there, with or without the GPU', () => {
    expect(plugin.WORK_IDENTIFIERS).toBe('$(PRODUCT_BUNDLE_IDENTIFIER).work.*');
    const infoPlist = plugin.setInfoPlist({ BGTaskSchedulerPermittedIdentifiers: ['com.other.refresh'] }, false);
    expect(plugin.setInfoPlist(infoPlist, false).BGTaskSchedulerPermittedIdentifiers).toEqual([
      'com.other.refresh',
      '$(PRODUCT_BUNDLE_IDENTIFIER).work.*',
    ]);
    expect(plugin.setInfoPlist({}, true).BGTaskSchedulerPermittedIdentifiers).toEqual([
      '$(PRODUCT_BUNDLE_IDENTIFIER).work.*',
    ]);
  });

  it('declares the Android job services and their permission once', () => {
    expect(plugin.JOB_SERVICE).toBe('com.boardsesh.backgroundwork.WorkJobService');
    const manifest: Manifest = {
      manifest: {
        'uses-permission': [{ $: { 'android:name': 'android.permission.POST_NOTIFICATIONS' } }],
        application: [{ $: { 'android:name': '.MainApplication' }, service: [{ $: { 'android:name': 'other' } }] }],
      },
    };
    const once = plugin.addWorkJob(manifest);
    const twice = plugin.addWorkJob(once);
    expect(twice.manifest['uses-permission']?.map(({ $ }) => $['android:name'])).toEqual([
      'android.permission.POST_NOTIFICATIONS',
      'android.permission.RUN_USER_INITIATED_JOBS',
    ]);
    expect(twice.manifest.application?.[0]?.service).toEqual([
      { $: { 'android:name': 'other' } },
      {
        $: {
          'android:name': 'com.boardsesh.backgroundwork.WorkJobService',
          'android:permission': 'android.permission.BIND_JOB_SERVICE',
          'android:exported': 'false',
        },
      },
      {
        $: {
          'android:name': 'com.boardsesh.backgroundwork.upload.UploadJobService',
          'android:permission': 'android.permission.BIND_JOB_SERVICE',
          'android:exported': 'false',
        },
      },
    ]);
    expect(twice.manifest.application?.[0]?.receiver).toEqual([
      {
        $: { 'android:name': 'com.boardsesh.backgroundwork.WorkActionReceiver', 'android:exported': 'false' },
      },
    ]);
  });

  it('declares the foreground service with both kinds and their permissions once', () => {
    const manifest: Manifest = {
      manifest: {
        'uses-permission': [{ $: { 'android:name': 'android.permission.FOREGROUND_SERVICE' } }],
        application: [{ $: { 'android:name': '.MainApplication' } }],
      },
    };
    const twice = plugin.addWorkForegroundService(plugin.addWorkForegroundService(manifest));
    expect(twice.manifest['uses-permission']?.map(({ $ }) => $['android:name'])).toEqual([
      'android.permission.FOREGROUND_SERVICE',
      'android.permission.FOREGROUND_SERVICE_DATA_SYNC',
      'android.permission.FOREGROUND_SERVICE_MEDIA_PROCESSING',
      'android.permission.WAKE_LOCK',
    ]);
    expect(twice.manifest.application?.[0]?.service).toEqual([
      {
        $: {
          'android:name': 'com.boardsesh.backgroundwork.WorkForegroundService',
          'android:exported': 'false',
          'android:foregroundServiceType': 'dataSync|mediaProcessing',
        },
      },
    ]);
  });

  // The names above are only words to the plugin. A renamed class would leave a job that never starts.
  it('names classes and identifiers that the native side has', () => {
    const module = new URL('../../../modules/background-work/', import.meta.url);
    for (const name of [
      plugin.JOB_SERVICE,
      plugin.UPLOAD_JOB_SERVICE,
      plugin.FOREGROUND_SERVICE,
      plugin.ACTION_RECEIVER,
    ]) {
      const source = readFileSync(new URL(`android/src/main/java/${name.replaceAll('.', '/')}.kt`, module), 'utf8');
      expect(source).toContain(`class ${name.split('.').at(-1)} : `);
    }
    expect(readFileSync(new URL('ios/BackgroundWorkModule.swift', module), 'utf8')).toContain('(base).work.');
  });
});
