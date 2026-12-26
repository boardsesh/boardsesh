import { fileURLToPath } from 'node:url';
import type { ConfigContext } from 'expo/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SHORT_LINK_HOST, SHORT_LINK_PREFIXES } from '@boardsesh/play-view/short-link-url';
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

describe('the share sheet', () => {
  it('takes plain text and one video on Android, without a second plugin filter', () => {
    const config = resolveConfig();
    // Nothing for SEND_MULTIPLE: a climb gets one video at a time.
    expect(config.android?.intentFilters?.filter((filter) => filter.action.startsWith('SEND'))).toEqual([
      { action: 'SEND', category: ['DEFAULT'], data: { mimeType: 'text/plain' } },
      { action: 'SEND', category: ['DEFAULT'], data: { mimeType: 'video/*' } },
    ]);
    expect(config.plugins).toContainEqual(['expo-share-intent', expect.objectContaining({ disableAndroid: true })]);
    // Every share into a running app goes through the lines that this one adds to MainActivity.
    expect(config.plugins).toContain('./plugins/with-android-share-intent');
  });

  it('takes a link, text and one video on an iPhone, and nothing else', () => {
    expect(resolveConfig().plugins).toContainEqual([
      'expo-share-intent',
      expect.objectContaining({
        iosActivationRules: {
          NSExtensionActivationSupportsWebURLWithMaxCount: 1,
          NSExtensionActivationSupportsText: true,
          NSExtensionActivationSupportsMovieWithMaxCount: 1,
        },
      }),
    ]);
  });
});

describe('Verified public share links', () => {
  it('claims the short domain on iOS and isolates its supported paths on Android', () => {
    expect(resolveConfig().ios?.associatedDomains).toEqual([
      'applinks:www.boardsesh.com',
      'applinks:boardsesh.com',
      `applinks:${SHORT_LINK_HOST}`,
    ]);
    const filters = resolveIntentFilters().filter((filter) =>
      (Array.isArray(filter.data) ? filter.data : [filter.data]).some((entry) => entry?.host === SHORT_LINK_HOST),
    );
    expect(filters).toEqual([
      {
        action: 'VIEW',
        autoVerify: true,
        category: ['BROWSABLE', 'DEFAULT'],
        data: [...SHORT_LINK_PREFIXES, 'r'].map((prefix) => ({
          scheme: 'https',
          host: SHORT_LINK_HOST,
          pathPrefix: `/${prefix}/`,
        })),
      },
    ]);
  });
});

describe('Android verified App Links', () => {
  it('opens board shares on www.boardsesh.com', () => {
    const host = 'www.boardsesh.com';
    const intentFilters = resolveIntentFilters();

    // Cover the manifest entry that previously sent shared walls to the website.
    // Keep the existing join, preview and password-reset links verified too.
    for (const pathPrefix of ['/b/', '/r/', '/join', '/preview', '/auth/reset-password']) {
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

  it('leaves the apex host to the browser', () => {
    // boardsesh.com answers /.well-known/assetlinks.json with a redirect to www,
    // which Google's verifier rejects. On Android 11 and older one unverified
    // host stops every host in the app from verifying, so the apex must stay
    // out of the manifest. The classic board prefixes and their parity with
    // SUPPORTED_BOARDS are covered in scripts/mobile-ci-env-parity.test.ts.
    const hosts = resolveIntentFilters()
      .filter((filter) => filter.action === 'VIEW')
      .flatMap((filter) => (Array.isArray(filter.data) ? filter.data : [filter.data]).map((entry) => entry?.host));
    expect(hosts).not.toContain('boardsesh.com');
    expect(new Set(hosts)).toEqual(new Set(['www.boardsesh.com', SHORT_LINK_HOST]));
  });
});
