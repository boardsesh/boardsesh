import { BACKEND_URL } from './env';

// TODO(#8985): once it merges, replace this file with `gymLogoPath` and
// `resolveGymLogoDisplayUrl` from `@boardsesh/gym-finder/gym-images`. The
// pattern below copies `gymLogoPath` there, so the two agree until then.

/** Where `POST /api/gym-logos` stores a logo, relative to the backend origin. */
const GYM_LOGO_PATH_PREFIX = '/static/gym-logos/';

/**
 * What may follow the prefix: one file name, optionally `?v=` versioned. No
 * slash, so nothing climbs out of the folder, and no `%`, so nothing is
 * smuggled in encoded.
 */
const GYM_LOGO_FILE_NAME = /^[A-Za-z0-9][\w.-]{0,199}(?:\?v=[\w-]{1,64})?$/;

/**
 * Resolve a gym's stored `logoUrl` for display, or null when the app should
 * load nothing.
 *
 * Only a file our backend serves renders: the backend-relative path the upload
 * returned (`/static/gym-logos/<gym>.<version>.<ext>`, or the older
 * `/static/gym-logos/<gym>.<ext>?v=...`), prefixed with the backend origin. The
 * schema still accepts an external https URL. Rendering one would have every
 * climber's phone fetch a third party's server, so it renders nothing, and so
 * does any other shape.
 *
 * Each upload gets a new file name, so a replaced logo is a new URL and no
 * image cache can show the old one.
 */
export function resolveGymLogoUri(logoUrl: string | null | undefined, backendUrl: string = BACKEND_URL): string | null {
  if (
    typeof logoUrl !== 'string' ||
    !logoUrl.startsWith(GYM_LOGO_PATH_PREFIX) ||
    !GYM_LOGO_FILE_NAME.test(logoUrl.slice(GYM_LOGO_PATH_PREFIX.length))
  ) {
    return null;
  }
  return `${backendUrl.replace(/\/+$/, '')}${logoUrl}`;
}
