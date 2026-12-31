import {
  cachedUserClimbPercentile,
  cachedUserProfileStats,
  serverUserProfileStats,
} from '@/app/lib/graphql/server-cached-client';
import type {
  GetUserClimbPercentileQueryResponse,
  GetUserProfileStatsQueryResponse,
} from '@boardsesh/graphql/operations/ticks';

export type ProfileStatsData = {
  initialProfileStats: GetUserProfileStatsQueryResponse['userProfileStats'] | null;
  initialPercentile: GetUserClimbPercentileQueryResponse['userClimbPercentile'] | null;
};

export type FetchProfileStatsOptions = {
  /**
   * Skip the SSR data cache. Used by /you so the dashboard reflects a
   * just-logged tick immediately instead of waiting on the unstable_cache TTL.
   */
  skipCache?: boolean;
};

/**
 * SSR includes totals and percentile only. The browser requests a scoped chart aggregate.
 * Shared between /you, /profile/[user_id], and /profile/[user_id]/statistics pages.
 */
export async function fetchProfileStatsData(
  userId: string,
  options: FetchProfileStatsOptions = {},
): Promise<ProfileStatsData> {
  const profileStatsFn = options.skipCache ? serverUserProfileStats : cachedUserProfileStats;
  const [initialProfileStats, initialPercentile] = await Promise.all([
    profileStatsFn(userId),
    cachedUserClimbPercentile(userId),
  ]);

  return { initialProfileStats, initialPercentile };
}
