export const DOCS_ORIGIN = 'https://docs.boardsesh.com';
export const DOCS_LOCALE_SEGMENTS = { 'en-US': 'en', es: 'es', fr: 'fr', de: 'de', it: 'it', 'zh-CN': 'zh-CN' };
export const DOCS_LANGUAGES = Object.values(DOCS_LOCALE_SEGMENTS);
export const HELP_TOPIC_SLUGS = [
  'board-and-bluetooth',
  'finding-climbs',
  'logbook',
  'sessions',
  'workouts',
  'spray-walls',
  'account',
  'privacy',
];
export const LEGACY_DOCS_REDIRECTS = [
  { source: '/help', destination: '/help' },
  { source: '/help/board-and-bluetooth', destination: '/help/board-and-bluetooth' },
  { source: '/help/finding-climbs', destination: '/help/finding-climbs' },
  { source: '/help/logbook', destination: '/help/logbook' },
  { source: '/help/sessions', destination: '/help/sessions' },
  { source: '/help/spray-walls', destination: '/help/spray-walls' },
  { source: '/help/workouts', destination: '/help/workouts' },
  { source: '/help/account', destination: '/help/account' },
  { source: '/help/privacy', destination: '/help/privacy' },
  { source: '/help/climb-actions', destination: '/help/finding-climbs#climb-menu' },
  { source: '/help/playlists', destination: '/help/finding-climbs#playlists' },
  { source: '/help/beta-videos', destination: '/help/logbook#beta-videos' },
  // A new page, so `soak` keeps it 307 for its first 14 days (docs-site.md).
  { source: '/help/share-your-gym', destination: '/help/share-your-gym', soak: true },
  { source: '/help/:path*', destination: '/help' },
  { source: '/developers', destination: '/developers' },
  { source: '/developers/auth', destination: '/developers/auth' },
  { source: '/developers/sync', destination: '/developers/sync' },
  { source: '/developers/errors', destination: '/developers/errors' },
  { source: '/developers/reference', destination: '/developers/reference' },
  { source: '/developers/changelog', destination: '/developers/changelog' },
  { source: '/developers/auth.md', destination: '/developers/auth.md' },
  { source: '/developers/sync.md', destination: '/developers/sync.md' },
  { source: '/developers/errors.md', destination: '/developers/errors.md' },
  { source: '/developers/reference.md', destination: '/developers/reference.md' },
  { source: '/developers/changelog.md', destination: '/developers/changelog.md' },
  { source: '/llms.txt', destination: '/llms.txt' },
  { source: '/docs', destination: '/api' },
  // Moved after the help cut-over; `soak` keeps it 307 until 2026-12-22 (docs-site.md).
  { source: '/spraywalls', destination: '/help/spray-walls#how-it-works', soak: true },
];
export function buildDocsUrl(path = '', locale = 'en-US') {
  const resolveSegment = () => {
    if (Object.hasOwn(DOCS_LOCALE_SEGMENTS, locale)) {
      return DOCS_LOCALE_SEGMENTS[locale];
    }
    if (DOCS_LANGUAGES.includes(locale)) {
      return locale;
    }
    return 'en';
  };
  const segment = resolveSegment();
  return `${DOCS_ORIGIN}/${segment}${path ? '/' + path.replace(/^\/+/, '') : ''}`;
}
