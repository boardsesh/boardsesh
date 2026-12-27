import type { boardBetaLinks } from '@boardsesh/db/schema';
import { cacheInstagramThumbnail, cacheTikTokThumbnail, isOurS3Url } from '../../../lib/beta-link-thumbnails';
import {
  cachedInstagramMeta,
  fetchInstagramMeta,
  getInstagramMediaId,
  isInstagramUrl,
} from '../../../lib/instagram-meta';
import { cachedTikTokMeta, fetchTikTokMeta, getTikTokCacheId, isTikTokUrl } from '../../../lib/tiktok-meta';

type MetaResult =
  | { status: 'ok'; thumbnail: string; username: string | null }
  | { status: 'gone' }
  | { status: 'transient_error' };

export type EnrichConfig = {
  fetchMeta: (url: string) => Promise<MetaResult>;
  /** The answer that is kept from the last time, if there is one. Never asks. */
  cachedMeta: (url: string) => MetaResult | undefined;
  cacheThumbnail: (cacheId: string, sourceUrl: string) => Promise<string | null>;
  getCacheId: (url: string) => string | null;
};

const INSTAGRAM_ENRICH: EnrichConfig = {
  fetchMeta: fetchInstagramMeta,
  cachedMeta: cachedInstagramMeta,
  cacheThumbnail: cacheInstagramThumbnail,
  getCacheId: getInstagramMediaId,
};

const TIKTOK_ENRICH: EnrichConfig = {
  fetchMeta: fetchTikTokMeta,
  cachedMeta: cachedTikTokMeta,
  cacheThumbnail: cacheTikTokThumbnail,
  getCacheId: getTikTokCacheId,
};

/** How to ask the site of a link about it. Null for any other site. */
export function enrichConfigOf(link: string): EnrichConfig | null {
  if (isInstagramUrl(link)) {
    return INSTAGRAM_ENRICH;
  }
  return isTikTokUrl(link) ? TIKTOK_ENRICH : null;
}

type AskedRow = Pick<typeof boardBetaLinks.$inferSelect, 'link' | 'thumbnail'>;

/**
 * What the site says about a link, or null when we have its picture already.
 *
 * Once we've cached the thumbnail we have everything we need to render the slider — the live
 * fetch would only refresh the username, which is presentational. Skipping the fetch avoids an
 * open-ended refetch loop for rows that get stuck on `gone` (false positives during IG
 * login-wall responses) and rows whose meta lookup never returns a username, since `gone` and
 * `transient_error` carry no username to save either.
 */
export const fetchMissingMeta = async (row: AskedRow, cfg: EnrichConfig): Promise<MetaResult | null> =>
  isOurS3Url(row.thumbnail) ? null : cfg.fetchMeta(row.link);

/**
 * Whether we know that the post is no longer there, which is when `betaLinks` leaves it out. This only looks at the
 * answers we keep, because a list of videos never waits for another site. A post we know nothing about is there.
 */
export function isKnownGone({ link, thumbnail }: AskedRow): boolean {
  return !isOurS3Url(thumbnail) && enrichConfigOf(link)?.cachedMeta(link)?.status === 'gone';
}
