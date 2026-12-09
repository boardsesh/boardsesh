import { alias } from 'drizzle-orm/pg-core';
import { betaPrivacyCondition } from '../shared/activity-privacy';
import { canViewUserActivity, visibleBoardIdentityIds } from '../../../services/privacy';
import { GraphQLError } from 'graphql';
import { db } from '../../../db/client';
import * as dbSchema from '@boardsesh/db/schema';
import { sprayClimbVisibilityCondition } from '@boardsesh/db/queries';
import { eq, and, desc, isNotNull, like, or, sql } from 'drizzle-orm';
import { rowsFromResult } from '@boardsesh/db/client';
import {
  fetchInstagramMeta,
  getInstagramMediaId,
  isInstagramUrl,
  normalizeBetaVideoUrl,
} from '../../../lib/instagram-meta';
import { fetchTikTokMeta, getTikTokCacheId, isTikTokUrl } from '../../../lib/tiktok-meta';
import {
  cacheInstagramThumbnail,
  cacheTikTokThumbnail,
  getDevProxyThumbnailUrl,
  isOurS3Url,
  isS3Configured,
  normalizeBetaThumbnailUrl,
  STATIC_THUMBNAIL_PREFIX,
} from '../../../lib/beta-link-thumbnails';
import { redisClientManager } from '../../../redis/client';
import { logger } from '../../../utils/logger';
import { REDISLESS_FALLBACK_TTL_MS, singleFlight } from '../../../utils/single-flight';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { isSprayBoardType, sprayClimbUuidIsReadable, sprayLayoutIsReadable } from '../climbs/spray-read-access';
import { applyRateLimit, requireAuthenticated } from '../shared/helpers';

type BetaLinkResult = {
  climbUuid: string;
  link: string;
  foreignUsername: string | null;
  angle: number | null;
  thumbnail: string | null;
  isListed: boolean | null;
  createdAt: string | null;
  tickUuid: string | null;
  boardId: number | null;
};

type RecentBetaLinkResult = {
  betaLink: BetaLinkResult;
  climbName: string | null;
  boardType: string;
  layoutId: number | null;
};

type BetaLinkPreviewResult = {
  link: string;
  thumbnail: string | null;
  username: string | null;
  caption: string | null;
};

const RECENT_BETA_LINKS_MAX_LIMIT = 50;
const RECENT_BETA_LINKS_DEFAULT_LIMIT = 20;
const USER_BETA_LINKS_MAX_LIMIT = 100;
const USER_BETA_LINKS_DEFAULT_LIMIT = 50;
// Cap rows per foreign_username on the home slider so a single climber's
// bulk upload doesn't push the rest of the community off the strip. NULL
// usernames are uncapped per product direction (per-user issue is the
// known-handle case).
const HOME_PER_USER_CAP = 3;

// Aggressive caching for the home-strip query: it runs a window function
// over the full beta-links table joined to board_climbs, which was slow
// enough in production to starve the DB connection pool (see incident
// triggered by the previous merge of this PR). A Redis key with a 24 h TTL,
// refreshed in place at deploy via a distributed lock, plus invalidation on
// writes for snappier feedback.
//
// Scope the cache before the CTE's per-user cap and total limit. Filtering a
// global top-N result in JavaScript can otherwise leave a board/layout with an
// empty strip even when it has fresh beta links further down the table.
const RECENT_BETA_LINKS_REDIS_KEY_PREFIX = 'boardsesh:recent-beta-links';
const RECENT_BETA_LINKS_REDIS_GENERATION_KEY = `${RECENT_BETA_LINKS_REDIS_KEY_PREFIX}:generation`;
// 24 h TTL: beta-link content rotates faster than popular-board catalog,
// but writes bust the cache anyway. TTL is the safety net, not the
// primary freshness mechanism.
const RECENT_BETA_LINKS_REDIS_TTL_SECONDS = 24 * 60 * 60;
const RECENT_BETA_LINKS_REDIS_LOCK_KEY = 'boardsesh:recent-beta-links:lock';
// Held for one whole refresh, so a node that boots later in the same rollout
// cannot start a duplicate while the key is being overwritten in place.
const RECENT_BETA_LINKS_REDIS_LOCK_TTL_SECONDS = 600;
const RECENT_BETA_LINKS_CACHE_SIZE = RECENT_BETA_LINKS_MAX_LIMIT;

// Extract an Instagram handle from `userProfiles.instagramUrl`. The field
// holds a profile URL — we only want the handle so we can match against
// `board_beta_links.foreign_username`. Returns null for anything that
// doesn't look like a recognisable instagram.com profile URL. Exported for
// the ascents feed's hasBetaVideo, which shares these ownership semantics.
export function extractInstagramHandle(profileUrl: string | null): string | null {
  if (!profileUrl) {
    return null;
  }
  const trimmed = profileUrl.trim();
  if (!trimmed) {
    return null;
  }
  const match = trimmed.match(/^(?:https?:\/\/)?(?:www\.)?instagram\.com\/([A-Za-z0-9._]+)\/?/i);
  return match ? match[1] : null;
}

// We never surface KayaClimb beta links — we don't want to drive traffic to a
// competing climbing app from our slider. Filter them out at the resolver.
const KAYACLIMB_HOST = /^https?:\/\/(?:[a-z0-9-]+\.)*kayaclimb\.com\//i;

function isKayaClimbUrl(url: string): boolean {
  return KAYACLIMB_HOST.test(url);
}

type Row = typeof dbSchema.boardBetaLinks.$inferSelect;

type MetaResult =
  | { status: 'ok'; thumbnail: string; username: string | null }
  | { status: 'gone' }
  | { status: 'transient_error' };

type EnrichConfig = {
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

const ENRICH_CONCURRENCY = 5;

function passthroughResult(row: Row): BetaLinkResult {
  return {
    climbUuid: row.climbUuid,
    link: normalizeBetaVideoUrl(row.link),
    foreignUsername: row.foreignUsername,
    angle: row.angle,
    thumbnail: isOurS3Url(row.thumbnail) ? normalizeBetaThumbnailUrl(row.thumbnail) : null,
    isListed: row.isListed,
    createdAt: row.createdAt,
    tickUuid: row.tickUuid,
    boardId: row.boardId,
  };
}

async function persistEnriched(row: Row, persistedThumbnail: string | null, newUsername: string | null): Promise<void> {
  const needsDbUpdate =
    (persistedThumbnail && persistedThumbnail !== row.thumbnail) ||
    (newUsername && newUsername !== row.foreignUsername);
  if (!needsDbUpdate) {
    return;
  }
  try {
    await db
      .update(dbSchema.boardBetaLinks)
      .set({
        thumbnail: persistedThumbnail ?? row.thumbnail,
        foreignUsername: newUsername,
      })
      .where(
        and(
          eq(dbSchema.boardBetaLinks.boardType, row.boardType),
          eq(dbSchema.boardBetaLinks.climbUuid, row.climbUuid),
          eq(dbSchema.boardBetaLinks.link, row.link),
        ),
      );
  } catch (err) {
    logger.error('[BetaLinks] Failed to persist enriched metadata:', err);
  }
}

/**
 * Fetch live metadata + (re)cache the thumbnail to S3 if available, falling
 * back to the dev proxy. The same control flow applies to Instagram and
 * TikTok — only the platform-specific helpers passed in `cfg` differ.
 *
 * Resilience contract: once we have our own cached thumbnail for a row, the
 * UI must keep rendering it regardless of what Instagram/TikTok does. We
 * never null out a cached thumbnail because of a transient error or a
 * `gone` heuristic miss — those signals can flap when IG rate-limits us or
 * serves a login wall.
 */
async function enrichRow(row: Row, cfg: EnrichConfig): Promise<BetaLinkResult | null> {
  const haveCachedThumbnail = isOurS3Url(row.thumbnail);

  // Short-circuit: once we've cached the thumbnail we have everything we
  // need to render the slider — the live fetch would only refresh the
  // username, which is presentational. Skipping the fetch avoids an
  // open-ended refetch loop for rows that get stuck on `gone` (false
  // positives during IG login-wall responses) and rows whose meta lookup
  // never returns a username, since `gone` and `transient_error` carry no
  // username and `persistEnriched` would have nothing to write either.
  if (haveCachedThumbnail) {
    return {
      climbUuid: row.climbUuid,
      link: normalizeBetaVideoUrl(row.link),
      foreignUsername: row.foreignUsername,
      angle: row.angle,
      thumbnail: normalizeBetaThumbnailUrl(row.thumbnail),
      isListed: row.isListed,
      createdAt: row.createdAt,
      tickUuid: row.tickUuid,
      boardId: row.boardId,
    };
  }

  const meta = await cfg.fetchMeta(row.link);

  if (meta.status === 'gone') {
    // No cached thumbnail to fall back on — drop the row.
    return null;
  }

  if (meta.status === 'transient_error') {
    // No cached thumbnail; passthroughResult will return thumbnail: null but
    // keeps the row visible in the slider with whatever metadata we have.
    return passthroughResult(row);
  }

  // haveCachedThumbnail is necessarily false past the short-circuit above —
  // we only reach this branch on a fresh row whose meta lookup returned ok.
  const cacheId = cfg.getCacheId(row.link);
  let thumbnail: string | null = null;
  let persistedThumbnail: string | null = null;

  if (isS3Configured() && cacheId) {
    thumbnail = await cfg.cacheThumbnail(cacheId, meta.thumbnail);
    persistedThumbnail = thumbnail;
  } else if (!isS3Configured()) {
    thumbnail = getDevProxyThumbnailUrl(meta.thumbnail);
  }

  const newUsername = row.foreignUsername ?? meta.username;
  await persistEnriched(row, persistedThumbnail, newUsername);

  return {
    climbUuid: row.climbUuid,
    link: normalizeBetaVideoUrl(row.link),
    foreignUsername: newUsername,
    angle: row.angle,
    thumbnail,
    isListed: row.isListed,
    createdAt: row.createdAt,
    tickUuid: row.tickUuid,
    boardId: row.boardId,
  };
}

/**
 * Tiny semaphore so a climb with 50+ beta links doesn't fan out 50+
 * concurrent outbound HTTP fetches. The TTL caches in instagram-meta /
 * tiktok-meta absorb most of the pressure once the cache is warm; this
 * just keeps cold-cache batches from saturating the socket pool.
 */
function makeLimiter(concurrency: number): <T>(task: () => Promise<T>) => Promise<T> {
  let active = 0;
  const queue: Array<() => void> = [];

  const next = (): void => {
    if (active >= concurrency) {
      return;
    }
    const release = queue.shift();
    if (release) {
      active++;
      release();
    }
  };

  return async <T>(task: () => Promise<T>): Promise<T> => {
    await new Promise<void>((resolve) => {
      queue.push(resolve);
      next();
    });
    try {
      return await task();
    } finally {
      active--;
      next();
    }
  };
}

/**
 * A beta link follows its author; the board it was filmed on is named only to
 * people who may see that board, and to the beta's author. One query per page.
 */
async function withVisibleBetaBoards<T extends { boardId: number | null }>(
  items: readonly T[],
  viewerId: string | null | undefined,
  authorOf: (item: T) => string | null = () => null,
): Promise<T[]> {
  const visible = await visibleBoardIdentityIds(
    items.map((item) => item.boardId),
    viewerId,
  );
  return items.map((item) => {
    if (item.boardId == null || visible.has(item.boardId) || (!!viewerId && authorOf(item) === viewerId)) {
      return item;
    }
    return {
      ...item,
      boardId: null,
    };
  });
}

async function enrichRowSafe(row: Row): Promise<BetaLinkResult | null> {
  if (isKayaClimbUrl(row.link)) {
    return null;
  }
  if (isInstagramUrl(row.link)) {
    return enrichRow(row, INSTAGRAM_ENRICH);
  }
  if (isTikTokUrl(row.link)) {
    return enrichRow(row, TIKTOK_ENRICH);
  }
  // Unknown platform: serve only an already-cached thumbnail (don't hot-link
  // an arbitrary URL).
  return passthroughResult(row);
}

// snake_case shape returned by the raw SQL CTE; we cache the row set in this
// form so the cache contents survive any future camelCase refactor on the
// resolver result type.
type CachedRecentBetaLinkRow = {
  board_type: string;
  climb_uuid: string;
  link: string;
  foreign_username: string | null;
  angle: number | null;
  thumbnail: string | null;
  is_listed: boolean | null;
  created_at: string | null;
  tick_uuid: string | null;
  board_id: number | string | null;
  created_by_user_id: string | null;
  climb_name: string | null;
  layout_id: number | null;
};

type RecentBetaLinksScope = {
  boardType: string | null;
  layoutId: number | null;
};

function recentBetaLinksScopeKey(scope: RecentBetaLinksScope): string {
  if (!scope.boardType) {
    return 'global';
  }
  const boardType = encodeURIComponent(scope.boardType);
  if (scope.layoutId === null) {
    return `board:${boardType}`;
  }
  return `board:${boardType}:layout:${scope.layoutId}`;
}

function recentBetaLinksCacheKey(scopeKey: string, generation: string): string {
  return `${RECENT_BETA_LINKS_REDIS_KEY_PREFIX}:${scopeKey}:v${generation}`;
}

/**
 * Run the actual CTE that powers the home strip. Scope predicates must be
 * inside the CTE, before the per-user ranking and total limit.
 */
async function runRecentBetaLinksQuery(
  scope: RecentBetaLinksScope,
  viewerId?: string | null,
): Promise<CachedRecentBetaLinkRow[]> {
  const result = await db.execute<CachedRecentBetaLinkRow>(sql`
    WITH scoped AS (
      SELECT
        bl.board_type,
        bl.climb_uuid,
        bl.link,
        bl.foreign_username,
        bl.angle,
        bl.thumbnail,
        bl.is_listed,
        bl.created_at,
        bl.tick_uuid,
        bl.board_id,
        bl.created_by_user_id,
        bc.name AS climb_name,
        bc.layout_id AS layout_id
      FROM ${dbSchema.boardBetaLinks} bl
      LEFT JOIN ${dbSchema.boardClimbs} bc
        ON bc.board_type = bl.board_type AND bc.uuid = bl.climb_uuid
      WHERE bl.is_listed = true
        AND ${betaPrivacyCondition(viewerId, alias(dbSchema.boardBetaLinks, 'bl'))}
        AND bl.thumbnail IS NOT NULL
        AND bl.thumbnail LIKE ${`${STATIC_THUMBNAIL_PREFIX}%`}
        ${scope.boardType ? sql`AND bl.board_type = ${scope.boardType}` : sql``}
        ${scope.layoutId !== null ? sql`AND bc.layout_id = ${scope.layoutId}` : sql``}
    ), ranked AS (
      SELECT
        scoped.*,
        ROW_NUMBER() OVER (
          PARTITION BY scoped.foreign_username
          ORDER BY scoped.created_at DESC
        ) AS user_rank
      FROM scoped
    )
    SELECT board_type, climb_uuid, link, foreign_username, angle, thumbnail, is_listed, created_at, tick_uuid, board_id, created_by_user_id, climb_name, layout_id
    FROM ranked
    WHERE foreign_username IS NULL OR user_rank <= ${HOME_PER_USER_CAP}
    ORDER BY created_at DESC
    LIMIT ${RECENT_BETA_LINKS_CACHE_SIZE}
  `);
  return rowsFromResult<CachedRecentBetaLinkRow>(result);
}

/**
 * Redis-cached read for the home strip. Falls through to the CTE on miss
 * and writes the result back. On Redis unavailable, runs the CTE inline
 * (with a per-process single-flight so concurrent misses share one CTE).
 */
/**
 * Calls with the same canonical scope join one in-flight CTE; different board
 * or layout scopes execute independently. The generation is part of the key
 * so a caller after an invalidation never joins a pre-write read.
 */
const RECENT_BETA_LINKS_FLIGHT_KEY_PREFIX = 'recent-beta-links';

/**
 * Redis-less fallback. Never read or written
 * when a shared cache is available, so production behaviour is unchanged.
 */
const localFallbackRows = new Map<string, { rows: CachedRecentBetaLinkRow[]; expiresAt: number }>();

/**
 * Bumped on every invalidation. A CTE that was already running when a climber
 * posted a link holds a pre-write snapshot, and without this it would repopulate
 * the fallback *after* the drop and hide the new link for the full 10 minutes.
 * A flight captures the counter before it starts and declines to cache its
 * result if the number moved underneath it.
 */
let fallbackGeneration = 0;

/**
 * The Redis-less twin of deleting RECENT_BETA_LINKS_REDIS_KEY. Called by
 * `invalidateRecentBetaLinksCache`, and by tests so one case cannot answer the
 * next from the previous one's fixture.
 */
export function dropRecentBetaLinksFallback(): void {
  localFallbackRows.clear();
  fallbackGeneration += 1;
}

async function getRedisGeneration(): Promise<string> {
  const { publisher } = redisClientManager.getClients();
  return (await publisher.get(RECENT_BETA_LINKS_REDIS_GENERATION_KEY)) ?? '0';
}

async function getCachedRecentBetaLinks(scope: RecentBetaLinksScope): Promise<CachedRecentBetaLinkRow[]> {
  const scopeKey = recentBetaLinksScopeKey(scope);
  const localGeneration = fallbackGeneration;
  let redisGeneration: string | null = null;
  if (redisClientManager.isRedisConnected()) {
    try {
      redisGeneration = await getRedisGeneration();
      const { publisher } = redisClientManager.getClients();
      const cached = await publisher.get(recentBetaLinksCacheKey(scopeKey, redisGeneration));
      if (cached) {
        return JSON.parse(cached) as CachedRecentBetaLinkRow[];
      }
    } catch (err) {
      logger.error('[RecentBetaLinks] Redis read failed:', err);
    }
  } else {
    const fallback = localFallbackRows.get(scopeKey);
    if (fallback && fallback.expiresAt > Date.now()) {
      return fallback.rows;
    }
  }

  // Same pool-exhaustion hazard as popularBoardConfigs (#4463): the other half
  // of the home page's cold read. One in-flight copy per process, joined by
  // every concurrent caller.
  return refreshRecentBetaLinks(scope, redisGeneration, localGeneration);
}

/**
 * Run the CTE for one scope and overwrite its cached copy, single-flighted.
 * Shared by the read-through miss above and the deploy warm-up, which calls it
 * directly so it recomputes without first emptying the key readers are using.
 */
function refreshRecentBetaLinks(
  scope: RecentBetaLinksScope,
  redisGeneration: string | null,
  localGeneration: number,
): Promise<CachedRecentBetaLinkRow[]> {
  const scopeKey = recentBetaLinksScopeKey(scope);
  const generation = redisGeneration ?? String(localGeneration);
  return singleFlight(`${RECENT_BETA_LINKS_FLIGHT_KEY_PREFIX}:${scopeKey}:v${generation}`, async () => {
    const rows = await runRecentBetaLinksQuery(scope);

    if (redisClientManager.isRedisConnected()) {
      try {
        const { publisher } = redisClientManager.getClients();
        await publisher.set(
          recentBetaLinksCacheKey(scopeKey, redisGeneration ?? '0'),
          JSON.stringify(rows),
          'EX',
          RECENT_BETA_LINKS_REDIS_TTL_SECONDS,
        );
      } catch (err) {
        logger.error('[RecentBetaLinks] Redis write failed:', err);
      }
    } else if (fallbackGeneration === localGeneration) {
      localFallbackRows.set(scopeKey, { rows, expiresAt: Date.now() + REDISLESS_FALLBACK_TTL_MS });
    }
    return rows;
  });
}

/**
 * Refresh the recent-beta-links Redis cache on server startup.
 * A distributed Redis lock ensures only
 * one node across the cluster runs the underlying query, and it overwrites the
 * key rather than emptying it first, so readers keep the previous copy until
 * the new one lands.
 */
export async function warmRecentBetaLinksCache(): Promise<void> {
  // No Redis means there's no cache to warm — running the CTE here would
  // just discard the result. Skip the work and the log so dev/test logs
  // stay honest.
  if (!redisClientManager.isRedisConnected()) {
    return;
  }

  let generation: string;
  try {
    const { publisher } = redisClientManager.getClients();
    const lockAcquired = await publisher.set(
      RECENT_BETA_LINKS_REDIS_LOCK_KEY,
      '1',
      'EX',
      RECENT_BETA_LINKS_REDIS_LOCK_TTL_SECONDS,
      'NX',
    );
    if (!lockAcquired) {
      logger.info('[RecentBetaLinks] Another node is refreshing the cache, skipping');
      return;
    }
    // Winning node: refresh the global scope IN PLACE. Deleting it first would
    // make every home-page read wait on the CTE for as long as it runs; the
    // SET in refreshRecentBetaLinks overwrites the key instead. Scoped mobile
    // reads warm on demand.
    generation = await getRedisGeneration();
  } catch (err) {
    logger.error('[RecentBetaLinks] Redis lock failed:', err);
    return;
  }

  logger.info('[RecentBetaLinks] Refreshing cache...');
  try {
    const rows = await refreshRecentBetaLinks({ boardType: null, layoutId: null }, generation, fallbackGeneration);
    logger.info(`[RecentBetaLinks] Cache warmed with ${rows.length} rows`);
  } catch (err) {
    logger.error('[RecentBetaLinks] Cache warm-up failed:', err);
  }
}

/**
 * Bust the cache after a write so newly-added beta links surface on the
 * next read (instead of waiting up to the TTL). Best-effort: never throws,
 * never blocks the calling mutation.
 */
export async function invalidateRecentBetaLinksCache(): Promise<void> {
  // Drop the Redis-less copy too, or a dev/CI server would serve the pre-save
  // strip for up to REDISLESS_FALLBACK_TTL_MS after a new link lands.
  dropRecentBetaLinksFallback();
  if (!redisClientManager.isRedisConnected()) {
    return;
  }
  try {
    const { publisher } = redisClientManager.getClients();
    // A generation in every scope key makes invalidation atomic for global,
    // board, and board-layout caches without scanning Redis for matching keys.
    await publisher.incr(RECENT_BETA_LINKS_REDIS_GENERATION_KEY);
  } catch (err) {
    logger.error('[RecentBetaLinks] Redis invalidation failed:', err);
  }
}

/** Public marketing reads never enrich media or write metadata during rendering. */
export async function getStoredPublicBetaLinks(boardType: string, climbUuid: string) {
  if (isSprayBoardType(boardType)) {
    return { links: [], hasMore: false };
  }
  const rows = await db
    .select()
    .from(dbSchema.boardBetaLinks)
    .where(
      and(
        eq(dbSchema.boardBetaLinks.boardType, boardType),
        eq(dbSchema.boardBetaLinks.climbUuid, climbUuid),
        betaPrivacyCondition(undefined),
      ),
    )
    .orderBy(desc(dbSchema.boardBetaLinks.createdAt), dbSchema.boardBetaLinks.link)
    .limit(51);
  const visibleRows = await withVisibleBetaBoards(rows, undefined);
  const links = visibleRows.filter((row) => !isKayaClimbUrl(row.link)).map(passthroughResult);
  return { links: links.slice(0, 50), hasMore: rows.length === 51 };
}

export const betaLinkQueries = {
  betaLinks: async (
    _: unknown,
    { boardType, climbUuid }: { boardType: string; climbUuid: string },
    ctx?: ConnectionContext,
  ): Promise<BetaLinkResult[]> => {
    // Keyed on the climb uuid alone, and unauthenticated — so holding the uuid
    // was the whole of the claim. On a spray wall the WALL decides, and the
    // answer for a wall the caller cannot see is the empty list, never an error.
    // Short-circuited on the board type so the eight catalogue boards pay
    // nothing, not even the round trip.
    if (
      isSprayBoardType(boardType) &&
      !(await sprayClimbUuidIsReadable(climbUuid, ctx?.isAuthenticated ? (ctx.userId ?? null) : null))
    ) {
      return [];
    }

    const rows = await db
      .select()
      .from(dbSchema.boardBetaLinks)
      .where(
        and(
          eq(dbSchema.boardBetaLinks.boardType, boardType),
          eq(dbSchema.boardBetaLinks.climbUuid, climbUuid),
          betaPrivacyCondition(ctx?.userId),
        ),
      );

    const limit = makeLimiter(ENRICH_CONCURRENCY);
    const visibleRows = await withVisibleBetaBoards(rows, ctx?.userId, (row) => row.createdByUserId);
    const enriched = await Promise.all(visibleRows.map((row) => limit(() => enrichRowSafe(row))));

    return enriched.filter((r): r is BetaLinkResult => r !== null);
  },

  // Live, unsaved preview of a shared Instagram/TikTok URL for the mobile share
  // flow. Returns the thumbnail/caption so the client can show the post and
  // auto-match the climb from the caption before attaching. Best-effort: a
  // private/unavailable post (or a non-IG/TikTok URL) yields null fields rather
  // than an error, so the user can still attach manually. Auth + the same 30/min
  // limit as beta-link writes guard the outbound IG/TikTok fetch. Thumbnail is
  // the platform CDN URL (not S3-cached) — it's a throwaway preview, not yet a
  // persisted beta link. Caption is Instagram-only for now.
  betaLinkPreview: async (
    _: unknown,
    { link }: { link: string },
    ctx: ConnectionContext,
  ): Promise<BetaLinkPreviewResult> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 30, 'beta-link-preview');

    // Strip Instagram share-attribution params so the preview echoes the same
    // clean URL we'd store, and the meta fetch keys off the canonical form.
    const normalizedLink = normalizeBetaVideoUrl(link);
    const preview: BetaLinkPreviewResult = {
      link: normalizedLink,
      thumbnail: null,
      username: null,
      caption: null,
    };

    if (isInstagramUrl(normalizedLink)) {
      const meta = await fetchInstagramMeta(normalizedLink);
      if (meta.status === 'ok') {
        preview.thumbnail = meta.thumbnail;
        preview.username = meta.username;
        preview.caption = meta.caption;
      }
      return preview;
    }

    if (isTikTokUrl(normalizedLink)) {
      const meta = await fetchTikTokMeta(normalizedLink);
      if (meta.status === 'ok') {
        preview.thumbnail = meta.thumbnail;
        preview.username = meta.username;
      }
      return preview;
    }

    return preview;
  },

  // Powers the home-screen "Fresh beta" slider. We deliberately read only
  // pre-cached rows here — fanning out the live IG/TikTok enrichment in
  // `betaLinks` across the whole table is the failure mode this resolver
  // exists to avoid.
  //
  // Window function caps rows per `foreign_username` at HOME_PER_USER_CAP so
  // a single climber's burst upload can't dominate the strip. Rows with a
  // NULL foreign_username are uncapped (per product direction — the dedup
  // problem is the known-handle case).
  //
  // Wrapped in a Redis cache (see `getCachedRecentBetaLinks` below) because
  // the underlying CTE was slow enough in production to starve the DB
  // connection pool. The cache holds the top-N rows for the requested scope;
  // the resolver only slices by `limit` after that scoped query completes.
  recentBetaLinks: async (
    _: unknown,
    { limit, boardType, layoutId }: { limit?: number | null; boardType?: string | null; layoutId?: number | null },
    ctx: ConnectionContext,
  ): Promise<RecentBetaLinkResult[]> => {
    const cappedLimit = Math.min(Math.max(limit ?? RECENT_BETA_LINKS_DEFAULT_LIMIT, 1), RECENT_BETA_LINKS_MAX_LIMIT);
    if (layoutId !== null && layoutId !== undefined && !boardType) {
      throw new GraphQLError('layoutId requires boardType', { extensions: { code: 'BAD_USER_INPUT' } });
    }

    // The rows carry `bc.name`, so a scope on a private spray wall would leak its
    // climb names to anyone who guessed the layout id. The cache below is keyed on
    // the scope with no viewer in it, so the check has to come first.
    //
    // A spray scope with NO layoutId is refused outright: the query would then span
    // every wall in the database and there is no single wall whose visibility could
    // permit that.
    if (isSprayBoardType(boardType) && !(await sprayLayoutIsReadable(boardType, layoutId, ctx?.userId))) {
      return [];
    }

    const scope: RecentBetaLinksScope = { boardType: boardType ?? null, layoutId: layoutId ?? null };

    // Shared snapshots are candidates only. Reauthorize against current rows on
    // every response; a privacy change must take effect before cache expiry.
    const candidates = await getCachedRecentBetaLinks(scope);
    const visible = candidates.length
      ? await db
          .select({
            boardType: dbSchema.boardBetaLinks.boardType,
            climbUuid: dbSchema.boardBetaLinks.climbUuid,
            link: dbSchema.boardBetaLinks.link,
          })
          .from(dbSchema.boardBetaLinks)
          .where(
            and(
              or(
                ...candidates.map((candidate) =>
                  and(
                    eq(dbSchema.boardBetaLinks.boardType, candidate.board_type),
                    eq(dbSchema.boardBetaLinks.climbUuid, candidate.climb_uuid),
                    eq(dbSchema.boardBetaLinks.link, candidate.link),
                  ),
                ),
              ),
              eq(dbSchema.boardBetaLinks.isListed, true),
              isNotNull(dbSchema.boardBetaLinks.thumbnail),
              like(dbSchema.boardBetaLinks.thumbnail, `${STATIC_THUMBNAIL_PREFIX}%`),
              betaPrivacyCondition(ctx?.userId),
            ),
          )
      : [];
    const allowed = new Set(visible.map((row) => JSON.stringify([row.boardType, row.climbUuid, row.link])));
    const authorized = candidates.filter((row) =>
      allowed.has(JSON.stringify([row.board_type, row.climb_uuid, row.link])),
    );
    // Refill before limiting; hidden items must not crowd visible items out.
    const cached =
      authorized.length < Math.min(candidates.length, cappedLimit) || ctx?.userId
        ? await runRecentBetaLinksQuery(scope, ctx?.userId)
        : authorized;

    const authorsByLink = new Map<BetaLinkResult, string | null>();
    const filtered: RecentBetaLinkResult[] = [];
    for (const r of cached) {
      if (isKayaClimbUrl(r.link)) {
        continue;
      }
      // The CTE filters `thumbnail LIKE '/static/beta-link-thumbnails/%'`,
      // so every cached row's thumbnail is already on our static prefix —
      // no isOurS3Url() re-check needed in this path.
      filtered.push({
        betaLink: {
          climbUuid: r.climb_uuid,
          link: normalizeBetaVideoUrl(r.link),
          foreignUsername: r.foreign_username,
          angle: r.angle,
          thumbnail: r.thumbnail,
          isListed: r.is_listed,
          createdAt: r.created_at,
          tickUuid: r.tick_uuid ?? null,
          boardId: r.board_id == null ? null : Number(r.board_id),
        },
        climbName: r.climb_name,
        boardType: r.board_type,
        layoutId: r.layout_id ?? null,
      });
      authorsByLink.set(filtered[filtered.length - 1].betaLink, r.created_by_user_id);
      if (filtered.length >= cappedLimit) {
        break;
      }
    }
    const betaLinks = await withVisibleBetaBoards(
      filtered.map((item) => item.betaLink),
      ctx?.userId,
      (item) => authorsByLink.get(item) ?? null,
    );
    return filtered.map((item, index) => ({ ...item, betaLink: betaLinks[index] }));
  },

  // Powers the profile-page "Their beta" slider. Returns videos this user
  // either added (created_by_user_id match) OR posted under the IG handle
  // parsed from their userProfiles.instagramUrl. The OR semantics also
  // surface videos someone else uploaded that point at this user's IG —
  // intentional. Pre-cached thumbnails only; no live enrichment.
  //
  // Account and item audiences apply before resolving links to this profile,
  // including externally imported links matched through its Instagram handle.
  userBetaLinks: async (
    _: unknown,
    { userId, limit, offset }: { userId: string; limit?: number | null; offset?: number | null },
    ctx: ConnectionContext,
  ): Promise<RecentBetaLinkResult[]> => {
    if (!(await canViewUserActivity(ctx?.userId, userId))) {
      return [];
    }
    const cappedLimit = Math.min(Math.max(limit ?? USER_BETA_LINKS_DEFAULT_LIMIT, 1), USER_BETA_LINKS_MAX_LIMIT);
    // Offset paging: the client advances by `limit` per page and infers
    // hasMore from a full page coming back. The post-fetch KayaClimb filter
    // below can shrink a page below `limit`, which the client reads as the
    // end — acceptable since KayaClimb rows are rare and being phased out.
    const safeOffset = Math.max(offset ?? 0, 0);

    // Look up the user's IG handle from their profile, if set. Independent
    // query so we don't pay the cost of a second join when no profile row
    // exists.
    const profileRows = await db
      .select({ instagramUrl: dbSchema.userProfiles.instagramUrl })
      .from(dbSchema.userProfiles)
      .where(eq(dbSchema.userProfiles.userId, userId))
      .limit(1);
    const igHandle = extractInstagramHandle(profileRows[0]?.instagramUrl ?? null);

    const rows = await db
      .select({
        betaLink: dbSchema.boardBetaLinks,
        climbName: dbSchema.boardClimbs.name,
        layoutId: dbSchema.boardClimbs.layoutId,
      })
      .from(dbSchema.boardBetaLinks)
      .leftJoin(
        dbSchema.boardClimbs,
        and(
          eq(dbSchema.boardBetaLinks.boardType, dbSchema.boardClimbs.boardType),
          eq(dbSchema.boardBetaLinks.climbUuid, dbSchema.boardClimbs.uuid),
          // This resolver is documented as intentionally public, including for
          // unauthenticated callers, and returns the climb's NAME. Gated in the ON
          // rather than the WHERE so the beta link itself still lists — only the
          // private wall's climb name goes null.
          sprayClimbVisibilityCondition(
            { boardType: dbSchema.boardClimbs.boardType, layoutId: dbSchema.boardClimbs.layoutId },
            ctx?.userId,
          ),
        ),
      )
      .where(
        and(
          betaPrivacyCondition(ctx?.userId),
          eq(dbSchema.boardBetaLinks.isListed, true),
          isNotNull(dbSchema.boardBetaLinks.thumbnail),
          like(dbSchema.boardBetaLinks.thumbnail, `${STATIC_THUMBNAIL_PREFIX}%`),
          igHandle
            ? or(
                eq(dbSchema.boardBetaLinks.createdByUserId, userId),
                eq(dbSchema.boardBetaLinks.foreignUsername, igHandle),
              )
            : eq(dbSchema.boardBetaLinks.createdByUserId, userId),
        ),
      )
      // createdAt is not unique, so offset paging needs a deterministic
      // tie-breaker — without one, rows sharing a createdAt around a page
      // boundary can reorder between requests and the shelf would duplicate or
      // skip videos. The PK (boardType, climbUuid, link) makes the order total.
      .orderBy(
        desc(dbSchema.boardBetaLinks.createdAt),
        desc(dbSchema.boardBetaLinks.boardType),
        desc(dbSchema.boardBetaLinks.climbUuid),
        desc(dbSchema.boardBetaLinks.link),
      )
      .offset(safeOffset)
      .limit(cappedLimit);

    const listed = rows.filter((r) => !isKayaClimbUrl(r.betaLink.link));
    const betaLinks = await withVisibleBetaBoards(
      listed.map((r) => r.betaLink),
      ctx?.userId,
      (betaLink) => betaLink.createdByUserId,
    );
    return listed.map((r, index) => ({
      betaLink: passthroughResult(betaLinks[index]),
      climbName: r.climbName,
      boardType: r.betaLink.boardType,
      layoutId: r.layoutId ?? null,
    }));
  },
};
