/**
 * Shared i18n mock for unit tests.
 *
 * Tests in this repo render React components that use react-i18next's
 * `useTranslation` hook. Without an i18n provider, `t()` returns the bare
 * key, which breaks assertions that look for the rendered English string.
 *
 * This helper resolves keys against the real `en-US` JSON catalogs so tests
 * can keep asserting on the English copy a user actually sees, without each
 * test file having to register its own per-key translation map.
 *
 * Usage (top of test file):
 *
 *   import { vi } from 'vite-plus/test';
 *   import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';
 *
 *   vi.mock('react-i18next', () => ({
 *     useTranslation: (ns?: string) => ({
 *       t: (key: string, options?: Record<string, unknown>) => tFromCatalog(ns, key, options),
 *       i18n: { language: 'en-US' },
 *     }),
 *     Trans: ({ children }: { children?: React.ReactNode }) => children ?? null,
 *   }));
 */

import enReferralAdmin from '@boardsesh/i18n/locales/en-US/referralAdmin.json';
import enAdmin from '@boardsesh/i18n/locales/en-US/admin.json';
import enAurora from '@boardsesh/i18n/locales/en-US/aurora.json';
import enAuth from '@boardsesh/i18n/locales/en-US/auth.json';
import enBoards from '@boardsesh/i18n/locales/en-US/boards.json';
import enClimbs from '@boardsesh/i18n/locales/en-US/climbs.json';
import enConsent from '@boardsesh/i18n/locales/en-US/consent.json';
import enCnc from '@boardsesh/i18n/locales/en-US/cnc.json';
import enCncLegal from '@boardsesh/i18n/locales/en-US/cnc-legal.json';
import enCommon from '@boardsesh/i18n/locales/en-US/common.json';
import enDevelopers from '@boardsesh/i18n/locales/en-US/developers.json';
import enFeed from '@boardsesh/i18n/locales/en-US/feed.json';
import enGyms from '@boardsesh/i18n/locales/en-US/gyms.json';
import enGymFinder from '@boardsesh/i18n/locales/en-US/gymFinder.json';
import enKiosk from '@boardsesh/i18n/locales/en-US/kiosk.json';
import enMarketing from '@boardsesh/i18n/locales/en-US/marketing.json';
import enWebsite from '@boardsesh/i18n/locales/en-US/website.json';
import enNotifications from '@boardsesh/i18n/locales/en-US/notifications.json';
import enOauth from '@boardsesh/i18n/locales/en-US/oauth.json';
import enPlaylists from '@boardsesh/i18n/locales/en-US/playlists.json';
import enProfile from '@boardsesh/i18n/locales/en-US/profile.json';
import enSession from '@boardsesh/i18n/locales/en-US/session.json';
import enSettings from '@boardsesh/i18n/locales/en-US/settings.json';
import enYou from '@boardsesh/i18n/locales/en-US/you.json';

const CATALOGS: Record<string, unknown> = {
  admin: enAdmin,
  referralAdmin: enReferralAdmin,
  aurora: enAurora,
  auth: enAuth,
  boards: enBoards,
  climbs: enClimbs,
  cnc: enCnc,
  'cnc-legal': enCncLegal,
  common: enCommon,
  consent: enConsent,
  developers: enDevelopers,
  feed: enFeed,
  gyms: enGyms,
  gymFinder: enGymFinder,
  kiosk: enKiosk,
  marketing: enMarketing,
  website: enWebsite,
  notifications: enNotifications,
  oauth: enOauth,
  playlists: enPlaylists,
  profile: enProfile,
  session: enSession,
  settings: enSettings,
  you: enYou,
};

const DEFAULT_NAMESPACE = 'common';

function navigate(root: unknown, segments: string[]): unknown {
  let current: unknown = root;
  for (const segment of segments) {
    if (typeof current !== 'object' || current === null) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

function interpolate(template: string, options?: Record<string, unknown>): string {
  if (!options) {
    return template;
  }
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_match, name: string) => {
    const value = options[name];
    if (value === undefined || value === null) {
      return `{{${name}}}`;
    }
    if (typeof value === 'string') {
      return value;
    }
    if (typeof value === 'number' || typeof value === 'boolean') {
      return String(value);
    }
    return JSON.stringify(value);
  });
}

/**
 * Resolve a translation key against the real en-US JSON catalogs.
 *
 * - Supports nested keys: `actions.tick.drawer.signInRequired`
 * - Honors i18next plural suffixes (`_one`, `_other`) when an integer `count`
 *   is provided
 * - Performs simple `{{var}}` interpolation
 * - Returns the bare key if nothing matches, mirroring i18next's fallback
 * - Accepts namespace as a string, an array (uses first entry), or undefined
 * - Honors `options.ns` overrides, mirroring `t(key, { ns: 'common' })`
 */
export function tFromCatalog(
  namespace: string | readonly string[] | undefined,
  key: string,
  options?: Record<string, unknown>,
): string {
  // Resolve namespace: explicit options.ns wins, then `ns:key` colon syntax,
  // then the namespace passed to useTranslation (string or first of array),
  // then the default.
  const optsNs = typeof options?.ns === 'string' ? (options.ns as string) : undefined;
  let resolvedNs: string;
  if (optsNs) {
    resolvedNs = optsNs;
  } else if (Array.isArray(namespace)) {
    resolvedNs = namespace[0] ?? DEFAULT_NAMESPACE;
  } else {
    resolvedNs = (namespace as string | undefined) ?? DEFAULT_NAMESPACE;
  }
  let resolvedKey = key;
  const colon = key.indexOf(':');
  if (colon > 0) {
    resolvedNs = key.slice(0, colon);
    resolvedKey = key.slice(colon + 1);
  }

  const catalog = CATALOGS[resolvedNs];
  if (!catalog) {
    return key;
  }

  const segments = resolvedKey.split('.');
  const lastIndex = segments.length - 1;

  // i18next pluralization: try `<key>_one` / `<key>_other` first when count is integer
  const count = options?.count;
  if (typeof count === 'number' && Number.isFinite(count)) {
    const suffix = count === 1 ? '_one' : '_other';
    const pluralSegments = [...segments];
    pluralSegments[lastIndex] = `${pluralSegments[lastIndex]}${suffix}`;
    const pluralValue = navigate(catalog, pluralSegments);
    if (typeof pluralValue === 'string') {
      return interpolate(pluralValue, options);
    }
  }

  const value = navigate(catalog, segments);
  if (typeof value === 'string') {
    return interpolate(value, options);
  }

  return key;
}
