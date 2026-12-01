export const DOCS_ORIGIN = 'https://docs.boardsesh.com';
export const DOCS_LOCALE_SEGMENTS = { 'en-US': 'en', es: 'es', fr: 'fr', de: 'de', it: 'it', 'zh-CN': 'zh-CN' };
export const DOCS_LANGUAGES = Object.values(DOCS_LOCALE_SEGMENTS);
export const HELP_TOPIC_SLUGS = ['board-and-bluetooth', 'finding-climbs', 'logbook', 'sessions', 'spray-walls'];
export const LEGACY_DOCS_REDIRECTS = [];
export function buildDocsUrl(path = '', locale = 'en-US') {
  const segment = Object.hasOwn(DOCS_LOCALE_SEGMENTS, locale)
    ? DOCS_LOCALE_SEGMENTS[locale]
    : DOCS_LANGUAGES.includes(locale)
      ? locale
      : 'en';
  return `${DOCS_ORIGIN}/${segment}${path ? '/' + path.replace(/^\/+/, '') : ''}`;
}
