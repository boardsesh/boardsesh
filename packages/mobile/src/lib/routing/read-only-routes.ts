// Which canonical board URLs a signed-out visitor is allowed to land on, and
// what a `?next=` value has to look like before the app will follow it.
//
// The web front door on `www.boardsesh.com` links every climb page into
// `app.boardsesh.com` at the same path. Until now those arrivals hit the auth
// gate and lost the climb they came for; the allow-set below is the exact set of
// URL shapes the gate stands aside for. Everything here is pure — no React, no
// `window`, no platform — so the shape rules and the open-redirect rules are
// unit-testable on their own. The auth gate reads it on web only
// (`anonymous-auth-gate.web.ts`); native reads the shape rules for one thing,
// deciding which signed-out deep links to keep through sign-in
// (`board-deep-link.ts`), and relaxes nothing with them.
//
// Matching is deliberately SHAPE-only: it never resolves a slug or a board
// config against the catalogue. A well-formed URL whose board no longer exists
// should reach that route's own not-found, not a login wall.
//
// One shape is not a board URL: a climb video, `/video?id={uuid}`. Its id is in
// the query, so it is matched on the whole string and in exactly one form
// (`video-link-path.ts`). It never opens anonymously either: the video screen
// sends a signed-out visitor to login with it as `next`.

import { hasControlCharacter, isSameOriginPath } from './same-origin-path';
import { stripLocalePrefix } from './strip-locale-prefix';
import { videoIdFromLinkPath } from './video-link-path';

/**
 * Longest `?next=` we will carry, comfortably above any board URL we emit.
 *
 * Measured against the WHOLE value, query and fragment included — unlike the
 * shape matcher below, which drops that tail before matching. That asymmetry is
 * deliberate: this cap is on the string we would hand the router, so its full
 * length is what matters, and a `next` padded out with query junk is one we
 * would rather refuse than truncate.
 */
export const MAX_RETURN_HREF_LENGTH = 512;

/** An angle segment: `40`, `-15`. */
const ANGLE = /^-?\d+$/;

/** The two climb surfaces both URL trees share. */
const CLIMB_SURFACES = new Set(['view', 'play']);

/** The path with its query/hash tail and locale prefix removed, split into segments. */
function pathSegments(path: string): string[] {
  const withoutTail = path.split(/[?#]/, 1)[0] ?? '';
  const normalised = stripLocalePrefix(withoutTail) ?? withoutTail;
  return normalised.split('/').filter(Boolean);
}

/**
 * Routing syntax rather than a board identifier: an Expo Router group folder
 * (`(tabs)`) or a relative segment the browser would have normalised away.
 *
 * Neither can appear in a URL this app hands out — a board name, slug, layout,
 * size, set list, angle and climb segment are all plain identifiers — and
 * without this the segment-count rules below would accept shapes the gate itself
 * can never produce, like `/(tabs)/profile/a/b/40/list`.
 */
function isStructuralSegment(segment: string): boolean {
  return segment === '.' || segment === '..' || segment.includes('(') || segment.includes(')');
}

/**
 * Is `path` one of the read-only board URLs the app serves to a signed-out
 * visitor? Locale-prefixed forms (`/es/kilter/…`, `/fr/b/{slug}/…`) count — web
 * keeps the locale in the path, and those links are the whole reason this
 * exists.
 *
 * `/auth/*` is excluded by shape *and* by an explicit guard, because a `next`
 * naming an auth route is how this feature would turn into a redirect loop.
 *
 * `/video?id={uuid}` counts, exactly as written and never under a locale.
 */
export function isReadOnlyAnonymousPath(path: string): boolean {
  // The whole string, query included: the id is the only thing that names the video.
  if (videoIdFromLinkPath(path) !== null) {
    return true;
  }
  const segments = pathSegments(path);
  if (segments.some(isStructuralSegment)) {
    return false;
  }

  // `/b/{slug}` and its angle-scoped children.
  if (segments[0] === 'b') {
    if (segments.length === 2) {
      return true;
    }
    if (segments.length === 4) {
      return ANGLE.test(segments[2]) && segments[3] === 'list';
    }
    if (segments.length === 5) {
      return ANGLE.test(segments[2]) && CLIMB_SURFACES.has(segments[3]);
    }
    return false;
  }

  // The config-tuple tree: `/{board}/{layout}/{size}/{sets}/{angle}/…`.
  if (segments[0] === undefined || segments[0] === 'auth') {
    return false;
  }
  if (segments.length === 6) {
    return ANGLE.test(segments[4]) && segments[5] === 'list';
  }
  if (segments.length === 7) {
    return ANGLE.test(segments[4]) && CLIMB_SURFACES.has(segments[5]);
  }
  return false;
}

/**
 * Is `value` an app-relative path we can hand to the router?
 *
 * This is the open-redirect contract: anything that is not unambiguously a
 * same-origin path is refused, at every depth of percent-decoding the router can
 * apply on the way (see `isSameOriginPath`). Backslashes go too — browsers
 * normalise `\` to `/`, so `/\evil.example` is protocol-relative in practice.
 *
 * Stricter than `isSameOriginPath` on the whole value, query included: a return
 * path is a board URL we minted, so a space, control character or backslash
 * anywhere in it means it is not one of ours.
 */
export function isSafeReturnPath(value: string | null | undefined): value is string {
  if (!value) {
    return false;
  }
  if (value.length > MAX_RETURN_HREF_LENGTH) {
    return false;
  }
  if (value.includes(' ') || value.includes('\\') || hasControlCharacter(value)) {
    return false;
  }
  return isSameOriginPath(value);
}
