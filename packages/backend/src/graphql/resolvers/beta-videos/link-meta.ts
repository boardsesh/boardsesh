import type { boardBetaLinks } from '@boardsesh/db/schema';
import { cacheInstagramThumbnail, cacheTikTokThumbnail, isOurS3Url } from '../../../lib/beta-link-thumbnails';
import { fetchInstagramMeta, getInstagramMediaId, isInstagramUrl } from '../../../lib/instagram-meta';
import { fetchTikTokMeta, getTikTokCacheId, isTikTokUrl } from '../../../lib/tiktok-meta';

type MetaResult =
  | { status: 'ok'; thumbnail: string; username: string | null }
  | { status: 'gone' }
  | { status: 'transient_error' };

export type EnrichConfig = {
  fetchMeta: (url: string) => Promise<MetaResult>;
  cacheThumbnail: (cacheId: string, sourceUrl: string) => Promise<string | null>;
  getCacheId: (url: string) => string | null;
};

const INSTAGRAM_ENRICH: EnrichConfig = {
  fetchMeta: fetchInstagramMeta,
  cacheThumbnail: cacheInstagramThumbnail,
  getCacheId: getInstagramMediaId,
};

const TIKTOK_ENRICH: EnrichConfig = {
  fetchMeta: fetchTikTokMeta,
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
 * The post is no longer there, so `betaLinks` leaves it out. The answers are kept for a while in
 * `lib/instagram-meta.ts` and `lib/tiktok-meta.ts`, so both asking is one request.
 */
export async function isGoneFromItsSite(row: AskedRow): Promise<boolean> {
  const cfg = enrichConfigOf(row.link);
  return cfg !== null && (await fetchMissingMeta(row, cfg))?.status === 'gone';
}
