// Links that open the store app itself, by its custom URL scheme.
//
// Not `buildAppHandoffUrl` (`app-handoff.ts`): that one targets the browser app
// on app.boardsesh.com and drops the query string, and a Spraywall's `?wall=`
// capability is the query string. A scheme link only opens something when the
// app is installed, so it sits next to a store button, never alone.

import { buildGymQrHref, type GymPageQrMedium } from '@boardsesh/analytics';
import { WALL_CAPABILITY_PARAM } from '@/app/lib/spray/spray-visibility';

/** The custom scheme the store app registers: `scheme` in `packages/mobile/app.config.ts`. */
export const NATIVE_APP_SCHEME = 'com.boardsesh.app';

/**
 * `com.boardsesh.app://b/{slug}/{angle}/list`, plus `?wall=<uuid>` for an
 * unlisted Spraywall, which the app's `/b/[board_slug]/[angle]/list` route
 * hands to its board handoff exactly as it does for the universal link.
 */
export function buildNativeBoardListUrl(boardSlug: string, angle: number, wallUuid?: string): string {
  const path = `${NATIVE_APP_SCHEME}://b/${encodeURIComponent(boardSlug)}/${angle}/list`;
  return wallUuid ? `${path}?${WALL_CAPABILITY_PARAM}=${encodeURIComponent(wallUuid)}` : path;
}

/**
 * `com.boardsesh.app://gyms/{uuid}`: the app's gym page (`app/gyms/[gym].tsx`),
 * plus `?src=qr&medium=…` when the visit came off a printed code, the pair the
 * app's board links already carry.
 *
 * The uuid, not the slug. The route takes either, but `/gyms/` also holds the
 * app's own screens (`mine`, `edit`, `picks`, `analytics`, `comps`), so a gym
 * whose slug is one of those words would open that screen instead.
 */
export function buildNativeGymUrl(gymUuid: string, qrMedium?: GymPageQrMedium | null): string {
  const path = `${NATIVE_APP_SCHEME}://gyms/${encodeURIComponent(gymUuid)}`;
  return qrMedium ? buildGymQrHref(path, qrMedium) : path;
}
