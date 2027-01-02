import { fileURLToPath } from 'node:url';
import { AndroidConfig } from 'expo/config-plugins';
import type { ConfigContext } from 'expo/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SHORT_LINK_HOST, SHORT_LINK_PREFIXES } from '@boardsesh/play-view/short-link-url';
import createExpoConfig from '../../app.config';
import { ANDROID_LINK_LOCALE_SEGMENTS } from '../../plugins/android-app-links';
import { gymSubpageWebUrl } from '../components/gym-page/gym-link-route';
import { buildGymManageUrl, buildGymPageUrlForSlug, buildGymPosterUrl } from '../lib/gym-manage-url';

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

describe('Android gym page links', async () => {
  const GYM_PAGE_PATH = '/gym/crimp-city';
  const localeRoots = ['', ...ANDROID_LINK_LOCALE_SEGMENTS.map((locale) => `/${locale}`)];

  type LinkEntry = { host?: string; pathPrefix?: string; pathAdvancedPattern?: string };

  // The gym filter is not in app.config.ts: an edit there moves the iOS
  // fingerprint too. Gradle merges it in from the Android-only module.
  const { manifest } = await AndroidConfig.Manifest.readAndroidManifestAsync(
    fileURLToPath(new URL('../../modules/android-app-config/android/src/main/AndroidManifest.xml', import.meta.url)),
  );
  const activity = manifest.application?.[0]?.activity?.[0];
  const gymFilter = activity?.['intent-filter']?.[0];
  const gymFilterEntries: LinkEntry[] = (gymFilter?.data ?? []).map(({ $: attributes }) =>
    Object.fromEntries(Object.entries(attributes).map(([name, value]) => [name.replace('android:', ''), value])),
  );

  function configEntries(): LinkEntry[] {
    return resolveIntentFilters()
      .filter((filter) => filter.action === 'VIEW')
      .flatMap((filter) => filter.data ?? [])
      .filter((entry) => entry.host === 'www.boardsesh.com');
  }

  // Android matches the decoded path without the query. An advanced pattern has
  // to match all of it, and `[^/]+` means the same there as in a JS regex.
  function opensInApp(path: string): boolean {
    return [...configEntries(), ...gymFilterEntries].some(({ pathPrefix, pathAdvancedPattern }) =>
      pathAdvancedPattern
        ? new RegExp(`^(?:${pathAdvancedPattern})$`).test(path)
        : pathPrefix !== undefined && path.startsWith(pathPrefix),
    );
  }

  it('merges one verified filter into the main activity of the app and the dev client', () => {
    expect(activity?.$).toEqual({ 'android:name': '${applicationId}.MainActivity', 'android:exported': 'true' });
    expect(activity?.['intent-filter']).toHaveLength(1);
    expect(gymFilter?.$?.['android:autoVerify']).toBe('true');
    expect(gymFilterEntries.filter((entry) => entry.pathAdvancedPattern)).toEqual(
      localeRoots.map((localeRoot) => ({
        scheme: 'https',
        host: 'www.boardsesh.com',
        pathAdvancedPattern: `${localeRoot}/gym/[^/]+`,
      })),
    );
  });

  it('opens a gym page in the app, plain and under every locale', () => {
    for (const localeRoot of localeRoots) {
      expect(opensInApp(`${localeRoot}${GYM_PAGE_PATH}`), localeRoot).toBe(true);
    }
    expect(opensInApp(new URL(buildGymPageUrlForSlug('crimp-city')).pathname)).toBe(true);
  });

  it('leaves the pages below a gym, and the directory, in the browser', () => {
    for (const localeRoot of localeRoots) {
      for (const path of ['/gym', '/gym/', '/gyms', `${GYM_PAGE_PATH}/poster`, `${GYM_PAGE_PATH}/manage`]) {
        expect(opensInApp(`${localeRoot}${path}`), `${localeRoot}${path}`).toBe(false);
      }
    }
    for (const path of ['/gym-claim/success', '/gym-claim/error', '/embed/gym/some-uuid/leaderboard']) {
      expect(opensInApp(path), path).toBe(false);
    }
  });

  // The app opens these with an ordinary VIEW intent. One the app claims would
  // come straight back to `app/gym/[gym]/[...rest].tsx`, which opens it again.
  it('never claims a gym URL the app itself sends to the system browser', () => {
    const systemBrowserUrls = [
      buildGymManageUrl('crimp-city', 'boards'),
      buildGymPosterUrl({ slug: 'crimp-city', isPublic: true }),
      gymSubpageWebUrl({ gym: 'crimp-city', rest: ['poster'] }),
      gymSubpageWebUrl({ gym: 'crimp-city', rest: ['manage'], tab: 'kiosks' }),
      gymSubpageWebUrl({ gym: 'crimp-city', rest: ['some', 'later-page'] }),
      gymSubpageWebUrl({ gym: '..', rest: ['poster'] }),
    ];
    for (const url of systemBrowserUrls) {
      expect(opensInApp(new URL(url ?? '').pathname), String(url)).toBe(false);
    }
  });

  // Android 11 and older ignore pathAdvancedPattern, which leaves scheme + host.
  // A filter with no other path would then claim all of www, sign-in included.
  it('keeps a path every Android reads, one the app already claims, beside the gym patterns', () => {
    const fallbackEntries = gymFilterEntries.filter((entry) => !entry.pathAdvancedPattern);
    expect(fallbackEntries).toEqual([{ scheme: 'https', host: 'www.boardsesh.com', pathPrefix: '/b/' }]);
    expect(configEntries()).toContainEqual(fallbackEntries[0]);
  });
});
