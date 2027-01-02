// Where a www gym link that reached the app goes.
//
// A gym's poster, its share link and Safari's "Open" banner on its page point at
// `www.boardsesh.com/gym/{slug}`. iOS hands that URL to the app (the banner
// always; a tapped link once the association file claims the path), and the
// app's gym page lives at `/gyms/[gym]` (it takes a slug or a uuid).
// `app/gym/[gym]/index.tsx` sends the link there with this href. A locale form
// (`/es/gym/{slug}`) gets here through `+not-found`, which strips the prefix.
//
// Expo Router turns that href back into the string `/gyms/{slug}` and matches it
// again, so a slug spelled like a static screen beside `[gym]` (`mine`, `edit`,
// …) would open that screen. The backend reserves no slugs, so those open the
// www gym page instead.
//
// Everything deeper, `/gym/{slug}/poster` and `/gym/{slug}/manage` today, is a
// web page by design (the print sheet, the staff console; see
// src/lib/gym-manage-url.ts). `app/gym/[gym]/[...rest].tsx` hands those back to
// the system browser with the URL this builds.
//
// A signed-out climber is sent to sign in first, so the provider keeps the link
// through sign-in (`parseGymLinkPath`), the same way it keeps a board link. It
// keeps www's "Open in Boardsesh" link (`com.boardsesh.app://gyms/{uuid}`) too.
// Pure so every rule is a unit test.

import { buildGymQrHref, parseGymQrLanding, type GymPageQrMedium } from '@boardsesh/analytics';
import { WEB_BASE_URL } from '../../lib/env';
import { parseDeepLinkQueryEntries } from '../../lib/deep-link-query';
import { qrLandingParams, splitBoardseshLink } from '../../lib/routing/board-deep-link';
import { isSafeReturnPath } from '../../lib/routing/read-only-routes';
import { gymPageHref, isGymUuid, type GymPageHref } from './gym-page-route';

/** What Expo Router hands the gym routes: `gym`, the deeper segments as `rest`, every query param by name. */
export type GymLinkRouteParams = Record<string, string | string[] | undefined>;

/** Longest gym segment we will pass on; far above any slug or uuid we hand out. */
const MAX_GYM_SEGMENT_LENGTH = 200;

/** The staff console's `?tab=` (`VALID_TABS` on www): a short lower-case word. */
const MANAGE_TAB = /^[a-z]{1,32}$/;

/**
 * The static screens beside `app/gyms/[gym].tsx`. A gym slug spelled like one
 * would open that screen, not the gym. A test reads the directory, so a new
 * screen there cannot shadow a slug without being added here.
 */
export const GYM_PAGE_SHADOWED_SEGMENTS: ReadonlySet<string> = new Set([
  'analytics',
  'beacons',
  'comps',
  'edit',
  'index',
  'mine',
  'notice',
  'picks',
]);

/**
 * The gym segment, or null when it cannot name a gym: missing, repeated, a dot
 * segment, or carrying routing syntax or whitespace. The gym page treats any
 * other string as a slug or uuid and shows its own "not found" for one it
 * cannot load.
 */
function gymSegment(value: string | string[] | undefined): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  if (value === '' || value === '.' || value === '..' || value.length > MAX_GYM_SEGMENT_LENGTH) {
    return null;
  }
  return /[\s/\\()]/.test(value) ? null : value;
}

function qrMediumOf(src: string | string[] | undefined, medium: string | string[] | undefined): GymPageQrMedium | null {
  return parseGymQrLanding({ src, medium })?.medium ?? null;
}

/** Where `/gym/{segment}` goes: the app's gym page, the www page, or Home. */
export type GymLinkTarget = { kind: 'page'; href: GymPageHref } | { kind: 'web'; url: string } | { kind: 'home' };

/**
 * The app's gym page for `/gym/{slug}`, on the root stack, carrying a printed
 * code's `src=qr&medium=…` only in the canonical form the strict shared parser
 * accepts. A slug the router would read as a static screen goes to the www gym
 * page, with the same pair so www counts the scan the app never sees; a segment
 * that names no gym goes Home.
 */
export function gymLinkTarget(params: GymLinkRouteParams): GymLinkTarget {
  const gym = gymSegment(params.gym);
  if (gym === null) {
    return { kind: 'home' };
  }
  const qrMedium = qrMediumOf(params.src, params.medium);
  if (GYM_PAGE_SHADOWED_SEGMENTS.has(gym)) {
    const path = `/gym/${encodeURIComponent(gym)}`;
    return { kind: 'web', url: `${WEB_BASE_URL}${qrMedium ? buildGymQrHref(path, qrMedium) : path}` };
  }
  return { kind: 'page', href: gymPageHref(gym, 'root', undefined, { qrMedium }) };
}

function asList(value: string | string[] | undefined): string[] {
  if (value === undefined) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
}

/**
 * The www URL for a `/gym/{slug}/…` route, on `WEB_BASE_URL` whatever host the
 * link came in on. The router hands the segments back decoded, so they are
 * encoded again; empty and dot segments are dropped. The only param kept is
 * the staff console's `tab`, in its known shape. A gym segment that names
 * nothing falls back to the gym directory.
 */
export function gymSubpageWebUrl(params: GymLinkRouteParams): string {
  const gym = gymSegment(params.gym);
  if (gym === null) {
    return `${WEB_BASE_URL}/gyms`;
  }
  const segments = asList(params.rest)
    .filter((segment) => segment !== '' && segment !== '.' && segment !== '..')
    .map(encodeURIComponent);
  const path = [`/gym/${encodeURIComponent(gym)}`, ...segments].join('/');
  const tab = params.tab;
  const query = segments[0] === 'manage' && typeof tab === 'string' && MANAGE_TAB.test(tab) ? `?tab=${tab}` : '';
  return `${WEB_BASE_URL}${path}${query}`;
}

function decodedSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

/**
 * The gym path a link names, without its query: `/gym/{slug}` (www's URL) or
 * `/gyms/{uuid}` (the custom-scheme link www's "Open in Boardsesh" builds), or
 * null. `/gyms/` also holds the app's own screens (`mine`, `edit`, …), so only a
 * uuid counts there.
 */
function gymLinkBasePath(path: string): string | null {
  const segments = path.split('/').slice(1);
  if (segments.length !== 2) {
    return null;
  }
  const gym = gymSegment(decodedSegment(segments[1]) ?? undefined);
  if (gym === null) {
    return null;
  }
  if (segments[0] === 'gyms') {
    return isGymUuid(gym) ? `/gyms/${gym.toLowerCase()}` : null;
  }
  if (segments[0] !== 'gym' || GYM_PAGE_SHADOWED_SEGMENTS.has(gym)) {
    return null;
  }
  return `/gym/${encodeURIComponent(gym)}`;
}

/**
 * The in-app path a gym page link points at, to keep through sign-in, or null
 * for anything else: another host, a deeper gym page (`/poster`, `/manage`), a
 * slug that is a static screen, a `/gyms/` segment that is not a uuid, a
 * malformed segment. The locale prefix is dropped; of the query only a printed
 * code's pair survives, rewritten to the canonical spelling the strict shared
 * parser accepts.
 */
export function parseGymLinkPath(url: string | null | undefined): string | null {
  const parts = splitBoardseshLink(url);
  const path = parts ? gymLinkBasePath(parts.path) : null;
  if (!parts || path === null) {
    return null;
  }
  const entries = parts.queryIndex === -1 ? [] : parseDeepLinkQueryEntries(parts.afterHost);
  const qrLanding = parseGymQrLanding(qrLandingParams(entries));
  const href = qrLanding ? buildGymQrHref(path, qrLanding.medium) : path;
  return isSafeReturnPath(href) ? href : null;
}

/**
 * Is `href` a path `parseGymLinkPath` could have produced? The check a stored
 * value gets before it is handed to the router.
 */
export function isGymLinkPath(href: string | null | undefined): href is string {
  if (!href || !href.startsWith('/')) {
    return false;
  }
  return parseGymLinkPath(`https://www.boardsesh.com${href}`) === href;
}
