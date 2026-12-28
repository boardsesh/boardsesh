import type { Gym } from '@boardsesh/shared-schema';
import { WEB_BASE_URL } from './env';
import { isShareableGym } from './gym-shareable';

// Kiosk/TV management (and general gym setup) is web-only by design; mobile
// hands off to the browser console at /gym/{slug|uuid}/manage. The web route
// resolves either a slug or a uuid, so a slugless legacy gym still reaches
// setup via its uuid. `WEB_BASE_URL` respects the EXPO_PUBLIC_WEB_URL
// override, so it points at whatever web build we're testing.
//
// `tab` opens the console on one tab (the web reads `?tab=`); a claim that just
// came through lands on Boards, which is why most claimants showed up. The app's
// gym page links staff to Boards (boards near the gym), Kiosks and Insights.
export function buildGymManageUrl(slugOrUuid: string, tab?: 'boards' | 'kiosks' | 'insights'): string {
  const base = `${WEB_BASE_URL}/gym/${encodeURIComponent(slugOrUuid)}/manage`;
  return tab ? `${base}?tab=${tab}` : base;
}

type ShareableGymFields = Pick<Gym, 'slug' | 'isPublic'>;

/** The public web page for a gym slug. */
export function buildGymPageUrlForSlug(slug: string): string {
  return `${WEB_BASE_URL}/gym/${encodeURIComponent(slug)}`;
}

/**
 * The gym's public web page, the link a climber gets when staff share the gym.
 * Null for a private gym (nobody else can open it) or one with no slug yet.
 */
export function buildGymPublicUrl(gym: ShareableGymFields): string | null {
  return isShareableGym(gym) ? buildGymPageUrlForSlug(gym.slug) : null;
}

/**
 * The gym's print-ready QR poster on the website. The poster route is addressed
 * by slug only, and its code points at the public page, so it follows the same
 * rule as `buildGymPublicUrl`.
 */
export function buildGymPosterUrl(gym: ShareableGymFields): string | null {
  const publicUrl = buildGymPublicUrl(gym);
  return publicUrl === null ? null : `${publicUrl}/poster`;
}
