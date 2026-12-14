import { DOCS_LANGUAGES, DOCS_ORIGIN } from '@boardsesh/docs-links';

export type PageLookup = { getPage: (slugs: string[], language: string) => unknown };

/** Missing translations have no fallback and must never be advertised as alternates. */
export function pageLanguageAlternates(slugs: string[], lookup: PageLookup): Record<string, string> {
  const suffix = slugs.length ? `/${slugs.join('/')}` : '';
  const languages = Object.fromEntries(
    DOCS_LANGUAGES.filter((language) => lookup.getPage(slugs, language)).map((language) => [
      language,
      `${DOCS_ORIGIN}/${language}${suffix}`,
    ]),
  );
  if (languages.en) {
    languages['x-default'] = languages.en;
  }
  return languages;
}
