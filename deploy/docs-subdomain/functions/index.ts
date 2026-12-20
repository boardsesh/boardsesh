import {
  DOCS_LANGUAGES,
  DOCS_LOCALE_SEGMENTS,
  type DocsLanguage,
} from '../../../packages/shared/docs-links/src/index.mjs';

/** Accept an exact supported language or a regional variant from a browser. */
function languageForRange(languageRange: string): DocsLanguage | undefined {
  const normalized = languageRange.trim().toLowerCase();
  const exactLocale = Object.entries(DOCS_LOCALE_SEGMENTS).find(
    ([locale, segment]) => locale.toLowerCase() === normalized || segment.toLowerCase() === normalized,
  );
  if (exactLocale) {
    return exactLocale[1];
  }

  const primaryLanguage = normalized.split('-')[0];
  return DOCS_LANGUAGES.find((language) => language.toLowerCase().split('-')[0] === primaryLanguage);
}

/** The root is the only negotiated URL; every document has an explicit locale. */
export function negotiateDocsLanguage(request: Request): DocsLanguage {
  const languageRanges = (request.headers.get('accept-language') ?? '')
    .split(',')
    .map((entry, order) => {
      const [range, ...parameters] = entry.trim().split(';');
      const qualityParameter = parameters.find((parameter) => parameter.trim().startsWith('q='));
      const qualityText = qualityParameter?.trim().slice(2);
      const quality = qualityText === undefined ? 1 : Number(qualityText);
      return { range: range.trim(), quality, order };
    })
    .filter(({ range, quality }) => range && Number.isFinite(quality) && quality >= 0 && quality <= 1)
    .sort((left, right) => right.quality - left.quality || left.order - right.order);

  // Exclusions use basic language-range matching, not positive regional fallback:
  // de-CH;q=0 does not exclude de, while zh;q=0 does exclude zh-CN.
  const excludedLanguages = new Set(
    DOCS_LANGUAGES.filter((language) =>
      languageRanges.some(({ quality, range }) => {
        const normalizedRange = range.toLowerCase();
        const normalizedLanguage = language.toLowerCase();
        return (
          quality === 0 &&
          range !== '*' &&
          (normalizedLanguage === normalizedRange || normalizedLanguage.startsWith(`${normalizedRange}-`))
        );
      }),
    ),
  );
  for (const { range, quality } of languageRanges) {
    if (quality === 0) {
      continue;
    }
    const matchedLanguage =
      range === '*' ? DOCS_LANGUAGES.find((language) => !excludedLanguages.has(language)) : languageForRange(range);
    if (matchedLanguage && !excludedLanguages.has(matchedLanguage)) {
      return matchedLanguage;
    }
  }
  return 'en';
}

type RootRequestContext = { request: Request; next: () => Promise<Response> };

export function onRequest({ request, next }: RootRequestContext): Response | Promise<Response> {
  const requestUrl = new URL(request.url);
  if (requestUrl.pathname !== '/') {
    return next();
  }
  requestUrl.pathname = `/${negotiateDocsLanguage(request)}`;
  return new Response(null, {
    status: 302,
    headers: {
      Location: requestUrl.toString(),
      'Cache-Control': 'private, no-store',
      Vary: 'Accept-Language',
    },
  });
}
