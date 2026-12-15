import { createHash } from 'crypto';
import type { HoldStat } from '@boardsesh/shared-schema';
import { logger } from '../../../utils/logger';
import { redisClientManager } from '../../../redis/client';

const HOLD_HEATMAP_CACHE_PREFIX = 'boardsesh:hold-heatmap:v2:';
const HOLD_HEATMAP_CACHE_TTL_SECONDS = 5 * 60;
/** Search fields that order or page a list and cannot change a whole-set aggregate. */
const HOLD_HEATMAP_IGNORED_FIELDS = new Set(['page', 'pageSize', 'sortBy', 'sortOrder', 'sortSeed']);

/**
 * One cache entry per filter set. The input is hashed rather than spelled out
 * because a search carries a free-form holdsFilter; sorting/paging fields are
 * dropped so the list's scroll position does not split the cache. A search with
 * user-specific filters is keyed by the caller too.
 */
export function holdHeatmapCacheKey(
  input: Readonly<Record<string, unknown>> & { boardName: string },
  userId: string | undefined,
): string {
  const relevant = Object.entries(input)
    .filter(([field, value]) => !HOLD_HEATMAP_IGNORED_FIELDS.has(field) && value !== undefined && value !== null)
    .sort(([left], [right]) => {
      if (left < right) {
        return -1;
      } else {
        if (left > right) {
          return 1;
        } else {
          return 0;
        }
      }
    });
  const digest = createHash('sha1')
    .update(JSON.stringify(relevant))
    .update(userId ?? '')
    .digest('hex');
  return `${HOLD_HEATMAP_CACHE_PREFIX}${input.boardName}:${digest}`;
}

export async function getCachedHoldHeatmap(cacheKey: string): Promise<HoldStat[] | null> {
  if (!redisClientManager.isRedisConnected()) {
    return null;
  }
  try {
    const cached = await redisClientManager.getClients().publisher.get(cacheKey);
    return cached === null ? null : (JSON.parse(cached) as HoldStat[]);
  } catch (error) {
    logger.warn('[hold-heatmap] cache read failed', { error });
    return null;
  }
}

export function cacheHoldHeatmap(cacheKey: string, stats: HoldStat[]): void {
  if (!redisClientManager.isRedisConnected()) {
    return;
  }
  try {
    redisClientManager
      .getClients()
      .publisher.set(cacheKey, JSON.stringify(stats), 'EX', HOLD_HEATMAP_CACHE_TTL_SECONDS)
      .catch((error: unknown) => logger.warn('[hold-heatmap] cache write failed', { error }));
  } catch (error) {
    logger.warn('[hold-heatmap] cache write initiation failed', { error });
  }
}
