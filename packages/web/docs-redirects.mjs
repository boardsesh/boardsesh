import {
  DOCS_LOCALE_SEGMENTS,
  DOCS_ORIGIN,
  LEGACY_DOCS_REDIRECTS,
  buildDocsUrl,
} from '../shared/docs-links/src/index.mjs';

// Merge this cleanup only after 14 days from the cut-over deployment and its
// 404 checks. Only URL-prefixed routes become permanent; language negotiation
// must remain temporary so changed or cleared cookies take effect.
export const DOCS_REDIRECTS_PERMANENT = true;

function destinationForPath(pathname, locale) {
  // Agent documents remain English-only, just as they were on www.
  if (pathname.endsWith('.md') || pathname.endsWith('.txt')) {
    return `${DOCS_ORIGIN}${pathname}`;
  }
  return buildDocsUrl(pathname, locale);
}

/** Next redirects run before locale middleware; localize cross-origin targets explicitly. */
export function buildDocsRedirects() {
  const locales = Object.keys(DOCS_LOCALE_SEGMENTS);
  const cookieRules = LEGACY_DOCS_REDIRECTS.flatMap(({ source, destination }) =>
    locales
      .filter((locale) => locale !== 'en-US')
      .map((locale) => ({
        source,
        destination: destinationForPath(destination, locale),
        permanent: false,
        has: [{ type: 'cookie', key: 'boardsesh-locale', value: locale }],
      })),
  );
  const pathRules = LEGACY_DOCS_REDIRECTS.flatMap(({ source, destination, soak }) =>
    locales.map((locale) => ({
      source: `${locale === 'en-US' ? '' : `/${locale}`}${source}`,
      destination: destinationForPath(destination, locale),
      // A newly moved path soaks as 307 for 14 days before it may become 308.
      permanent: locale !== 'en-US' && DOCS_REDIRECTS_PERMANENT && !soak,
    })),
  );
  // A saved preference affects only unprefixed URLs. Explicit locale paths
  // always win over the cookie, and aliases precede the /help catch-all.
  return [...cookieRules, ...pathRules];
}
