import { createRequire } from 'node:module';
import type { ConfigContext } from 'expo/config';
import { describe, expect, it } from 'vitest';

import createExpoConfig from '../../../app.config';

type BackgroundWorkPlugin = {
  GPU_ENTITLEMENT: string;
  POSTING_IDENTIFIERS: string;
  addGpuEntitlement: (entitlements: Record<string, unknown>) => Record<string, unknown>;
  addPostingIdentifiers: (infoPlist: Record<string, unknown>) => Record<string, unknown>;
};

const plugin = createRequire(import.meta.url)('../../../plugins/with-background-work.js') as BackgroundWorkPlugin;

describe('background work native config', () => {
  it('registers the plugin that adds the entitlement and the task identifiers', () => {
    const previousTailscaleHosts = process.env.TAILSCALE_HOSTS;
    process.env.TAILSCALE_HOSTS = '';
    try {
      const config = createExpoConfig({ config: { name: 'Boardsesh', slug: 'boardsesh' } } as ConfigContext);
      expect(config.plugins).toContain('./plugins/with-background-work');
    } finally {
      if (previousTailscaleHosts === undefined) {
        delete process.env.TAILSCALE_HOSTS;
      } else {
        process.env.TAILSCALE_HOSTS = previousTailscaleHosts;
      }
    }
  });

  it('asks for Background GPU Access', () => {
    expect(plugin.GPU_ENTITLEMENT).toBe('com.apple.developer.background-tasks.continued-processing.gpu');
    expect(plugin.addGpuEntitlement({ 'aps-environment': 'production' })).toEqual({
      'aps-environment': 'production',
      'com.apple.developer.background-tasks.continued-processing.gpu': true,
    });
  });

  it('permits the wildcard identifiers once, beside any already there', () => {
    expect(plugin.POSTING_IDENTIFIERS).toBe('$(PRODUCT_BUNDLE_IDENTIFIER).posting.*');
    const infoPlist = plugin.addPostingIdentifiers({ BGTaskSchedulerPermittedIdentifiers: ['com.other.refresh'] });
    expect(plugin.addPostingIdentifiers(infoPlist).BGTaskSchedulerPermittedIdentifiers).toEqual([
      'com.other.refresh',
      '$(PRODUCT_BUNDLE_IDENTIFIER).posting.*',
    ]);
    expect(plugin.addPostingIdentifiers({}).BGTaskSchedulerPermittedIdentifiers).toEqual([
      '$(PRODUCT_BUNDLE_IDENTIFIER).posting.*',
    ]);
  });
});
