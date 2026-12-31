import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { PATHNAME_HEADER } from '../lib/request-pathname-header';
import { SMART_APP_BANNER_META_NAME } from '../lib/smart-app-banner';
import { IOS_APP_STORE_ID, IOS_APP_STORE_URL } from '../lib/store-urls';

/**
 * The iOS Smart App Banner (#6027): one `apple-itunes-app` meta tag from the
 * root layout, so Safari on an iPhone offers the app on the www pages that have
 * no store button of their own.
 */

vi.mock('server-only', () => ({}));
vi.mock('next/font/local', () => ({
  default: () => ({ className: 'display-font', variable: '--font-display' }),
}));

const requestHeaders = vi.hoisted(() => ({ current: new Headers() }));
vi.mock('next/headers', () => ({ headers: async () => requestHeaders.current }));

const rootLayout = await import('@/app/(site)/layout');
const marketingLayout = await import('@/app/(marketing)/layout');
const localizedHomeLayout = await import('@/app/(localized-home)/[board_name]/layout');
const { default: MarketingDocument } = await import('../components/marketing/marketing-document');

async function marketingDocumentForRequest() {
  const locale = requestHeaders.current.get('x-boardsesh-locale');
  const document =
    locale && locale !== 'en-US'
      ? await localizedHomeLayout.default({ children: null, params: Promise.resolve({ board_name: locale }) })
      : marketingLayout.default({ children: null });
  expect(document.type).toBe(MarketingDocument);
  return MarketingDocument(document.props);
}

function findBrowserSeed(node: unknown): unknown {
  if (typeof node !== 'object' || node === null) {
    return undefined;
  }
  if (Array.isArray(node)) {
    return node.map(findBrowserSeed).find((seed) => seed !== undefined);
  }
  const element = node as { props?: { initialBrowser?: unknown; children?: unknown } };
  return element.props?.initialBrowser ?? findBrowserSeed(element.props?.children);
}

describe('shared marketing document', () => {
  it.each(['/', '/apps', '/apps/kilter', '/compare/spray-wall-apps'])(
    'uses identical initial platform markup for %s across browsers',
    async (pathname) => {
      const seeds = [];
      for (const userAgent of ['iPhone', 'Android', 'Windows NT 10.0']) {
        requestHeaders.current = new Headers({ [PATHNAME_HEADER]: pathname, 'user-agent': userAgent });
        seeds.push(findBrowserSeed(await marketingDocumentForRequest()));
      }
      expect(seeds[0]).toBeDefined();
      expect(seeds[0]).toEqual(seeds[1]);
      expect(seeds[1]).toEqual(seeds[2]);
    },
  );

  it('prerenders localized homepages without request-dependent platform markup', async () => {
    requestHeaders.current = new Headers({
      [PATHNAME_HEADER]: '/',
      'x-boardsesh-locale': 'fr',
      'user-agent': 'iPhone',
    });
    const frenchDocument = await marketingDocumentForRequest();
    expect(frenchDocument.props.lang).toBe('fr');
    requestHeaders.current.set('user-agent', 'Android');
    expect(findBrowserSeed(frenchDocument)).toEqual(findBrowserSeed(await marketingDocumentForRequest()));
  });

  it('allows browser zoom beyond the initial scale', () => {
    expect(marketingLayout.viewport.maximumScale).toBeUndefined();
    expect(marketingLayout.viewport.userScalable).not.toBe(false);
  });
});

/** The tag's `content` for a request, split into its `key=value` parts; `null` when the page has no tag. */
async function bannerFor(headerEntries: Record<string, string>): Promise<Map<string, string> | null> {
  requestHeaders.current = new Headers(headerEntries);
  const metadata = await rootLayout.generateMetadata();
  const content = metadata.other?.[SMART_APP_BANNER_META_NAME];
  if (typeof content !== 'string') {
    return null;
  }
  return new Map(
    content.split(', ').map((part): [string, string] => {
      const separatorIndex = part.indexOf('=');
      return [part.slice(0, separatorIndex), part.slice(separatorIndex + 1)];
    }),
  );
}

describe('root layout Smart App Banner', () => {
  beforeEach(() => {
    requestHeaders.current = new Headers();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('names the app the store links point at', async () => {
    const banner = await bannerFor({ [PATHNAME_HEADER]: '/' });

    expect(banner?.get('app-id')).toBe(IOS_APP_STORE_ID);
    expect(IOS_APP_STORE_URL.endsWith(`/id${IOS_APP_STORE_ID}`)).toBe(true);
  });

  it('hands the app the page the visitor is on', async () => {
    const banner = await bannerFor({ [PATHNAME_HEADER]: '/kilter/original/12x12/screw_bolt/40/view/abc' });

    expect(banner?.get('app-argument')).toBe('https://www.boardsesh.com/kilter/original/12x12/screw_bolt/40/view/abc');
  });

  it('puts the locale prefix back, since middleware strips it', async () => {
    const banner = await bannerFor({ [PATHNAME_HEADER]: '/gyms', 'x-boardsesh-locale': 'es' });

    expect(banner?.get('app-argument')).toBe('https://www.boardsesh.com/es/gyms');
  });

  it('still offers the app on a request with no pathname header', async () => {
    const banner = await bannerFor({});

    expect(banner?.get('app-id')).toBe(IOS_APP_STORE_ID);
    expect(banner?.has('app-argument')).toBe(false);
  });

  it('carries its own campaign token, so its downloads are not filed as untagged', async () => {
    const banner = await bannerFor({ [PATHNAME_HEADER]: '/' });

    expect(banner?.get('affiliate-data')).toBe('ct=site-banner');
  });

  it('names the provider next to the token when the build has one', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_STORE_PROVIDER_ID', '123456');
    const banner = await bannerFor({ [PATHNAME_HEADER]: '/' });

    expect(banner?.get('affiliate-data')).toBe('pt=123456&ct=site-banner');
  });

  it.each(['/auth/reset-password', '/auth/login', '/auth', '/video'])(
    'offers the app on %s without handing it a link that needs its query string',
    async (pathname) => {
      const banner = await bannerFor({ [PATHNAME_HEADER]: pathname });

      expect(banner?.get('app-id')).toBe(IOS_APP_STORE_ID);
      expect(banner?.has('app-argument')).toBe(false);
    },
  );

  it.each(['/kiosk/some-gym', '/kiosk/some-gym/front-wall', '/embed/board/abc', '/embed/gym/abc/leaderboard'])(
    "puts no banner over %s, which is a display and not a page on someone's phone",
    async (pathname) => {
      expect(await bannerFor({ [PATHNAME_HEADER]: pathname })).toBeNull();
    },
  );

  it.each([
    ['/poster/b/garage-wall', 'en-US'],
    ['/poster/b/garage-wall', 'es'],
  ])(
    'puts no banner over the printable poster %s (%s): "Open" would leave the print page',
    async (pathname, locale) => {
      // Middleware forwards the pathname with `/es` stripped and the locale beside it.
      expect(await bannerFor({ [PATHNAME_HEADER]: pathname, 'x-boardsesh-locale': locale })).toBeNull();
    },
  );

  it('hands the app the climber’s profile from a shared month, which it has no screen for yet', async () => {
    const banner = await bannerFor({
      [PATHNAME_HEADER]: '/profile/user_123/recap/2026-11',
      'x-boardsesh-locale': 'fr',
    });

    expect(banner?.get('app-argument')).toBe('https://www.boardsesh.com/fr/profile/user_123');
  });

  it('keeps the banner on a page whose name only starts like an excluded one', async () => {
    const banner = await bannerFor({ [PATHNAME_HEADER]: '/authors' });

    expect(banner?.get('app-argument')).toBe('https://www.boardsesh.com/authors');
    const rules = await bannerFor({ [PATHNAME_HEADER]: '/video-rules' });
    expect(rules?.get('app-argument')).toBe('https://www.boardsesh.com/video-rules');
  });
});

/**
 * The tag lives in the root layout's `metadata.other`, and Next replaces
 * `other` whole when a nested layout or page sets its own: no merge, no type
 * error, no warning. So a segment that adds one custom meta tag would drop the
 * banner from its pages, and the tests above (which only call the root
 * `generateMetadata`) would stay green.
 *
 * Read as source: importing every route file needs a database.
 */
describe('nothing below the root layout replaces metadata.other', () => {
  const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const ROOT_METADATA_FILE = 'lib/seo/application-document-metadata.ts';
  const SOURCE_FILE = /\.tsx?$/;
  const TEST_FILE = /\.test\.tsx?$/;
  /** A file that builds or types Next metadata. */
  const BUILDS_METADATA = /\bMetadata\b|\bgenerateMetadata\b/;
  /** `other: {`, `other?: ...` in a returned shape, or `metadata.other = ...`. */
  const SETS_OTHER = /(?:^|[\s{,(])other\??\s*:|\.other\s*=[^=]/m;

  function sourceFilesUnder(directory: string): string[] {
    return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
      const entryPath = join(directory, entry.name);
      if (entry.isDirectory()) {
        return entry.name === '__tests__' || entry.name === 'node_modules' ? [] : sourceFilesUnder(entryPath);
      }
      return SOURCE_FILE.test(entry.name) && !TEST_FILE.test(entry.name) ? [entryPath] : [];
    });
  }

  const metadataFiles = sourceFilesUnder(APP_ROOT)
    .map((filePath) => ({ file: relative(APP_ROOT, filePath), source: readFileSync(filePath, 'utf8') }))
    .filter(({ source }) => BUILDS_METADATA.test(source));

  it('finds the shared root metadata, so the scan is looking at real files', () => {
    const rootLayoutSource = metadataFiles.find(({ file }) => file === ROOT_METADATA_FILE)?.source;

    expect(rootLayoutSource).toBeDefined();
    expect(SETS_OTHER.test(rootLayoutSource ?? '')).toBe(true);
    for (const root of ['(site)', '(public-entity)']) {
      expect(readFileSync(join(APP_ROOT, root, 'layout.tsx'), 'utf8')).toContain(
        "export { generateMetadata, viewport } from '@/app/lib/seo/application-document-metadata'",
      );
    }
    expect(metadataFiles.length).toBeGreaterThan(20);
  });

  it('preserves the banner when a page supplies its own metadata.other', () => {
    const offenders = metadataFiles
      .filter(
        ({ file, source }) =>
          file !== ROOT_METADATA_FILE &&
          SETS_OTHER.test(source) &&
          !(source.includes('SMART_APP_BANNER_META_NAME') && source.includes('smartAppBannerContent')),
      )
      .map(({ file }) => file);

    // Static marketing pages supply an explicit route/locale banner. Other
    // metadata builders must continue inheriting it from the dynamic root.
    expect(offenders).toEqual([]);
  });
});
