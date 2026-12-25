/**
 * How long a browser or a CDN may reuse the site icon and the web app manifest.
 *
 * Next answers its metadata routes with `max-age=0, must-revalidate` and without
 * an ETag, so every use is a full download. A header set in next.config.mjs
 * comes first: Next keeps it and drops the route's own.
 *
 * One day for both, and one value for the browser and the CDN. A CDN passes on
 * the age of its copy, so with a longer CDN time the browser would receive a
 * copy that is already past its own limit.
 *
 * A change still arrives. The icon's link tag carries a content hash in its
 * query, so a new icon is a new URL. `/icon.png`, the manifest and a plain
 * `/favicon.ico` have no hash and are at most a day behind. A day-old manifest
 * is safe: the icons it names have permanent URLs on the static asset host
 * (docs/operations/static-assets.md).
 *
 * The rule skips requests with an `rsc` header. Next answers `RSC: 1` with a 307
 * to `?_rsc`, and a CDN that stores answers by URL alone could then keep that
 * redirect in place of the file.
 */
const SITE_ICON_CACHE_CONTROL = 'public, max-age=86400';

export const SITE_ICON_HEADER_RULES = ['/favicon.ico', '/icon.png', '/manifest.webmanifest'].map((source) => ({
  source,
  missing: [{ type: 'header', key: 'rsc' }],
  headers: [{ key: 'Cache-Control', value: SITE_ICON_CACHE_CONTROL }],
}));
