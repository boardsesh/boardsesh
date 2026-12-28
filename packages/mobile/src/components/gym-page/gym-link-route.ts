// Where a www gym link that reached the app goes.
//
// A gym's poster and its share link point at `www.boardsesh.com/gym/{slug}`.
// When the iOS association file claims that path, iOS hands the URL straight to
// the app, whose gym page lives at `/gyms/[gym]` (it takes a slug or a uuid).
// `app/gym/[gym]/index.tsx` sends the link there with this href. A locale form
// (`/es/gym/{slug}`) gets here through `+not-found`, which strips the prefix.
//
// Everything deeper, `/gym/{slug}/poster` and `/gym/{slug}/manage` today, is a
// web page by design (the print sheet, the staff console; see
// src/lib/gym-manage-url.ts). The association file keeps those in the browser, but a
// link can still reach the app before a phone refetches it, so
// `app/gym/[gym]/[...rest].tsx` hands the same page to the in-app browser with
// the URL this builds, the way `app/poster/[...rest].tsx` does for `/poster`.
// Pure so every rule is a unit test.

import { WEB_BASE_URL } from '../../lib/env';
import { gymQrScanMedium } from '../../lib/gym-qr-scan';
import { gymPageHref, type GymPageHref } from './gym-page-route';

/** What Expo Router hands the gym routes: `gym`, the deeper segments as `rest`, every query param by name. */
export type GymLinkRouteParams = Record<string, string | string[] | undefined>;

/** Longest gym segment we will pass on; far above any slug or uuid we hand out. */
const MAX_GYM_SEGMENT_LENGTH = 200;

/** The staff console's `?tab=` (`VALID_TABS` on www): a short lower-case word. */
const MANAGE_TAB = /^[a-z]{1,32}$/;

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

/**
 * The app's gym page for `/gym/{slug}`, on the root stack, carrying a printed
 * code's `src=qr&medium=…` only in the canonical form the strict shared parser
 * accepts. Null when the segment names no gym, so the route can send the
 * climber Home instead.
 */
export function gymLinkPageHref(params: GymLinkRouteParams): GymPageHref | null {
  const gym = gymSegment(params.gym);
  if (gym === null) {
    return null;
  }
  const qrMedium = gymQrScanMedium({ src: params.src, medium: params.medium });
  return gymPageHref(gym, 'root', undefined, { qrMedium });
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
