import type { SitemapItem } from './entries';

/**
 * Hardcoded dates are the page's last meaningful copy edit. We don't track that
 * automatically, so update the date when you ship a real copy change. Leaving
 * `lastModified` unset would also be valid (crawlers fall back to other freshness
 * signals); we set it explicitly so it doesn't lie by claiming "now" every request.
 *
 * Public gym pages (/gym/[slug]) are not listed here — they get their own shard
 * once #4381 lands the public-gyms enumeration query.
 */
export const STATIC_ENTRIES: readonly SitemapItem[] = [
  { path: '/boards', changeFrequency: 'monthly', priority: 0.9, lastModified: new Date('2026-11-23') },
  { path: '/spraywalls', changeFrequency: 'monthly', priority: 0.9, lastModified: new Date('2026-11-23') },
  { path: '/spraywalls/find', changeFrequency: 'weekly', priority: 0.8, lastModified: new Date('2026-11-23') },
  { path: '/for-gyms', changeFrequency: 'monthly', priority: 0.8, lastModified: new Date('2026-11-18') },
  { path: '/', changeFrequency: 'weekly', priority: 1.0, lastModified: new Date('2026-10-06') },
  { path: '/bring-your-logbook', changeFrequency: 'weekly', priority: 0.9, lastModified: new Date('2026-11-18') },
  { path: '/about', changeFrequency: 'monthly', priority: 0.8, lastModified: new Date('2026-04-30') },
  { path: '/support', changeFrequency: 'monthly', priority: 0.6, lastModified: new Date('2026-09-16') },
  { path: '/legal', changeFrequency: 'monthly', priority: 0.4, lastModified: new Date('2026-02-08') },
  { path: '/privacy', changeFrequency: 'monthly', priority: 0.4, lastModified: new Date('2026-04-01') },
  { path: '/playlists', changeFrequency: 'weekly', priority: 0.6, lastModified: new Date('2026-04-30') },
];

/** A copy: sorting a result must not rewrite the static registry. */
export function buildStaticEntries(): SitemapItem[] {
  return [...STATIC_ENTRIES];
}
