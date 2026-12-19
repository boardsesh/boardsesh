import 'server-only';
import { withClimbCacheInvalidation } from './climb-cache-state';
import { getClimbCacheTag, isClimbPurgeConfigured } from './climb-cache-tag';
import { purgeEdgeTags } from './cloudflare-tag-purge.server';
export { canPurgeEdgeCache as canPurgeClimbCache } from './cloudflare-tag-purge.server';

/** Always try real invalidations, even while admission is suspended after an error. */
export async function purgeClimbCache(climbUuid: string): Promise<boolean> {
  const tag = getClimbCacheTag(climbUuid);
  if (!tag) {
    // Legacy non-UUID identifiers never receive an edge tag.
    return true;
  }
  if (!isClimbPurgeConfigured()) {
    return process.env.CLOUDFLARE_CLIMB_ZONE_ID === undefined && process.env.CLOUDFLARE_CLIMB_PURGE_TOKEN === undefined;
  }
  return withClimbCacheInvalidation(() => purgeEdgeTags([tag]));
}
