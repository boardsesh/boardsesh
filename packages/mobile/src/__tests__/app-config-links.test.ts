import { fileURLToPath } from 'node:url';
import type { ConfigContext } from 'expo/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import createExpoConfig from '../../app.config';

afterEach(() => {
  vi.unstubAllEnvs();
});

function resolveConfig() {
  vi.stubEnv('TAILSCALE_HOSTS', '');
  vi.stubEnv('EAS_BUILD', '1');
  vi.stubEnv('BOARDSESH_WEB', '');
  return createExpoConfig({
    config: { name: 'Boardsesh', slug: 'boardsesh' },
    projectRoot: fileURLToPath(new URL('../..', import.meta.url)),
  } as ConfigContext);
}

function resolveIntentFilters() {
  return resolveConfig().android?.intentFilters ?? [];
}

describe('Android Sharesheet', () => {
  it('advertises a single plain-text SEND target without a second plugin filter', () => {
    const config = resolveConfig();
    expect(config.android?.intentFilters?.filter((filter) => filter.action.startsWith('SEND'))).toEqual([
      { action: 'SEND', category: ['DEFAULT'], data: { mimeType: 'text/plain' } },
    ]);
    expect(config.plugins).toContainEqual(['expo-share-intent', expect.objectContaining({ disableAndroid: true })]);
  });
});

describe('iOS Universal Links', () => {
  it('claims only the existing Boardsesh domains', () => {
    expect(resolveConfig().ios?.associatedDomains).toEqual(['applinks:www.boardsesh.com', 'applinks:boardsesh.com']);
  });
});

describe('Android verified App Links', () => {
  it('opens board shares on www.boardsesh.com', () => {
    const host = 'www.boardsesh.com';
    const intentFilters = resolveIntentFilters();

    // Cover the manifest entry that previously sent shared walls to the website.
    // Keep the existing join, preview and password-reset links verified too.
    for (const pathPrefix of ['/b/', '/join', '/preview', '/auth/reset-password']) {
      expect(intentFilters).toContainEqual(
        expect.objectContaining({
          action: 'VIEW',
          autoVerify: true,
          category: expect.arrayContaining(['BROWSABLE', 'DEFAULT']),
          data: expect.arrayContaining([{ scheme: 'https', host, pathPrefix }]),
        }),
      );
    }
  });

  it('claims only www.boardsesh.com', () => {
    // boardsesh.com answers /.well-known/assetlinks.json with a redirect to www,
    // which Google's verifier rejects. On Android 11 and older one unverified
    // host stops every host in the app from verifying, so the apex must stay
    // out of the manifest. The classic board prefixes and their parity with
    // SUPPORTED_BOARDS are covered in scripts/mobile-ci-env-parity.test.ts.
    const hosts = resolveIntentFilters()
      .filter((filter) => filter.action === 'VIEW')
      .flatMap((filter) => (Array.isArray(filter.data) ? filter.data : [filter.data]).map((entry) => entry?.host));
    expect(new Set(hosts)).toEqual(new Set(['www.boardsesh.com']));
  });
});
