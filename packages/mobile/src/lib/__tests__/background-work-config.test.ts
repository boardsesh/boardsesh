import { createRequire } from 'node:module';
import type { ConfigContext } from 'expo/config';
import { describe, expect, it } from 'vitest';

import createExpoConfig from '../../../app.config';

type BackgroundWorkPlugin = {
  GPU_ENTITLEMENT: string;
  GPU_INFO_KEY: string;
  POSTING_IDENTIFIERS: string;
  setGpuEntitlement: (entitlements: Record<string, unknown>, gpu: boolean) => Record<string, unknown>;
  setInfoPlist: (infoPlist: Record<string, unknown>, gpu: boolean, inference?: boolean) => Record<string, unknown>;
  INFERENCE_ENTITLEMENT: string;
  INFERENCE_INFO_KEY: string;
  setInferenceEntitlement: (entitlements: Record<string, unknown>, inference: boolean) => Record<string, unknown>;
  JOB_SERVICE: string;
  JOB_PERMISSION: string;
  addPostingJob: (manifest: Manifest) => Manifest;
};

type Element = { $: Record<string, string> };
type Manifest = {
  manifest: { 'uses-permission'?: Element[]; application?: { $: Record<string, string>; service?: Element[] }[] };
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
    expect(plugin.POSTING_IDENTIFIERS).toBe('$(PRODUCT_BUNDLE_IDENTIFIER).posting.*');
    const infoPlist = plugin.setInfoPlist({ BGTaskSchedulerPermittedIdentifiers: ['com.other.refresh'] }, false);
    expect(plugin.setInfoPlist(infoPlist, false).BGTaskSchedulerPermittedIdentifiers).toEqual([
      'com.other.refresh',
      '$(PRODUCT_BUNDLE_IDENTIFIER).posting.*',
    ]);
    expect(plugin.setInfoPlist({}, true).BGTaskSchedulerPermittedIdentifiers).toEqual([
      '$(PRODUCT_BUNDLE_IDENTIFIER).posting.*',
    ]);
  });

  it('declares the Android job service and its permission once', () => {
    expect(plugin.JOB_SERVICE).toBe('com.boardsesh.backgroundwork.PostingJobService');
    const manifest: Manifest = {
      manifest: {
        'uses-permission': [{ $: { 'android:name': 'android.permission.POST_NOTIFICATIONS' } }],
        application: [{ $: { 'android:name': '.MainApplication' }, service: [{ $: { 'android:name': 'other' } }] }],
      },
    };
    const once = plugin.addPostingJob(manifest);
    const twice = plugin.addPostingJob(once);
    expect(twice.manifest['uses-permission']?.map(({ $ }) => $['android:name'])).toEqual([
      'android.permission.POST_NOTIFICATIONS',
      'android.permission.RUN_USER_INITIATED_JOBS',
    ]);
    expect(twice.manifest.application?.[0]?.service).toEqual([
      { $: { 'android:name': 'other' } },
      {
        $: {
          'android:name': 'com.boardsesh.backgroundwork.PostingJobService',
          'android:permission': 'android.permission.BIND_JOB_SERVICE',
          'android:exported': 'false',
        },
      },
    ]);
  });
});
