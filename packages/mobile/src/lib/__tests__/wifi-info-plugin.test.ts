import { createRequire } from 'node:module';
import type { ConfigContext } from 'expo/config';
import { afterEach, describe, expect, it, vi } from 'vitest';

import createExpoConfig from '../../../app.config';

type WifiInfoPlugin = {
  (config: unknown): unknown;
  WIFI_INFO_ENTITLEMENT: string;
  setWifiInfoEntitlement: (entitlements: Record<string, unknown>) => Record<string, unknown>;
};

const plugin = createRequire(import.meta.url)('../../../plugins/with-wifi-info.js') as WifiInfoPlugin;
const PLUGIN_PATH = './plugins/with-wifi-info';
const HOTSPOT_ENTITLEMENT = 'com.apple.developer.networking.HotspotConfiguration';

const buildConfig = () => createExpoConfig({ config: { name: 'Boardsesh', slug: 'boardsesh' } } as ConfigContext);

afterEach(() => vi.unstubAllEnvs());

describe('with-wifi-info', () => {
  it('adds Access Wi-Fi Information beside what is there, and again changes nothing', () => {
    const entitlements = plugin.setWifiInfoEntitlement({ [HOTSPOT_ENTITLEMENT]: true });
    const expected = { [HOTSPOT_ENTITLEMENT]: true, 'com.apple.developer.networking.wifi-info': true };
    expect(entitlements).toEqual(expected);
    expect(plugin.setWifiInfoEntitlement(entitlements)).toEqual(expected);
  });

  it('writes it through the entitlements mod', async () => {
    const config = plugin({ name: 'x', slug: 'x', mods: {} }) as {
      mods: { ios: { entitlements: (input: unknown) => Promise<{ modResults: Record<string, unknown> }> } };
    };
    const { modResults } = await config.mods.ios.entitlements({
      ...config,
      modResults: { 'aps-environment': 'production' },
      modRequest: { projectRoot: '/tmp', platform: 'ios', modName: 'entitlements', introspect: true },
    });
    expect(modResults).toEqual({ 'aps-environment': 'production', [plugin.WIFI_INFO_ENTITLEMENT]: true });
  });

  it.each([
    ['a store build', {}],
    ['a development build', { EAS_BUILD_PROFILE: 'development' }],
    ['a development build for a device', { EAS_BUILD_PROFILE: 'development-device' }],
    ['a preview build', { EAS_BUILD_PROFILE: 'preview' }],
    ['a production build on EAS', { EAS_BUILD: 'true', EAS_BUILD_PROFILE: 'production' }],
    ['a screenshots build', { BOARDSESH_SCREENSHOT_BUILD: '1' }],
    ['the dev variant', { BOARDSESH_APP_VARIANT: 'dev' }],
  ])('is in %s, and so is joining', (_name, env) => {
    vi.stubEnv('TAILSCALE_HOSTS', '');
    for (const [name, setting] of Object.entries(env)) {
      vi.stubEnv(name, setting);
    }
    const config = buildConfig();
    expect(config.plugins?.filter((entry) => entry === PLUGIN_PATH)).toHaveLength(1);
    expect(config.ios?.entitlements).toMatchObject({ [HOTSPOT_ENTITLEMENT]: true });
  });
});
