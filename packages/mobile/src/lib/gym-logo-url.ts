import { BACKEND_URL } from './env';

/**
 * Resolve a gym's stored `logoUrl` for display.
 *
 * Uploads store the backend-relative path the upload returned
 * (`/static/gym-logos/<gym>.<version>.<ext>`), so the database freezes no deploy
 * domain into user data; every render site prefixes the backend origin. An
 * absolute URL (legacy or external) passes through, and so does a
 * protocol-relative one (`//host/...`). The same rule as the web's
 * `resolveGymLogoDisplayUrl` (packages/web/app/lib/gym-logo-display-url.ts).
 *
 * Each upload gets a new file name, so a replaced logo is a new URL and no
 * image cache can show the old one.
 */
export function resolveGymLogoUri(logoUrl: string | null | undefined, backendUrl: string = BACKEND_URL): string | null {
  const storedUrl = logoUrl?.trim();
  if (!storedUrl) {
    return null;
  }
  if (!storedUrl.startsWith('/') || storedUrl.startsWith('//')) {
    return storedUrl;
  }
  return `${backendUrl.replace(/\/+$/, '')}${storedUrl}`;
}
