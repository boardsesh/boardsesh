export type DocsLocale = 'en-US' | 'es' | 'fr' | 'de' | 'it' | 'zh-CN';
export type DocsLanguage = 'en' | 'es' | 'fr' | 'de' | 'it' | 'zh-CN';
export const DOCS_ORIGIN: 'https://docs.boardsesh.com';
export const DOCS_LOCALE_SEGMENTS: Readonly<Record<DocsLocale, DocsLanguage>>;
export const DOCS_LANGUAGES: readonly DocsLanguage[];
export const HELP_TOPIC_SLUGS: readonly [
  'board-and-bluetooth',
  'finding-climbs',
  'logbook',
  'sessions',
  'workouts',
  'spray-walls',
  'account',
  'privacy',
];
/** `soak` keeps a newly moved path temporary (307) for its first 14 days, whatever the global setting. */
export const LEGACY_DOCS_REDIRECTS: readonly { source: string; destination: string; soak?: boolean }[];
export function buildDocsUrl(path?: string, locale?: string): `${typeof DOCS_ORIGIN}/${DocsLanguage}${string}`;
