import { describe, it, expect } from 'vite-plus/test';
import { CLIMB_VIDEO_RULES_PATH } from '@boardsesh/shared-schema';
import { GET } from '@/app/.well-known/apple-app-site-association/route';
import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from '@/app/lib/i18n/config';
import { boardQrUrl, gymQrUrl } from '@/app/lib/gym-attribution';
import {
  APPLE_APP_ID,
  GYM_PAGES_OPEN_IN_APP,
  buildAppleAppSiteAssociation,
  buildAppleAppSiteAssociationPaths,
} from '../apple-app-site-association';

/**
 * Apple's matching rules for the `paths` array, as documented for the
 * association file: patterns are tried in order and the first match decides;
 * `*` matches any run of characters (slashes included), `?` matches exactly
 * one; a `NOT ` prefix turns a match into "leave this in the browser". Only the
 * path is matched, never the query string or fragment. Matching is
 * case-sensitive.
 *
 * Asserting through this instead of `toContain('NOT /gym/*')` is the point: an
 * exclusion that is present but sits below `/*` is in the array and does
 * nothing.
 */
function opensInApp(paths: readonly string[], url: string): boolean {
  const { pathname } = new URL(url, 'https://www.boardsesh.com');
  for (const entry of paths) {
    const isExclusion = entry.startsWith('NOT ');
    const pattern = isExclusion ? entry.slice('NOT '.length) : entry;
    const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    const matcher = new RegExp(`^${escaped.replace(/\*/g, '.*').replace(/\?/g, '.')}$`);
    if (matcher.test(pathname)) {
      return !isExclusion;
    }
  }
  return false;
}

const nonDefaultLocales = SUPPORTED_LOCALES.filter((locale) => locale !== DEFAULT_LOCALE);

describe('apple-app-site-association paths', () => {
  // Pinned to today's setting so the rest of this block keeps testing it after
  // the switch flips; the block below tests the other setting.
  const paths = buildAppleAppSiteAssociationPaths({ gymPagesOpenInApp: false });

  it('ships with gym pages still on the web until the app route has reached phones', () => {
    expect(GYM_PAGES_OPEN_IN_APP).toBe(false);
    expect(buildAppleAppSiteAssociationPaths()).toEqual(paths);
  });

  it.each(['verify-email', 'confirm-email', 'confirm-first-password'])(
    'keeps new %s links in the browser with pre-verification association rules',
    (name) => {
      const olderPaths = paths.filter((pattern) => !pattern.includes('/auth/confirm-'));
      expect(opensInApp(olderPaths, `/auth/${name}#token=example`)).toBe(true);
      const link = `/api/links/auth/${name}#token=example`;
      expect(opensInApp(olderPaths, link)).toBe(false);
      expect(opensInApp(paths, link)).toBe(false);
    },
  );

  it('ends with the catch-all, and every exclusion sits above it', () => {
    expect(paths.at(-1)).toBe('/*');
    expect(paths.slice(0, -1).every((entry) => entry.startsWith('NOT '))).toBe(true);
  });

  it('keeps a scanned gym poster in the browser', () => {
    // The exact string the poster prints, query and all.
    expect(opensInApp(paths, gymQrUrl('power-up-alabang', 'poster'))).toBe(false);
  });

  it('keeps the gym page, its poster and its manage console in the browser', () => {
    expect(opensInApp(paths, '/gym/bloclab')).toBe(false);
    expect(opensInApp(paths, '/gym/bloclab/poster')).toBe(false);
    expect(opensInApp(paths, '/gym/bloclab/manage')).toBe(false);
    // The manage console resolves a uuid as well as a slug.
    expect(opensInApp(paths, '/gym/0b5c2c0e-6d0a-4a55-9a0f-0d9f3f0a7c11/manage')).toBe(false);
  });

  it('keeps locale-prefixed gym pages in the browser too', () => {
    expect(nonDefaultLocales.length).toBeGreaterThan(0);
    for (const locale of nonDefaultLocales) {
      expect(opensInApp(paths, `/${locale}/gym/bloclab`)).toBe(false);
      expect(opensInApp(paths, `/${locale}/gym/bloclab/poster`)).toBe(false);
      expect(opensInApp(paths, `/${locale}/gym/bloclab/manage`)).toBe(false);
    }
  });

  it('keeps the board poster print page in the browser, with or without locale', () => {
    expect(opensInApp(paths, '/poster/b/home-wall')).toBe(false);
    expect(opensInApp(paths, '/poster/b/home-wall?wall=abc')).toBe(false);
    for (const locale of nonDefaultLocales) {
      expect(opensInApp(paths, `/${locale}/poster/b/x`)).toBe(false);
    }
  });

  it('keeps partner app consent and sign-in in the browser, with or without locale', () => {
    expect(opensInApp(paths, '/oauth/consent')).toBe(false);
    // The consent link carries the signed query the backend issues.
    expect(opensInApp(paths, '/oauth/consent?client_id=abc&sig=def&exp=1')).toBe(false);
    expect(opensInApp(paths, '/oauth/sign-in')).toBe(false);
    for (const locale of nonDefaultLocales) {
      expect(opensInApp(paths, `/${locale}/oauth/consent`)).toBe(false);
      expect(opensInApp(paths, `/${locale}/oauth/sign-in`)).toBe(false);
    }
  });

  it('keeps the developer console in the browser, with or without locale', () => {
    expect(opensInApp(paths, '/developers/apps')).toBe(false);
    expect(opensInApp(paths, '/developers/apps/new')).toBe(false);
    for (const locale of nonDefaultLocales) {
      expect(opensInApp(paths, `/${locale}/developers/apps`)).toBe(false);
    }
  });

  it('keeps the bare /developers overview in the browser, with or without locale', () => {
    // `NOT /developers/*` needs the slash, so this page needs its own entry.
    expect(opensInApp(paths, '/developers')).toBe(false);
    for (const locale of nonDefaultLocales) {
      expect(opensInApp(paths, `/${locale}/developers`)).toBe(false);
    }
  });

  it('keeps the NextAuth error page in the browser, with or without locale', () => {
    expect(opensInApp(paths, '/auth/confirm-email')).toBe(false);
    expect(opensInApp(paths, '/auth/confirm-first-password')).toBe(false);
    expect(opensInApp(paths, '/auth/error?error=Configuration')).toBe(false);
    for (const locale of nonDefaultLocales) {
      expect(opensInApp(paths, `/${locale}/auth/error`)).toBe(false);
    }
  });

  it('keeps app guides and their locale aliases on the website', () => {
    for (const prefix of ['', ...nonDefaultLocales.map((locale) => `/${locale}`)]) {
      for (const route of [
        '/apps',
        '/apps/',
        '/apps/kilter',
        '/apps/aurora',
        '/compare/spray-wall-apps',
        '/compare/spray-wall-apps/',
      ]) {
        expect(opensInApp(paths, `${prefix}${route}?ref=search`)).toBe(false);
      }
      expect(opensInApp(paths, `${prefix}/app`)).toBe(true);
    }
  });

  it('keeps the video rules in the browser, with or without locale', () => {
    for (const prefix of ['', ...nonDefaultLocales.map((locale) => `/${locale}`)]) {
      expect(opensInApp(paths, `${prefix}${CLIMB_VIDEO_RULES_PATH}`)).toBe(false);
    }
  });

  it('keeps a shared month recap on the website, with or without locale', () => {
    // The page the app will share, signed query and all; the app has no recap screen yet.
    for (const prefix of ['', ...nonDefaultLocales.map((locale) => `/${locale}`)]) {
      expect(opensInApp(paths, `${prefix}/profile/user_123/recap/2026-11?tz=Europe/Amsterdam`)).toBe(false);
      expect(opensInApp(paths, `${prefix}/profile/user_123/recap/2026-11?tz=UTC&exp=1&sig=abc`)).toBe(false);
    }
  });

  it('leaves the rest of a climber profile claimed', () => {
    expect(opensInApp(paths, '/profile/user_123')).toBe(true);
    expect(opensInApp(paths, '/profile/user_123/statistics')).toBe(true);
    for (const locale of nonDefaultLocales) {
      expect(opensInApp(paths, `/${locale}/profile/user_123`)).toBe(true);
    }
  });

  it('still opens the login link the verify-email redirect sends in the app', () => {
    expect(opensInApp(paths, '/auth/login?verified=true')).toBe(true);
  });

  it('still opens the board link the poster QR prints in the app', () => {
    // The URL `boardQrUrl` builds for a board poster, query and all.
    expect(opensInApp(paths, boardQrUrl('home-wall', 'board'))).toBe(true);
    expect(opensInApp(paths, '/b/home-wall?wall=abc&src=qr&medium=board')).toBe(true);
  });

  it('still opens the gym directory in the app, which has that screen', () => {
    expect(opensInApp(paths, '/gyms')).toBe(true);
    expect(opensInApp(paths, '/gyms/mine')).toBe(true);
    for (const locale of nonDefaultLocales) {
      expect(opensInApp(paths, `/${locale}/gyms`)).toBe(true);
    }
  });

  it('still opens session, board and climb links in the app', () => {
    expect(opensInApp(paths, '/join/5d3b1c7e-2a4f-4f0e-9d53-6f1a2b3c4d5e')).toBe(true);
    expect(opensInApp(paths, '/b/home-wall/40/list')).toBe(true);
    expect(opensInApp(paths, '/kilter/original/12x12/bolt-ons/40/view/some-climb')).toBe(true);
    expect(opensInApp(paths, '/es/kilter/original/12x12/bolt-ons/40/view/some-climb')).toBe(true);
    expect(opensInApp(paths, '/')).toBe(true);
  });

  it('opens shared playlist and setter links in the app, which has those screens', () => {
    expect(opensInApp(paths, '/playlists/5d3b1c7e-2a4f-4f0e-9d53-6f1a2b3c4d5e')).toBe(true);
    expect(opensInApp(paths, '/setter/jimmy%20webb')).toBe(true);
    for (const locale of nonDefaultLocales) {
      expect(opensInApp(paths, `/${locale}/playlists/5d3b1c7e-2a4f-4f0e-9d53-6f1a2b3c4d5e`)).toBe(true);
      expect(opensInApp(paths, `/${locale}/setter/jimmy%20webb`)).toBe(true);
    }
  });

  it('keeps the infrastructure exclusions it already had', () => {
    expect(opensInApp(paths, '/api/v1/kilter/grades')).toBe(false);
    expect(opensInApp(paths, '/_next/static/chunks/main.js')).toBe(false);
    expect(opensInApp(paths, '/monitoring')).toBe(false);
    expect(opensInApp(paths, '/.well-known/assetlinks.json')).toBe(false);
  });

  it('pins the full list, so a reorder or a dropped entry is a visible diff', () => {
    expect(paths).toEqual([
      'NOT /api/*',
      'NOT /_next/*',
      'NOT /monitoring',
      'NOT /.well-known/*',
      'NOT /gym/*',
      'NOT /es/gym/*',
      'NOT /fr/gym/*',
      'NOT /de/gym/*',
      'NOT /it/gym/*',
      'NOT /zh-CN/gym/*',
      'NOT /poster/*',
      'NOT /es/poster/*',
      'NOT /fr/poster/*',
      'NOT /de/poster/*',
      'NOT /it/poster/*',
      'NOT /zh-CN/poster/*',
      'NOT /oauth/*',
      'NOT /es/oauth/*',
      'NOT /fr/oauth/*',
      'NOT /de/oauth/*',
      'NOT /it/oauth/*',
      'NOT /zh-CN/oauth/*',
      'NOT /developers/*',
      'NOT /es/developers/*',
      'NOT /fr/developers/*',
      'NOT /de/developers/*',
      'NOT /it/developers/*',
      'NOT /zh-CN/developers/*',
      'NOT /apps/*',
      'NOT /es/apps/*',
      'NOT /fr/apps/*',
      'NOT /de/apps/*',
      'NOT /it/apps/*',
      'NOT /zh-CN/apps/*',
      'NOT /profile/*/recap/*',
      'NOT /es/profile/*/recap/*',
      'NOT /fr/profile/*/recap/*',
      'NOT /de/profile/*/recap/*',
      'NOT /it/profile/*/recap/*',
      'NOT /zh-CN/profile/*/recap/*',
      'NOT /developers',
      'NOT /es/developers',
      'NOT /fr/developers',
      'NOT /de/developers',
      'NOT /it/developers',
      'NOT /zh-CN/developers',
      'NOT /auth/error',
      'NOT /es/auth/error',
      'NOT /fr/auth/error',
      'NOT /de/auth/error',
      'NOT /it/auth/error',
      'NOT /zh-CN/auth/error',
      'NOT /auth/confirm-email',
      'NOT /es/auth/confirm-email',
      'NOT /fr/auth/confirm-email',
      'NOT /de/auth/confirm-email',
      'NOT /it/auth/confirm-email',
      'NOT /zh-CN/auth/confirm-email',
      'NOT /auth/confirm-first-password',
      'NOT /es/auth/confirm-first-password',
      'NOT /fr/auth/confirm-first-password',
      'NOT /de/auth/confirm-first-password',
      'NOT /it/auth/confirm-first-password',
      'NOT /zh-CN/auth/confirm-first-password',
      'NOT /apps',
      'NOT /es/apps',
      'NOT /fr/apps',
      'NOT /de/apps',
      'NOT /it/apps',
      'NOT /zh-CN/apps',
      'NOT /compare/spray-wall-apps',
      'NOT /es/compare/spray-wall-apps',
      'NOT /fr/compare/spray-wall-apps',
      'NOT /de/compare/spray-wall-apps',
      'NOT /it/compare/spray-wall-apps',
      'NOT /zh-CN/compare/spray-wall-apps',
      'NOT /compare/spray-wall-apps/',
      'NOT /es/compare/spray-wall-apps/',
      'NOT /fr/compare/spray-wall-apps/',
      'NOT /de/compare/spray-wall-apps/',
      'NOT /it/compare/spray-wall-apps/',
      'NOT /zh-CN/compare/spray-wall-apps/',
      'NOT /video-rules',
      'NOT /es/video-rules',
      'NOT /fr/video-rules',
      'NOT /de/video-rules',
      'NOT /it/video-rules',
      'NOT /zh-CN/video-rules',
      '/*',
    ]);
  });
});

describe('apple-app-site-association paths with gym pages opening in the app', () => {
  const paths = buildAppleAppSiteAssociationPaths({ gymPagesOpenInApp: true });
  const pathsBefore = buildAppleAppSiteAssociationPaths({ gymPagesOpenInApp: false });
  const prefixes = ['', ...nonDefaultLocales.map((locale) => `/${locale}`)];

  it('opens a gym page in the app, with or without locale', () => {
    for (const prefix of prefixes) {
      expect(opensInApp(paths, `${prefix}/gym/toolbox`)).toBe(true);
    }
    expect(opensInApp(paths, '/es/gym/toolbox')).toBe(true);
    expect(opensInApp(paths, '/gym/0b5c2c0e-6d0a-4a55-9a0f-0d9f3f0a7c11')).toBe(true);
  });

  it('opens a scanned gym poster in the app, query and all, so the app can count it', () => {
    expect(opensInApp(paths, gymQrUrl('toolbox', 'poster'))).toBe(true);
  });

  it('keeps the print sheet and the staff console in the browser, with or without locale', () => {
    for (const prefix of prefixes) {
      expect(opensInApp(paths, `${prefix}/gym/toolbox/poster`)).toBe(false);
      expect(opensInApp(paths, `${prefix}/gym/toolbox/manage`)).toBe(false);
      expect(opensInApp(paths, `${prefix}/gym/toolbox/manage?tab=boards`)).toBe(false);
    }
    expect(opensInApp(paths, '/gym/0b5c2c0e-6d0a-4a55-9a0f-0d9f3f0a7c11/manage')).toBe(false);
  });

  it('keeps any page added below a gym in the browser without listing it', () => {
    expect(opensInApp(paths, '/gym/toolbox/some-future-page')).toBe(false);
    expect(opensInApp(paths, '/gym/toolbox/manage/members/invite')).toBe(false);
  });

  it('keeps a trailing-slash gym page in the browser, where www redirects it', () => {
    // `*` may match nothing, so `/gym/toolbox/` is a page below a gym to Apple.
    expect(opensInApp(paths, '/gym/toolbox/')).toBe(false);
  });

  it('leaves the bare prefix as before, and claims `/gym/` (www has no page at either)', () => {
    expect(opensInApp(paths, '/gym')).toBe(opensInApp(pathsBefore, '/gym'));
    expect(opensInApp(paths, '/gym')).toBe(true);
    // Before, `NOT /gym/*` matched it with an empty `*`; now nothing excludes it.
    // The app has no route for it either, so it lands on Home, like `/gym`.
    expect(opensInApp(pathsBefore, '/gym/')).toBe(false);
    expect(opensInApp(paths, '/gym/')).toBe(true);
  });

  it('leaves the gym directory, gym claim pages and everything else as they were', () => {
    for (const url of [
      '/gyms',
      '/gyms/mine',
      '/es/gyms',
      '/gym-claim/success',
      '/gym-claim/error',
      '/for-gyms',
      '/poster/b/home-wall',
      '/oauth/consent',
      '/b/home-wall?src=qr&medium=board',
      '/',
    ]) {
      expect(opensInApp(paths, url), url).toBe(opensInApp(pathsBefore, url));
    }
    expect(opensInApp(paths, '/gyms')).toBe(true);
    expect(opensInApp(paths, '/gym-claim/success')).toBe(true);
  });

  it('changes only the six gym entries', () => {
    expect(paths.slice(4, 10)).toEqual([
      'NOT /gym/*/*',
      'NOT /es/gym/*/*',
      'NOT /fr/gym/*/*',
      'NOT /de/gym/*/*',
      'NOT /it/gym/*/*',
      'NOT /zh-CN/gym/*/*',
    ]);
    expect([...paths.slice(0, 4), ...paths.slice(10)]).toEqual([...pathsBefore.slice(0, 4), ...pathsBefore.slice(10)]);
  });
});

describe('GET /.well-known/apple-app-site-association', () => {
  it('serves the built document as JSON for the Boardsesh app id', async () => {
    const response = GET();
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toContain('application/json');
    const body = (await response.json()) as ReturnType<typeof buildAppleAppSiteAssociation>;
    expect(body).toEqual(buildAppleAppSiteAssociation());
    expect(body).toMatchObject({ applinks: { details: [{ appID: APPLE_APP_ID }] } });
    expect(body.applinks.details[0].paths).toEqual(buildAppleAppSiteAssociationPaths());
  });
});
