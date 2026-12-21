import { parseShortLink, SHORT_LINK_HOST } from '@boardsesh/play-view/short-link-url';

// Keep /b/{code} apart from /b/{board_slug}, including while consent or login
// interrupts a tap. Only a validated code reaches the lookup route.
const ROUTE = '/shared';
const ORIGIN = `https://${SHORT_LINK_HOST}`;

export function isShortLinkHost(url: string): boolean {
  const origin = url.slice(0, ORIGIN.length).toLowerCase();
  return origin === ORIGIN && ['/', ':', '?', '#', ''].includes(url.charAt(ORIGIN.length));
}

export function shortLinkRoute(url: string): string | null {
  if (!isShortLinkHost(url)) {
    return null;
  }
  // Messaging apps may append tracking parameters. Resolve only the path,
  // as the browser redirect does. No query or fragment enters the router.
  const cleanPath = url.slice(ORIGIN.length).split(/[?#]/, 1)[0];
  const path = parseShortLink(ORIGIN + cleanPath);
  return path ? `${ROUTE}${path}` : null;
}

/** Check an app-relative route again before replaying untrusted storage. */
export function isShortLinkRoute(path: unknown): path is string {
  return (
    typeof path === 'string' &&
    path.startsWith(`${ROUTE}/`) &&
    shortLinkRoute(ORIGIN + path.slice(ROUTE.length)) === path
  );
}
