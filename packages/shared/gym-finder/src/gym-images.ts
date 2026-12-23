// Gym images are stored as the backend-relative path their upload endpoint
// returns (`/static/gym-logos/<uuid>.<uuid>.<ext>`, or the older
// `/static/gym-logos/<uuid>.<ext>?v=...`, for the logo;
// `/static/gym-photos/...` for the public-page photo). Storing the relative
// path keeps the database portable — no deploy domain frozen into user data —
// so EVERY render site must resolve it against the backend origin: in
// split-domain deploys (production web + backend on different hosts) the raw
// path would 404 against the frontend host, and the app has no host of its
// own at all. Absolute URLs (legacy or external) pass through untouched.
//
// Callers pass the base explicitly so this stays pure and testable:
//  - web client components → getBackendHttpUrl()
//  - web server components → getPublicBackendHttpUrl() (BROWSER-reachable
//    origin, never the Docker-internal one)
//  - the app → the backend HTTP origin its API client talks to
//
// Import it on its own as `@boardsesh/gym-finder/gym-images`, so a page that
// only shows a logo does not pull in the finder and the board catalogue.

function resolveGymAssetDisplayUrl(storedUrl: string | null, backendHttpBaseUrl: string | null): string | null {
  if (!storedUrl) {
    return null;
  }
  // Protocol-relative (//host/...) is already absolute — only single-slash
  // backend paths get the origin prepended.
  if (!storedUrl.startsWith('/') || storedUrl.startsWith('//')) {
    return storedUrl;
  }
  if (!backendHttpBaseUrl) {
    return storedUrl;
  }
  return `${backendHttpBaseUrl.replace(/\/+$/, '')}${storedUrl}`;
}

/** Resolve `gyms.logo_url` (kiosk/embed brand mark) for rendering. */
export function resolveGymLogoDisplayUrl(logoUrl: string | null, backendHttpBaseUrl: string | null): string | null {
  return resolveGymAssetDisplayUrl(logoUrl, backendHttpBaseUrl);
}

/** Resolve `gyms.image_url` (the owner-uploaded gym photo) for rendering. */
export function resolveGymPhotoDisplayUrl(imageUrl: string | null, backendHttpBaseUrl: string | null): string | null {
  return resolveGymAssetDisplayUrl(imageUrl, backendHttpBaseUrl);
}

/** Where `POST /api/gym-logos` stores a logo, relative to the backend origin. */
export const GYM_LOGO_PATH_PREFIX = '/static/gym-logos/';

/**
 * What may follow {@link GYM_LOGO_PATH_PREFIX}: one file name, optionally
 * versioned. No slash, so nothing climbs out of the folder, and no `%`, so
 * nothing is smuggled in encoded. Both forms the upload has written match.
 */
const GYM_LOGO_FILE_NAME = /^[A-Za-z0-9][\w.-]{0,199}(?:\?v=[\w-]{1,64})?$/;

/**
 * The stored logo when it is a file this backend serves, else null. The gym
 * finder shows only these: an external URL (the schema still accepts an https
 * one) would have every visitor's device fetch a third party's server, so it
 * is dropped and the finder shows the board-letters badge instead. The
 * snapshot encoder applies this before `lg` leaves the server, and the decoder
 * again on read.
 */
export function gymLogoPath(stored: unknown): string | null {
  const isServedLogo =
    typeof stored === 'string' &&
    stored.startsWith(GYM_LOGO_PATH_PREFIX) &&
    GYM_LOGO_FILE_NAME.test(stored.slice(GYM_LOGO_PATH_PREFIX.length));
  return isServedLogo ? stored : null;
}

/**
 * A finder logo as an absolute URL: an http(s) backend origin plus a path
 * {@link gymLogoPath} accepts. Null when either is missing, so a row never
 * points an image at the page's own host or at a third party.
 */
export function finderLogoUrl(logoPath: string | null, backendOrigin: string | null): string | null {
  const path = gymLogoPath(logoPath);
  if (!path || !backendOrigin || !/^https?:\/\/[^/]/i.test(backendOrigin)) {
    return null;
  }
  return resolveGymLogoDisplayUrl(path, backendOrigin);
}
