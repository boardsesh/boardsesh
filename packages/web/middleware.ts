// middleware.ts
import { NextResponse, type NextRequest } from 'next/server';
import { referralLanding } from './app/lib/referral-landing';
import { isBackendRewritePath, withoutCloudflareHeaders } from './app/lib/cloudflare-request-headers';
import { SUPPORTED_BOARDS } from './app/lib/board-data';
import {
  isClimbViewRequest,
  getListPageCacheTTL,
  isBoardPosterRequest,
  isSprayWallCapabilityRequest,
} from './app/lib/list-page-cache';
import { BOARD_INVITE_PARAM, isBoardInviteRequest, searchCarriesBoardInvite } from './app/lib/board-invite';
import { isProfileRecapSharePath } from './app/lib/profile-recap-share-capability';
import {
  isCacheableMarketingRequest,
  marketingRoute,
  MARKETING_WARM_ROUTES,
  MARKETING_CACHE_CONTROL,
  MARKETING_CDN_CACHE_CONTROL,
  MARKETING_CACHE_VARY,
} from './app/lib/marketing-page-cache';
import { LIVE_SEARCH_DATA_TTL_SECONDS } from './app/lib/live-search-data-boards';
import { isCrawlerUserAgent } from './app/lib/is-crawler';
import { PATHNAME_HEADER } from './app/lib/request-pathname-header';
import { isSecureCookieContext } from './app/lib/auth/secure-cookies';
import { resolveCrossSubdomainAuthCors } from './app/lib/auth/cross-subdomain-cors';
import {
  DEFAULT_LOCALE,
  LOCALE_COOKIE,
  LOCALE_HEADER,
  SUPPORTED_LOCALES,
  isSupportedLocale,
} from './app/lib/i18n/config';
import { detectLocale } from './app/lib/i18n/detect-locale';
import { isAppGuidePath } from './app/lib/i18n/published-locales';
import { isBlockedCrawler, isOriginAutomationDefaultDenyEnabled } from './app/lib/crawler-policy';

// The /api/v1 route families whose first segment is not a board name, so the
// board-name check below must let them through. Every static directory under
// app/api/v1 belongs here (middleware.test.ts walks the folder to hold that).
// `spray-walls` serves a wall's photo and generated art: the route itself
// answers `no-store` and 404s any wall an anonymous read may not see.
const SPECIAL_ROUTES = ['angles', 'grades', 'spray-walls'];

// Locale-prefixed embed URLs (/es/embed/..., /fr/embed/...) are 308'd to the
// un-prefixed path (see the carve-out below). Derived from SUPPORTED_LOCALES
// so adding a locale can't silently leave its prefixed embeds on the
// frame-denying header rule. Case-insensitive to match the case-insensitive
// next.config header matchers.
const LOCALE_PREFIXED_EMBED_PATTERN = new RegExp(
  `^/(${SUPPORTED_LOCALES.filter((locale) => locale !== DEFAULT_LOCALE).join('|')})/embed/`,
  'i',
);

// Expo web owns /app whenever the app is enabled — in dev via the Metro proxy,
// and in a static-serve deployment (no proxy origin) too. Scoped narrower than
// the general middleware so a deployment without Expo web leaves /app to normal
// routing.
function isExpoWebEnabled(): boolean {
  return process.env.BOARDSESH_WEB === '1';
}

// The /assets and /packages/mobile Metro namespaces only exist behind the dev
// proxy, so they additionally require the proxy origin.
function isExpoWebProxyEnabled(): boolean {
  return isExpoWebEnabled() && Boolean(process.env.BOARDSESH_EXPO_WEB_ORIGIN);
}

export function middleware(request: NextRequest) {
  const response = routeRequest(request);
  const { strippedPath } = detectLocale(request.nextUrl.pathname);
  // A shared climb video (`/video?id=`) is the same HTML for everyone, but no
  // shared cache needs to hold a page keyed by a video id: it stays private too.
  if (isClimbViewRequest(strippedPath) || strippedPath === '/video') {
    // Apply after routing so locale/session redirects and early refusals have
    // the same policy as HTML and Flight. Backend candidate caches remain
    // shared; delivered documents cannot outlive a beta/visibility revocation.
    response.headers.set('Cache-Control', 'private, no-store');
    response.headers.set('CDN-Cache-Control', 'no-store');
    response.headers.set('Vercel-CDN-Cache-Control', 'no-store');
  }
  if (
    (strippedPath === '/' || isAppGuidePath(strippedPath) || marketingRoute(request.nextUrl.pathname)) &&
    !isCacheableMarketingRequest({
      method: request.method,
      pathname: request.nextUrl.pathname,
      search: request.nextUrl.search,
      headers: request.headers,
    })
  ) {
    // Apply after routing so session, sticky-language and guide-alias redirects
    // receive the same protection as successful static marketing responses.
    response.headers.set('Cache-Control', 'private, no-store');
    response.headers.set('CDN-Cache-Control', 'no-store');
    response.headers.set('Vercel-CDN-Cache-Control', 'no-store');
    response.headers.append('Vary', MARKETING_CACHE_VARY);
  }
  // The capability survives sign-in inside callbackUrl, and can cross locale
  // redirects. Protect every response branch carrying it, regardless of path.
  if (request.nextUrl.searchParams.has(BOARD_INVITE_PARAM) || searchCarriesBoardInvite(request.nextUrl.search)) {
    response.headers.set('Referrer-Policy', 'no-referrer');
    response.headers.set('Cache-Control', 'private, no-store');
    response.headers.set('CDN-Cache-Control', 'no-store');
    response.headers.set('Vercel-CDN-Cache-Control', 'no-store');
  }
  return response;
}

function routeRequest(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Cheap origin fallback for crawlers that bypass Cloudflare's public hostname.
  // Named crawlers are refused everywhere; the automation default-deny only in
  // production, because dev and e2e traffic never arrives by that route.
  if (
    isBlockedCrawler(
      request.headers.get('user-agent'),
      { method: request.method, pathname },
      { automationDefaultDeny: isOriginAutomationDefaultDenyEnabled() },
    )
  ) {
    return new NextResponse(null, {
      status: 403,
      headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' },
    });
  }

  // next.config.mjs proxies these to the backend after this returns. Nothing
  // else below applies to them.
  if (isBackendRewritePath(pathname)) {
    return NextResponse.next({ request: { headers: withoutCloudflareHeaders(request.headers) } });
  }

  const invitation = referralLanding(request);
  if (invitation) {
    return invitation;
  }

  // Block PHP requests
  if (pathname.includes('.php')) {
    return new NextResponse(null, {
      status: 404,
      statusText: 'Not Found',
    });
  }

  // Credentialed cross-subdomain CORS for the standalone Expo-web app
  // (app.boardsesh.com), which reads the shared `.boardsesh.com` session by
  // calling www's auth + ws-auth endpoints cross-origin with credentials. Only
  // an allowed app origin is echoed (never `*`); every other request — including
  // same-origin www requests — resolves to `null` here and flows on unchanged.
  const crossSubdomainAuthCors = resolveCrossSubdomainAuthCors(request);
  if (crossSubdomainAuthCors && 'preflight' in crossSubdomainAuthCors) {
    return crossSubdomainAuthCors.preflight;
  }

  // Expo web owns /app as a locale-neutral authenticated utility surface.
  // Bypass sticky-locale and legacy session handling so the Next rewrite keeps
  // this exact path and the HttpOnly NextAuth cookie remains same-origin.
  const lowercasePathname = pathname.toLowerCase();
  if (isExpoWebEnabled() && (lowercasePathname === '/app' || lowercasePathname.startsWith('/app/'))) {
    const expoWebRequestHeaders = new Headers(request.headers);
    expoWebRequestHeaders.set(LOCALE_HEADER, DEFAULT_LOCALE);
    const expoWebResponse = NextResponse.next({ request: { headers: expoWebRequestHeaders } });
    // External rewrites forward the Expo response headers and can bypass the
    // matching next.config header rule. Attach noindex in middleware as well so
    // the actual proxied response remains a utility surface in development and
    // in any future same-origin deployment.
    expoWebResponse.headers.set('X-Robots-Tag', 'noindex, follow');
    // External rewrites can also replace next.config's global response headers.
    // Keep the authenticated SPA frame-protected at the middleware boundary;
    // Metro repeats these headers so direct development requests match.
    expoWebResponse.headers.set('X-Frame-Options', 'SAMEORIGIN');
    expoWebResponse.headers.set('X-Content-Type-Options', 'nosniff');
    expoWebResponse.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    // HSTS only in a secure (HTTPS) context, the same gate the Secure cookie
    // flag uses. Over local http it's ignored anyway, and Metro deliberately
    // never sends it for direct dev requests.
    if (isSecureCookieContext()) {
      expoWebResponse.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    return expoWebResponse;
  }

  // Metro emits browser bundle and resolved-asset URLs from these root-level
  // namespaces. When the matching Next rewrites are enabled, keep them out of
  // locale and legacy-session handling so their query strings reach Metro
  // unchanged. Preserve the normal Next middleware behavior when the Expo
  // proxy is not fully configured.
  const isExpoWebSupportPath =
    lowercasePathname === '/assets' ||
    lowercasePathname.startsWith('/assets/') ||
    lowercasePathname === '/packages/mobile' ||
    lowercasePathname.startsWith('/packages/mobile/');
  if (isExpoWebSupportPath && isExpoWebProxyEnabled()) {
    const expoWebRequestHeaders = new Headers(request.headers);
    expoWebRequestHeaders.set(LOCALE_HEADER, DEFAULT_LOCALE);
    return NextResponse.next({ request: { headers: expoWebRequestHeaders } });
  }

  // /embed/** — iframe widgets for gym websites: display-only, cookieless,
  // anonymous. Bypass BEFORE the ?session= branch and locale detection so no
  // sticky-locale cookie (or any other cookie) is ever set on an
  // embed response, and no locale redirect/rewrite can move the request off
  // the /embed/** path that the next.config.mjs `frame-ancestors *` header
  // rule matches on.
  //
  // Case-INsensitive on purpose: next.config `headers()` sources compile
  // case-insensitively, so /EMBED/board/x already receives the frameable
  // embed headers — this carve-out must cover the same set of paths or a
  // case-drifted request (e.g. /EMBED/...?session=abc) would run the full
  // pipeline and could Set-Cookie on a frameable response.
  if (lowercasePathname === '/embed' || lowercasePathname.startsWith('/embed/')) {
    // Embeds render en-US only: overwrite the locale request header instead
    // of forwarding it, so a crafted client-supplied x-boardsesh-locale can't
    // pick the rendered locale (everywhere else the middleware overwrites
    // this header; the carve-out must too).
    const embedRequestHeaders = new Headers(request.headers);
    embedRequestHeaders.set(LOCALE_HEADER, DEFAULT_LOCALE);
    return NextResponse.next({ request: { headers: embedRequestHeaders } });
  }

  // Locale-prefixed embed URLs are 308'd to the un-prefixed path: headers()
  // matches the ORIGINAL request path, so /es/embed/** would dodge the embed
  // header rule and be served frame-DENYING X-Frame-Options: SAMEORIGIN.
  // Embeds are en-US-only by design.
  const localePrefixedEmbed = pathname.match(LOCALE_PREFIXED_EMBED_PATTERN);
  if (localePrefixedEmbed) {
    const unprefixedEmbedUrl = request.nextUrl.clone();
    unprefixedEmbedUrl.pathname = pathname.slice(localePrefixedEmbed[1].length + 1);
    return NextResponse.redirect(unprefixedEmbedUrl, 308);
  }

  // Check API routes
  if (pathname.startsWith('/api/v1/')) {
    const pathParts = pathname.split('/');
    if (pathParts.length >= 4) {
      const routeIdentifier = pathParts[3].toLowerCase(); // either a board name or special route

      // Allow special routes to pass through
      if (SPECIAL_ROUTES.includes(routeIdentifier)) {
        return NextResponse.next();
      }

      // For all other routes, validate board name
      if (!(SUPPORTED_BOARDS as readonly string[]).includes(routeIdentifier)) {
        return new NextResponse(null, {
          status: 404,
          statusText: 'Not Found',
        });
      }
    }
  }

  // API routes don't carry a locale prefix. The English-only app guides use
  // one URL per page and leave the visitor's saved language alone.
  const isApi = pathname.startsWith('/api/');
  const { locale, strippedPath, needsRewrite } = isApi
    ? { locale: DEFAULT_LOCALE, strippedPath: pathname, needsRewrite: false }
    : detectLocale(pathname);
  const isAppGuide = isAppGuidePath(strippedPath);
  // Locale homepages have public, prerendered routes of their own. Other
  // translated pages still rewrite to the existing application route.
  const isLocalizedHome = needsRewrite && strippedPath === '/';
  // Do not let the translated application rewrite create a second locale-home
  // URL such as /fr/de that renders the German homepage under a French prefix.
  if (
    needsRewrite &&
    SUPPORTED_LOCALES.some(
      (candidate) =>
        candidate !== DEFAULT_LOCALE && (strippedPath === `/${candidate}` || strippedPath === `/${candidate}/`),
    )
  ) {
    return new NextResponse(null, {
      status: 404,
      headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' },
    });
  }
  if (isAppGuide && needsRewrite) {
    const target = request.nextUrl.clone();
    target.pathname = strippedPath;
    return NextResponse.redirect(target, 307);
  }

  // Strip legacy ?session= parameters. The app handles /join/{id} now.
  // The redirect cost (~150ms) is far less than a CDN cache miss (1.3-1.6s).
  // App guides never host a session. Keep their query intact across the alias.
  const sessionParam = isAppGuide ? null : request.nextUrl.searchParams.get('session');
  if (sessionParam) {
    const cleanUrl = request.nextUrl.clone();
    cleanUrl.searchParams.delete('session');
    return NextResponse.redirect(cleanUrl, 307);
  }

  // Classify once for the two sticky-locale gates below. Skipped outright for
  // /api/*: the `/api/v1/:path*` and `/api/auth/:path*` matcher entries do
  // reach this line, but `isApi` above pins their locale to DEFAULT_LOCALE, so
  // neither gate can fire for them and classifying would be pure cost.
  const isCrawler = isApi ? false : isCrawlerUserAgent(request.headers.get('user-agent'));

  // Cookie-driven sticky locale: when a page request arrives without a locale
  // prefix and the visitor previously chose a non-default locale, send them
  // to the prefixed URL so subsequent navigation stays in their language.
  //
  // Crawlers are excluded: ones that persist cookies (observed in production
  // logs) acquire the boardsesh-locale cookie by crawling a /de|/es|/fr page
  // once, then bounce every subsequent unprefixed URL through a locale twin —
  // ~15k of these 307s/day, plus the render MISS on the twin they land on.
  // Crawlers get a default-locale 200 for the URL they requested instead.
  //
  // The classifier is ours, not Next's `userAgent(request).isBot`: Next's list
  // names no scraper newer than ~2023, and AhrefsBot, SemrushBot, DataForSeoBot
  // and MJ12bot were all still taking this 307 in production on 2026-08-24. See
  // `app/lib/is-crawler.ts` for the token list and the probe behind it.
  if (!isApi && !isAppGuide && locale === DEFAULT_LOCALE && !isCrawler) {
    const cookieLocale = request.cookies.get(LOCALE_COOKIE)?.value;
    if (isSupportedLocale(cookieLocale) && cookieLocale !== DEFAULT_LOCALE) {
      const target = new URL(`/${cookieLocale}${pathname === '/' ? '' : pathname}`, request.url);
      target.search = request.nextUrl.search;
      // 307 (not 308): browsers cache 308 indefinitely, so a user who
      // clears their locale cookie would still be redirected to /es/...
      // from the browser cache. 307 is revalidated on every request.
      return NextResponse.redirect(target, 307);
    }
  }

  const requestHeaders = new Headers(request.headers);
  // Email landings are HTML pages. Keep /api/ first for older iOS app links,
  // even for a visitor who would normally redirect to a locale prefix.
  const mailLocale = pathname.startsWith('/api/links/auth/') ? request.cookies.get(LOCALE_COOKIE)?.value : undefined;
  requestHeaders.set(LOCALE_HEADER, isSupportedLocale(mailLocale) ? mailLocale : locale);
  // Expose the routing pathname to server layouts, which don't otherwise see
  // their child route segment. The board `[angle]` layout reads it to leave a
  // legacy numeric `/view/` or `/play/` URL to the child page's own
  // climb-preserving redirect. Overwrite (never append) so a client-supplied
  // value can't reach the layout.
  requestHeaders.set(PATHNAME_HEADER, strippedPath);

  let response: NextResponse;
  if (needsRewrite && !isLocalizedHome) {
    const rewrittenUrl = request.nextUrl.clone();
    rewrittenUrl.pathname = strippedPath;
    response = NextResponse.rewrite(rewrittenUrl, {
      request: { headers: requestHeaders },
    });
  } else {
    response = NextResponse.next({
      request: { headers: requestHeaders },
    });
  }

  // Sticky cookie: any visit on a non-default locale URL writes the cookie so
  // a shared /es/... link from a friend persists for the recipient too.
  // Crawlers never acquire it — see the sticky-locale redirect gate above for
  // why a cookie-persisting crawler must never be handed this cookie.
  if (locale !== DEFAULT_LOCALE && !isCrawler && !marketingRoute(pathname)) {
    response.cookies.set(LOCALE_COOKIE, locale, {
      path: '/',
      sameSite: 'lax',
      maxAge: 60 * 60 * 24 * 365,
    });
  }

  // The TTL goes in CDN-Cache-Control, which Cloudflare reads ahead of
  // Cache-Control and browsers ignore, plus the Vercel-CDN-Cache-Control copy.
  // Next never touches either. Cache-Control is left to Next: in 16.3.5 a
  // dynamic page gets "private, no-cache, no-store" only when no Cache-Control
  // is set yet (app-page-runtime, send-payload's sendRenderResult), so it does
  // not overwrite one set here.
  // Moving the TTL into Cache-Control would not stop errors being cached either.
  // An in-page notFound() or render error only changes the status
  // (app-render's shell catch), so the 404 or 500 would keep the TTL there too.
  // This runs before the page renders and cannot know it will 404 or fail;
  // `installErrorResponseCdnCacheGuard` (instrumentation.ts) turns these headers
  // into `no-store` on any 4xx or 5xx once the status is final.
  // Cache-key follows the original (locale-prefixed) URL, so en and es never collide.
  const cacheTTL = getListPageCacheTTL(strippedPath, request.nextUrl.searchParams);
  if (
    isSprayWallCapabilityRequest(strippedPath, request.nextUrl.searchParams) ||
    isBoardInviteRequest(strippedPath, request.nextUrl.searchParams) ||
    isBoardPosterRequest(strippedPath) ||
    isProfileRecapSharePath(strippedPath)
  ) {
    // An unlisted spray wall's share link, a home board's (`?invite=`), a
    // printable board poster, or a climber's shared month. Said out loud rather
    // than left to the missing CDN header: no shared cache may hold any of them,
    // so a hide, a switch to private or a link reset takes effect on the next
    // request, and a token never becomes part of a cache key. See
    // `isSprayWallCapabilityRequest`, `isBoardInviteRequest`,
    // `isBoardPosterRequest` and `isProfileRecapSharePath`.
    response.headers.set('Cache-Control', 'private, no-store');
    response.headers.set('CDN-Cache-Control', 'no-store');
    response.headers.set('Vercel-CDN-Cache-Control', 'no-store');
    // The page URL holds the capability; its own asset requests must not echo it.
    if (isBoardInviteRequest(strippedPath, request.nextUrl.searchParams) || isProfileRecapSharePath(strippedPath)) {
      response.headers.set('Referrer-Policy', 'no-referrer');
    }
  } else if (
    isCacheableMarketingRequest({
      method: request.method,
      pathname,
      search: request.nextUrl.search,
      headers: request.headers,
    })
  ) {
    // New pages stay private until the wire guard approves the completed render.
    if (!MARKETING_WARM_ROUTES.some((path) => path === pathname)) {
      response.headers.set('Cache-Control', 'private, no-store');
      response.headers.set('CDN-Cache-Control', 'no-store');
      response.headers.append('Vary', MARKETING_CACHE_VARY);
      return response;
    }
    response.headers.set('Cache-Control', MARKETING_CACHE_CONTROL);
    response.headers.set('CDN-Cache-Control', MARKETING_CDN_CACHE_CONTROL);
    response.headers.set('Vercel-CDN-Cache-Control', MARKETING_CDN_CACHE_CONTROL);
    response.headers.append('Vary', MARKETING_CACHE_VARY);
  } else if (cacheTTL !== null) {
    // The 15 minute live-data TTL keeps its stale window equal to the TTL: x7
    // would let a quiet page serve a copy up to ~2 h old after expiry. This
    // matches on the TTL value, so any future 900 s tier inherits it too.
    const staleWhileRevalidate = cacheTTL === LIVE_SEARCH_DATA_TTL_SECONDS ? cacheTTL : cacheTTL * 7;
    const cdnCacheValue = `s-maxage=${cacheTTL}, stale-while-revalidate=${staleWhileRevalidate}`;
    response.headers.set('Vercel-CDN-Cache-Control', cdnCacheValue);
    response.headers.set('CDN-Cache-Control', cdnCacheValue);
  }

  // Attach the credentialed CORS headers to the eventual auth-endpoint response
  // when the request came from an allowed app origin (see the preflight branch
  // near the top). No-op for every other request.
  if (crossSubdomainAuthCors && 'applyHeaders' in crossSubdomainAuthCors) {
    crossSubdomainAuthCors.applyHeaders(response);
  }

  return response;
}

// Most /api paths take nothing from this middleware, so they are left out.
// These need it:
//   - Email landing pages read the saved language without a redirect.
//   - /api/v1/:path* — board-name validation (404s an unsupported board).
//   - /api/auth/:path* — all 9 CORS_AUTH_PATHS auth endpoints live here
//     (see cross-subdomain-cors.ts) and need the credentialed-CORS handling.
//   - /api/internal/ws-auth — the one /api/internal path in CORS_AUTH_PATHS;
//     its OPTIONS preflight is answered by middleware itself, so it must stay
//     matched even though most of /api/internal/** is excluded.
//   - /api/internal/board-render and board-geometry — next.config.mjs rewrites
//     them to the backend host, and Cloudflare answers 403 unless its own
//     request headers are dropped first (see cloudflare-request-headers.ts).
// Pre-verified safe: no route under packages/web/app/api reads the
// locale/pathname headers middleware sets, and nothing excluded here accepts
// a `?session=` query param that middleware needs to intercept.
export const config = {
  matcher: [
    '/api/v1/:path*',
    '/api/auth/:path*',
    '/api/internal/ws-auth',
    '/api/internal/board-render',
    '/api/internal/board-geometry',
    '/api/links/auth/verify-email',
    '/api/links/auth/confirm-email',
    '/api/links/auth/confirm-first-password',
    // Match all page routes but skip static files, Next.js internals, and
    // /.well-known/ (apple-app-site-association, assetlinks.json — files the
    // OS fetches, which must never take a locale redirect or a rewrite).
    '/((?!api/|_next/static|_next/image|favicon.ico|monitoring|\\.well-known/|.*\\..*).*)',
  ],
};
