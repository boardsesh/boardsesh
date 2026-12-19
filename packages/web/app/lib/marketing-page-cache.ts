/** Public documents only. Keep the edge rule and origin eligibility identical. */
export const MARKETING_WARM_ROUTES = [
  '/',
  '/apps',
  '/apps/kilter',
  '/apps/aurora',
  '/apps/moonboard',
  '/apps/woods',
  '/compare/spray-wall-apps',
] as const;

// Shared with the Node deployment scripts. No framework or alias imports.
const languages = ['en-US', 'es', 'fr', 'de', 'it', 'zh-CN'];
const day = 86400;
export type DirectoryGroup = 'boards' | 'gyms' | 'spraywalls';
function route(path: string, ttl: number, locale = 'en-US', group?: DirectoryGroup) {
  const pathname = locale === 'en-US' ? path : `/${locale}${path === '/' ? '' : path}`;
  const slug = path === '/' ? 'home' : path.slice(1).replaceAll('/', '-');
  return { pathname, path, locale, ttl, group, tag: `marketing-${locale}-${slug}` };
}

export const MARKETING_ROUTES = [
  ...MARKETING_WARM_ROUTES.slice(1).map((path) => route(path, 30 * day)),
  ...languages.flatMap((locale) => [
    ...['/', '/legal', '/privacy'].map((path) => route(path, day, locale)),
    ...['/about', '/for-gyms', '/bring-your-logbook'].map((path) => route(path, 30 * day, locale)),
    route('/boards', 3600, locale, 'boards'),
    ...['/gyms', '/gyms/kilter', '/gyms/moonboard', '/gyms/tension'].map((path) => route(path, 3600, locale, 'gyms')),
    route('/spraywalls/find', 900, locale, 'spraywalls'),
  ]),
];
export const MARKETING_CACHE_PATHS = MARKETING_ROUTES.map(({ pathname }) => pathname);
export const MARKETING_LOCALE_REDIRECT_PATHS = MARKETING_ROUTES.filter(
  ({ locale, path }) => locale === 'en-US' && !MARKETING_WARM_ROUTES.slice(1).some((guide) => guide === path),
).map(({ pathname }) => pathname);
const routes = new Map(MARKETING_ROUTES.map((entry) => [entry.pathname, entry]));
export function marketingRoute(pathname: string) {
  return routes.get(pathname);
}

// Five minutes remains the fallback for legacy anonymous static documents.
export const MARKETING_CACHE_CONTROL = 'public, max-age=0, s-maxage=300, stale-while-revalidate=300';
export const MARKETING_CDN_CACHE_CONTROL = 's-maxage=300, stale-while-revalidate=300';
export const MARKETING_SESSION_COOKIE_SUBSTRINGS = [
  'next-auth.session-token',
  'boardsesh.session_token',
  'boardsesh.bridged_session_token',
] as const;
export const MARKETING_LOCALE_COOKIE = 'boardsesh-locale';
export const MARKETING_ROUTER_HEADERS = [
  'rsc',
  'next-router-state-tree',
  'next-router-prefetch',
  'next-router-segment-prefetch',
  'next-url',
  'x-nextjs-data',
] as const;
export const MARKETING_CACHE_VARY = ['Cookie', 'Authorization', ...MARKETING_ROUTER_HEADERS].join(', ');

export function isCacheableMarketingRequest(request: {
  method: string;
  pathname: string;
  search: string;
  headers: Pick<Headers, 'get' | 'has'>;
}): boolean {
  const { method, pathname, search, headers } = request;
  if (method !== 'GET' && method !== 'HEAD') {
    return false;
  }
  if (!(MARKETING_CACHE_PATHS as readonly string[]).includes(pathname) || search !== '') {
    return false;
  }
  if (headers.has('authorization') || MARKETING_ROUTER_HEADERS.some((header) => headers.has(header))) {
    return false;
  }
  const cookies = headers.get('cookie') ?? '';
  if (MARKETING_SESSION_COOKIE_SUBSTRINGS.some((name) => cookies.includes(name))) {
    return false;
  }
  // A hit at the edge never executes the saved-language redirect in middleware.
  return !MARKETING_LOCALE_REDIRECT_PATHS.includes(pathname) || !cookies.includes(MARKETING_LOCALE_COOKIE);
}
