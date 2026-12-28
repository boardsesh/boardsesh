import { describe, expect, it } from 'vitest';
import { DOCS_ORIGIN } from '@boardsesh/docs-links';
import { buildDocsRedirects } from '../../docs-redirects.mjs';

const EXPECTED_PATHS = {
  '/help': '/help',
  '/help/board-and-bluetooth': '/help/board-and-bluetooth',
  '/help/finding-climbs': '/help/finding-climbs',
  '/help/logbook': '/help/logbook',
  '/help/sessions': '/help/sessions',
  '/help/spray-walls': '/help/spray-walls',
  '/help/workouts': '/help/workouts',
  '/help/account': '/help/account',
  '/help/privacy': '/help/privacy',
  '/help/climb-actions': '/help/finding-climbs#climb-menu',
  '/help/playlists': '/help/finding-climbs#playlists',
  '/help/beta-videos': '/help/logbook#beta-videos',
  '/help/share-your-gym': '/help/share-your-gym',
  '/help/:path*': '/help',
  '/developers': '/developers',
  '/developers/auth': '/developers/auth',
  '/developers/sync': '/developers/sync',
  '/developers/errors': '/developers/errors',
  '/developers/reference': '/developers/reference',
  '/developers/changelog': '/developers/changelog',
  '/developers/auth.md': '/developers/auth.md',
  '/developers/sync.md': '/developers/sync.md',
  '/developers/errors.md': '/developers/errors.md',
  '/developers/reference.md': '/developers/reference.md',
  '/developers/changelog.md': '/developers/changelog.md',
  '/llms.txt': '/llms.txt',
  '/docs': '/api',
  '/spraywalls': '/help/spray-walls#how-it-works',
} as const;

/** Moved after the help cut-over; temporary until their 14-day soak ends. */
const SOAKING_PATHS = new Set<string>(['/spraywalls', '/help/share-your-gym']);

const LOCALE_CASES = [
  ['', 'en-US', 'en'],
  ['/es', 'es', 'es'],
  ['/fr', 'fr', 'fr'],
  ['/de', 'de', 'de'],
  ['/it', 'it', 'it'],
  ['/zh-CN', 'zh-CN', 'zh-CN'],
] as const;

const docsRedirects = buildDocsRedirects();

describe('www docs cut-over', () => {
  it.each(LOCALE_CASES)(
    'redirects every moved path for %s directly to its destination',
    (prefix, _locale, language) => {
      for (const [oldPath, newPath] of Object.entries(EXPECTED_PATHS)) {
        const languagePrefix = /\.(?:md|txt)$/.test(newPath) ? '' : `/${language}`;
        expect(
          docsRedirects.find((rule) => rule.source === `${prefix}${oldPath}` && !('has' in rule)),
          oldPath,
        ).toEqual({
          source: `${prefix}${oldPath}`,
          destination: `${DOCS_ORIGIN}${languagePrefix}${newPath}`,
          permanent: prefix !== '' && !SOAKING_PATHS.has(oldPath),
        });
      }
    },
  );

  it.each(LOCALE_CASES.slice(1))(
    'honours saved %s preferences only on unprefixed paths',
    (_prefix, locale, language) => {
      for (const [oldPath, newPath] of Object.entries(EXPECTED_PATHS)) {
        const languagePrefix = /\.(?:md|txt)$/.test(newPath) ? '' : `/${language}`;
        expect(
          docsRedirects.find((rule) => rule.source === oldPath && rule.has?.[0].value === locale),
          oldPath,
        ).toMatchObject({
          destination: `${DOCS_ORIGIN}${languagePrefix}${newPath}`,
          permanent: false,
          has: [{ type: 'cookie', key: 'boardsesh-locale', value: locale }],
        });
      }
      expect(docsRedirects.some((rule) => rule.source.startsWith(`/${locale}/`) && 'has' in rule)).toBe(false);
    },
  );

  it('keeps language negotiation temporary when the preference changes or clears', () => {
    for (const [locale, language] of [
      [undefined, 'en'],
      ['es', 'es'],
      ['de', 'de'],
      [undefined, 'en'],
    ]) {
      const rule = docsRedirects.find(
        (candidate) => candidate.source === '/help' && (!('has' in candidate) || candidate.has?.[0].value === locale),
      );
      expect(rule).toMatchObject({ destination: `${DOCS_ORIGIN}/${language}/help`, permanent: false });
      expect(docsRedirects.find((candidate) => candidate.source === '/es/help' && !('has' in candidate))).toEqual({
        source: '/es/help',
        destination: `${DOCS_ORIGIN}/es/help`,
        permanent: true,
      });
    }
  });

  it('never makes an unprefixed source permanent, including cookie rules and defaults', () => {
    for (const oldPath of Object.keys(EXPECTED_PATHS)) {
      const rules = docsRedirects.filter((rule) => rule.source === oldPath);
      expect(rules.length, oldPath).toBeGreaterThan(0);
      expect(
        rules.every((rule) => rule.permanent === false),
        oldPath,
      ).toBe(true);
    }
  });

  it('places cookie preferences and aliases before their defaults and catch-all', () => {
    const defaultHub = docsRedirects.findIndex((rule) => rule.source === '/help' && !('has' in rule));
    expect(docsRedirects.findIndex((rule) => rule.source === '/help' && 'has' in rule)).toBeLessThan(defaultHub);
    for (const [prefix] of LOCALE_CASES) {
      const catchAll = docsRedirects.findIndex((rule) => rule.source === `${prefix}/help/:path*` && !('has' in rule));
      for (const alias of ['climb-actions', 'playlists', 'beta-videos']) {
        expect(
          docsRedirects.findIndex((rule) => rule.source === `${prefix}/help/${alias}` && !('has' in rule)),
        ).toBeLessThan(catchAll);
      }
    }
  });

  it('keeps apps, terms and gym-mcp on www', () => {
    for (const [prefix] of LOCALE_CASES) {
      for (const pathname of ['apps', 'terms', 'gym-mcp', ':path*']) {
        expect(docsRedirects.some((rule) => rule.source === `${prefix}/developers/${pathname}`)).toBe(false);
      }
    }
  });

  it('keeps the spray wall directory on www while /spraywalls moves', () => {
    for (const [prefix] of LOCALE_CASES) {
      expect(docsRedirects.some((rule) => rule.source.startsWith(`${prefix}/spraywalls/`))).toBe(false);
      expect(docsRedirects.filter((rule) => rule.source === `${prefix}/spraywalls`).length).toBeGreaterThan(0);
    }
  });

  it('preserves browser-carried fragments for ordinary topic redirects', () => {
    const boardRule = docsRedirects.find((rule) => rule.source === '/help/board-and-bluetooth' && !('has' in rule));
    expect(boardRule?.destination).not.toContain('#');
    expect(docsRedirects).toHaveLength(Object.keys(EXPECTED_PATHS).length * (LOCALE_CASES.length * 2 - 1));
  });
});
