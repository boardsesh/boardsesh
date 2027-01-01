import { cachedUserClimbPercentile, cachedUserProfileStats } from '@/app/lib/graphql/server-cached-client';
import type {
  GetUserClimbPercentileQueryResponse,
  GetUserProfileStatsQueryResponse,
} from '@boardsesh/graphql/operations/ticks';

export type ProfileStatsData = {
  initialProfileStats: GetUserProfileStatsQueryResponse['userProfileStats'] | null;
  initialPercentile: GetUserClimbPercentileQueryResponse['userClimbPercentile'] | null;
};

// The page renders public totals before the browser loads scoped charts.
export async function fetchProfileStatsData(userId: string): Promise<ProfileStatsData> {
  const [initialProfileStats, initialPercentile] = await Promise.all([
    cachedUserProfileStats(userId),
    cachedUserClimbPercentile(userId),
  ]);

  return { initialProfileStats, initialPercentile };
}
