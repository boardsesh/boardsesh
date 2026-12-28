import { createRequire } from 'node:module';
import type { ConfigContext } from 'expo/config';
import { describe, expect, it } from 'vitest';

import createExpoConfig from '../../../app.config';

type BackgroundWorkPlugin = {
  GPU_ENTITLEMENT: string;
  GPU_INFO_KEY: string;
  POSTING_IDENTIFIERS: string;
  setGpuEntitlement: (entitlements: Record<string, unknown>, gpu: boolean) => Record<string, unknown>;
  setInfoPlist: (infoPlist: Record<string, unknown>, gpu: boolean) => Record<string, unknown>;
};

const plugin = createRequire(import.meta.url)('../../../plugins/with-background-work.js') as BackgroundWorkPlugin;

describe('background work native config', () => {
  it('registers the plugin with the GPU off until the App ID has Background GPU Access', () => {
    const previousTailscaleHosts = process.env.TAILSCALE_HOSTS;
    process.env.TAILSCALE_HOSTS = '';
    try {
      const config = createExpoConfig({ config: { name: 'Boardsesh', slug: 'boardsesh' } } as ConfigContext);
      expect(config.plugins).toContainEqual(['./plugins/with-background-work', { gpu: false }]);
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
});
