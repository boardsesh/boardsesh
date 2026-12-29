import { describe, expect, it } from 'vite-plus/test';
import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from '@/app/lib/i18n/config';
import { SUPPORTED_BOARDS } from '@boardsesh/shared-schema';
import { CLAUDE_SEARCH_BOARD_ROOTS, isBlockedCrawler, LOCALE_PATH_SEGMENTS } from '../crawler-policy';

const HEADLESS_CHROME_USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36';

// What a partner's coding agent, test run or server sends. Each one carries a
// signature from AUTOMATION_SIGNATURE_TOKENS.
const AUTOMATED_USER_AGENTS = [
  HEADLESS_CHROME_USER_AGENT,
  'curl/8.9.1',
  'python-requests/2.32.3',
  'Go-http-client/2.0',
] as const;

const PARTNER_OAUTH_PATHS = [
  '/v1/me',
  '/v1/connection',
  // The name the design doc used before the API moved to /v1/.
  '/v1/partner/workouts',
  '/api/auth/oauth2/authorize',
  '/api/auth/oauth2/token',
  '/.well-known/oauth-authorization-server/api/auth',
  '/oauth/consent',
  '/oauth/sign-in',
  '/developers',
  '/developers/apps',
  '/auth/login',
] as const;

describe('automation default-deny exemptions for partner OAuth', () => {
  describe.each(PARTNER_OAUTH_PATHS)('GET %s', (pathname) => {
    it.each(AUTOMATED_USER_AGENTS)('lets %s through', (userAgent) => {
      expect(isBlockedCrawler(userAgent, { method: 'GET', pathname })).toBe(false);
    });

    it('still refuses a named crawler, whatever the path', () => {
      expect(isBlockedCrawler('GPTBot/1.4', { method: 'GET', pathname })).toBe(true);
    });
  });

  it.each(['/', '/setter/jimmy', '/auth/register', '/api/auth/session', '/oauthish', '/developersish'])(
    'keeps refusing automation on %s',
    (pathname) => {
      for (const userAgent of AUTOMATED_USER_AGENTS) {
        expect(isBlockedCrawler(userAgent, { method: 'GET', pathname })).toBe(true);
      }
    },
  );

  it('lists every locale www serves', () => {
    expect([...LOCALE_PATH_SEGMENTS].sort()).toEqual(
      SUPPORTED_LOCALES.filter((locale) => locale !== DEFAULT_LOCALE).sort(),
    );
  });

  describe.each(['es', 'fr', 'de', 'it', 'zh-CN'])('under the /%s locale prefix', (locale) => {
    it.each(['/oauth/consent', '/oauth/sign-in', '/developers', '/developers/apps', '/llms.txt', '/auth/login'])(
      'lets automation reach %s',
      (path) => {
        for (const userAgent of AUTOMATED_USER_AGENTS) {
          expect(isBlockedCrawler(userAgent, { method: 'GET', pathname: `/${locale}${path}` })).toBe(false);
        }
      },
    );

    it('still refuses a named crawler', () => {
      expect(isBlockedCrawler('GPTBot/1.4', { method: 'GET', pathname: `/${locale}/oauth/consent` })).toBe(true);
    });

    // The API surfaces are never localized, and other pages stay covered.
    it.each(['/v1/me', '/auth/register', '/setter/jimmy'])('keeps refusing automation on %s', (path) => {
      expect(isBlockedCrawler('curl/8.9.1', { method: 'GET', pathname: `/${locale}${path}` })).toBe(true);
    });
  });

  it('leaves a real browser alone on a page outside the exemptions', () => {
    const chromeUserAgent =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
    expect(isBlockedCrawler(chromeUserAgent, { method: 'GET', pathname: '/setter/jimmy' })).toBe(false);
  });
});

describe('AI search crawl cost scope (#8122, #9293)', () => {
  const restrictedAgents = [
    'Mozilla/5.0 (compatible; Claude-SearchBot/1.0)',
    'Mozilla/5.0 (compatible; PerplexityBot/1.0)',
  ];
  const restrictedPaths = [
    '/b/gym-board/40/view/climb',
    '/b/gym-board/40/list',
    '/b/gym-board/40/list/',
    '/kilter/original/12x12/screw/40/view/climb',
    '/tension/two/12x12/wood/40/list',
    '/spray/layout/size/sets/25/view/climb',
    '/setter',
    '/setter/jimmy',
  ];
  it('covers supported boards without importing the catalogue at runtime', () => {
    expect([...CLAUDE_SEARCH_BOARD_ROOTS].sort()).toEqual(['b', ...SUPPORTED_BOARDS].sort());
  });
  it.each(['', ...LOCALE_PATH_SEGMENTS.map((locale) => `/${locale}`)])('blocks entity GETs under %s', (locale) => {
    for (const agent of restrictedAgents) {
      for (const path of restrictedPaths) {
        expect(isBlockedCrawler(agent, { method: 'GET', pathname: `${locale}${path}` })).toBe(true);
        expect(
          isBlockedCrawler(agent, { method: 'GET', pathname: `${locale}${path}` }, { automationDefaultDeny: false }),
        ).toBe(true);
      }
    }
  });
  it.each(['', ...LOCALE_PATH_SEGMENTS.map((locale) => `/${locale}`)])(
    'adds only the Perplexity directory scope under %s',
    (locale) => {
      const perplexity = 'Mozilla/5.0 (compatible; PerplexityBot/1.0)';
      const claude = 'Mozilla/5.0 (compatible; Claude-SearchBot/1.0)';
      for (const path of [
        '/gyms',
        '/b/gym-board',
        '/b/gym-board/40/play/climb',
        '/b/gym-board/40/listing',
        '/gym/kilter',
        '/gym/kilter/board',
      ]) {
        expect(isBlockedCrawler(perplexity, { method: 'GET', pathname: `${locale}${path}` })).toBe(true);
        expect(isBlockedCrawler(claude, { method: 'GET', pathname: `${locale}${path}` })).toBe(false);
        for (const agent of ['Perplexity-User', 'Googlebot', 'Amzn-SearchBot', 'Slackbot']) {
          expect(isBlockedCrawler(agent, { method: 'GET', pathname: `${locale}${path}` })).toBe(false);
        }
      }
      expect(isBlockedCrawler(perplexity, { method: 'GET', pathname: `${locale}/gyms/tension` })).toBe(false);
    },
  );
  it.each([
    '/',
    '/apps',
    '/apps/kilter',
    '/apps/aurora',
    '/apps/moonboard',
    '/apps/woods',
    '/compare/spray-wall-apps',
    '/boards',
    '/sitemap.xml',
    '/sitemaps/app-guides.xml',
    '/robots.txt',
    '/gyms/tension',
    '/api/v1/b/board/view/climb',
    '/api/og/setter/jimmy',
    '/developers/kilter/list',
    '/gyms/kilter/list',
    '/playlists/abc/list',
    '/setterish/jimmy',
    '/boulder/40/view/climb',
    '/es/api/v1/kilter/list',
  ])('keeps %s accessible', (pathname) => {
    for (const agent of restrictedAgents) {
      expect(isBlockedCrawler(agent, { method: 'GET', pathname })).toBe(false);
    }
  });
  it.each(['HEAD', 'POST', 'PUT', 'OPTIONS'])('does not broaden restrictions to %s', (method) => {
    for (const agent of restrictedAgents) {
      for (const pathname of ['/b/board/40/view/climb', '/b/board', '/gyms']) {
        expect(isBlockedCrawler(agent, { method, pathname })).toBe(false);
      }
    }
  });
  it('keeps other crawlers and human-triggered fetchers allowed on restricted paths', () => {
    for (const agent of ['OAI-SearchBot', 'Claude-User', 'Googlebot', 'Amzn-SearchBot', 'Mozilla/5.0']) {
      expect(isBlockedCrawler(agent, { method: 'GET', pathname: '/b/board/40/view/climb' })).toBe(false);
    }
  });
});
