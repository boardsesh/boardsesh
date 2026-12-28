// The iOS universal-link association file, as data.
//
// The app claims every www path so a shared climb, board or session link opens
// in the app. That claim is only safe for paths the app has a screen for: iOS
// hands a claimed URL to the app without loading the page, the Expo router
// matches nothing, and `+not-found` drops the climber on Home with no error.
//
// Gym pages are the case that matters. Until the app had a `/gym/{slug}`
// screen, an iPhone with Boardsesh installed that scanned a gym poster opened
// the app on Home. The www page never loaded, so `Gym QR Scanned` never fired
// and the scan was not counted. `/gym/{slug}/poster` and `/gym/{slug}/manage`
// are web-only by design (see packages/mobile/src/lib/gym-manage-url.ts) and
// stay in the browser whichever way `GYM_PAGES_OPEN_IN_APP` is set.
//
// Lives outside the route file because a Next route module may only export its
// HTTP handlers, and the path list needs a test of its own.

import { APPLE_APP_ID } from '@boardsesh/shared-schema/app-links';
import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from '@/app/lib/i18n/config';

export { APPLE_APP_ID };

/**
 * Whether iOS opens a gym's page (`/gym/{slug}`, and `/es/gym/{slug}` and the
 * other locale forms) in the app. Off until the app's `/gym/{slug}` route has
 * reached the phones that will read this file.
 *
 * The order is the whole point. iOS hands a claimed URL to whatever bundle the
 * phone is running, and a bundle without the route sends the climber Home with
 * no gym and no scan counted (`+not-found`). So: ship the route by OTA first,
 * wait until the fleet runs it (see "Invariant: the association file can't
 * claim a path the installed app has no route for" in
 * docs/operations/mobile-ota-updates.md), then set this to `true`. The flip
 * changes two things: this constant, and the guard in
 * `__tests__/apple-app-site-association.test.ts` that asserts it ships `false`.
 * Phones pick up the change over about a week (see the route), and going back
 * is the same two edits with the same lag.
 *
 * Either way, every page below a gym (`/gym/{slug}/poster`, `/gym/{slug}/manage`
 * and any added later) stays in the browser.
 */
export const GYM_PAGES_OPEN_IN_APP = false;

/**
 * Path prefixes that are web-only: the app has no screen for them, so iOS must
 * leave them in the browser. Each is excluded at the root and under every
 * locale prefix. Written without a trailing slash; the builder adds `/*`.
 *
 * The builder puts the gym entry in front of these: `/gym` while gym pages stay
 * on the web, and `/gym/*` once they open in the app (`GYM_PAGES_OPEN_IN_APP`). Apple's `*` crosses slashes,
 * so `/gym` becomes `NOT /gym/*`, the page and everything below it. `/gym/*`
 * puts a literal slash and a second wildcard after the slug, so its exclusion
 * matches only what is below a gym: the poster, the console, and any page added
 * there later, without having to list them. Neither covers `/gyms`: the slash
 * after `gym` is literal, so the gym directory keeps opening in the app, which
 * has that screen.
 *
 * `/poster` is the printable board QR page (`/poster/b/{slug}`). The code it
 * prints points at `/b/{slug}`, which still opens the app; the print page
 * itself must load in the browser, including when a phone opens it from the
 * app's in-app browser or from a shared link.
 *
 * `/oauth` is where a partner app sends a climber to sign in and approve access,
 * and `/developers` is the developer console. Neither has an app screen. A
 * claimed consent link would land on Home and the partner's sign-in would never
 * finish. Phones pick up this file days after it changes (see the route), so
 * these entries have to be live at least a week before those pages ship.
 *
 * The last entry is a climber's shared month (`/profile/{id}/recap/{month}`).
 * The app has the profile screen but no recap screen yet, so a claimed link would
 * open the profile at best and Home at worst, and the visitor would never see the
 * month they were sent. Apple's `*` crosses slashes, so the one wildcard in the
 * entry stands for the id, and the exclusion it becomes leaves `/profile/{id}`
 * claimed. Drop it in the release after the app gains the recap route.
 */
export const WEB_ONLY_PATH_PREFIXES = ['/poster', '/oauth', '/developers', '/apps', '/profile/*/recap'] as const;

/**
 * Exact paths that are web-only, excluded at the root and under every locale
 * prefix. `NOT /developers/*` needs the literal slash, so it does not match the
 * `/developers` overview page itself.
 *
 * `/auth/error` is where NextAuth sends a failed social sign-in (`pages.error`).
 * The app has no such screen, so a partner's sign-in would land on Home. It is
 * this page only: `/auth/login` stays claimed, because the verify-email redirect
 * goes there and has to keep opening the app.
 *
 * `/video-rules` is the page a climber reads before they agree to the rules for
 * videos. The app links to it and has no screen of its own.
 */
export const WEB_ONLY_EXACT_PATHS = [
  '/developers',
  '/auth/error',
  // Explicit confirmation runs on the website, including links opened from iOS Mail.
  '/auth/confirm-email',
  '/auth/confirm-first-password',
  '/apps',
  '/compare/spray-wall-apps',
  '/compare/spray-wall-apps/',
  '/video-rules',
] as const;

/** Non-page paths the OS or a build tool fetches. Never locale-prefixed. */
const INFRASTRUCTURE_EXCLUSIONS = ['NOT /api/*', 'NOT /_next/*', 'NOT /monitoring', 'NOT /.well-known/*'] as const;

/**
 * The locale segments www serves pages under (`/es/...`, `/fr/...`). The default
 * locale lives at the root and has no segment.
 */
function localePathSegments(): string[] {
  return SUPPORTED_LOCALES.filter((locale) => locale !== DEFAULT_LOCALE);
}

/** One `NOT` entry for the pattern at the root, then one under each locale. */
function exclusionsForEveryLocale(pathPattern: string): string[] {
  return [`NOT ${pathPattern}`, ...localePathSegments().map((localeSegment) => `NOT /${localeSegment}${pathPattern}`)];
}

/** The gym entry for `WEB_ONLY_PATH_PREFIXES`: the whole gym tree, or only what is below a gym. */
function gymPathPrefix(gymPagesOpenInApp: boolean): string {
  return gymPagesOpenInApp ? '/gym/*' : '/gym';
}

/**
 * The `paths` array for the association file.
 *
 * Order is the contract: iOS walks the list top to bottom and stops at the
 * first pattern that matches, so every `NOT` entry has to sit above the
 * catch-all `/*`. A `NOT` placed after it is never reached.
 *
 * The locale variants are spelled out because a pattern is matched against the
 * whole path from its start. `NOT /gym/*` does not match `/es/gym/{slug}`; the
 * app opens that form through `+not-found`, which strips the locale and retries.
 *
 * `options` exists for the tests; the route always serves the constant.
 */
export function buildAppleAppSiteAssociationPaths(
  options: { gymPagesOpenInApp: boolean } = { gymPagesOpenInApp: GYM_PAGES_OPEN_IN_APP },
): string[] {
  const pathPrefixes = [gymPathPrefix(options.gymPagesOpenInApp), ...WEB_ONLY_PATH_PREFIXES];
  const webOnlyExclusions = [
    ...pathPrefixes.flatMap((pathPrefix) => exclusionsForEveryLocale(`${pathPrefix}/*`)),
    ...WEB_ONLY_EXACT_PATHS.flatMap((exactPath) => exclusionsForEveryLocale(exactPath)),
  ];
  return [...INFRASTRUCTURE_EXCLUSIONS, ...webOnlyExclusions, '/*'];
}

export function buildAppleAppSiteAssociation() {
  return {
    applinks: {
      apps: [],
      details: [
        {
          appID: APPLE_APP_ID,
          paths: buildAppleAppSiteAssociationPaths(),
        },
      ],
    },
  };
}
