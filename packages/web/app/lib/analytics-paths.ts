import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from './i18n/config';

const DEFAULT_ANALYTICS_BASE_URL = 'https://boardsesh.com';

export function analyticsPathname(url: string, baseUrl = DEFAULT_ANALYTICS_BASE_URL): string {
  try {
    return new URL(url, baseUrl).pathname;
  } catch {
    const path = url.split(/[?#]/, 1)[0] || '/';
    return path.startsWith('/') ? path : `/${path}`;
  }
}

export function stripAnalyticsLocalePrefix(pathname: string): string {
  for (const locale of SUPPORTED_LOCALES) {
    if (locale === DEFAULT_LOCALE) {
      continue;
    }
    const prefix = `/${locale}`;
    if (pathname === prefix) {
      return '/';
    }
    if (pathname.startsWith(`${prefix}/`)) {
      return pathname.slice(prefix.length);
    }
  }

  return pathname;
}

export function isAdminAnalyticsUrl(url: string, baseUrl = DEFAULT_ANALYTICS_BASE_URL): boolean {
  const pathname = stripAnalyticsLocalePrefix(analyticsPathname(url, baseUrl));
  return pathname === '/admin' || pathname.startsWith('/admin/');
}

/**
 * /embed/** — iframe widgets running INSIDE third-party gym websites. Those
 * visitors never saw Boardsesh, its privacy policy, or any consent surface,
 * so no analytics may capture there — GDPR/ePrivacy consent can't be assumed
 * from an embedded widget. That applies to every product we might ever point
 * at these pages, not just the ones wired up today. First-party surfaces
 * (including /kiosk/**) keep their telemetry.
 *
 * The product analytics wrapper centrally checks this exclusion before capture,
 * identify and person-property calls. The SDK is not constructed on embed or
 * kiosk routes. AnalyticsClient also skips pageviews and vitals explicitly.
 * Kiosk operational telemetry uses its own minimal, memory-free transport.
 *
 * Case-insensitive and locale-stripped to cover every path variant the
 * middleware carve-out and the case-insensitive header matchers accept
 * (e.g. /EMBED/board/x).
 */
export function isEmbedAnalyticsUrl(url: string, baseUrl = DEFAULT_ANALYTICS_BASE_URL): boolean {
  const pathname = stripAnalyticsLocalePrefix(analyticsPathname(url, baseUrl)).toLowerCase();
  return pathname === '/embed' || pathname.startsWith('/embed/');
}

export function isKioskAnalyticsUrl(url: string, baseUrl = DEFAULT_ANALYTICS_BASE_URL): boolean {
  const pathname = stripAnalyticsLocalePrefix(analyticsPathname(url, baseUrl)).toLowerCase();
  return pathname === '/kiosk' || pathname.startsWith('/kiosk/');
}

/**
 * /oauth/** — a partner app's sign-in and consent pages. Their URLs carry the
 * app's signed authorization request, and the plan for partner OAuth (#6981,
 * P13) keeps product analytics off them entirely: the SDK is never built
 * there, so nothing (not a pageview, not `$current_url`) can carry the query.
 */
export function isPartnerOAuthAnalyticsUrl(url: string, baseUrl = DEFAULT_ANALYTICS_BASE_URL): boolean {
  const pathname = stripAnalyticsLocalePrefix(analyticsPathname(url, baseUrl)).toLowerCase();
  return pathname === '/oauth' || pathname.startsWith('/oauth/');
}

/** Old emails and the browser-only aliases must have identical privacy rules. */
function confirmationPathname(url: string, baseUrl: string): string {
  const pathname = stripAnalyticsLocalePrefix(analyticsPathname(url, baseUrl)).toLowerCase();
  return pathname.startsWith('/api/links/auth/') ? pathname.slice('/api/links'.length) : pathname;
}

/**
 * /auth/confirm-first-password — the first-password email's landing page
 * (#7596 B5e2). Its fragment carries a confirmation token; the page removes it
 * at once and telemetry redaction strips it too, and with no SDK on the page
 * nothing ever depends on either.
 */
export function isFirstPasswordConfirmationUrl(url: string, baseUrl = DEFAULT_ANALYTICS_BASE_URL): boolean {
  const pathname = confirmationPathname(url, baseUrl);
  return pathname === '/auth/confirm-first-password' || pathname.startsWith('/auth/confirm-first-password/');
}

/**
 * Pages where the PostHog SDK is never constructed and nothing is captured:
 * embeds, kiosk (which has its own transport), the partner OAuth pages and
 * the email verification and first-password confirmation pages.
 */
export function isProductAnalyticsFreeUrl(url: string, baseUrl = DEFAULT_ANALYTICS_BASE_URL): boolean {
  const pathname = confirmationPathname(url, baseUrl);
  return (
    pathname === '/auth/verify-email' ||
    pathname.startsWith('/auth/verify-email/') ||
    pathname === '/auth/confirm-email' ||
    pathname.startsWith('/auth/confirm-email/') ||
    isEmbedAnalyticsUrl(url, baseUrl) ||
    isKioskAnalyticsUrl(url, baseUrl) ||
    isPartnerOAuthAnalyticsUrl(url, baseUrl) ||
    isFirstPasswordConfirmationUrl(url, baseUrl)
  );
}
