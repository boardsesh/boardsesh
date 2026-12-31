import { useCallback, useMemo } from 'react';
import { useQueries, type UseQueryResult } from '@tanstack/react-query';
import {
  CLIMB_STATS_FOR_CLIMBS,
  type ClimbStatsForClimbEntry,
  type ClimbStatsForClimbsResponse,
} from '@boardsesh/graphql/operations/climb-stats-for-angles';
import { getHttpClient } from '../../lib/graphql/client';
import type { RecentBetaVideo } from '../../lib/graphql/hooks';
import { useAuth } from '../../providers/auth-provider';
import { climbsOfLinks, gradesOfLinks, type LinkGrades } from './link-grades';

const STALE_MS = 60 * 60 * 1000;

/**
 * The grades under Fresh beta's Instagram and TikTok cards. The links come without one, so this asks for all of the
 * shelf's climbs at once: one request for each board type, which is one while the shelf is on a board. Without an
 * answer a card has its name and no grade.
 */
export function useLinkGrades(links: readonly RecentBetaVideo[], enabled: boolean): LinkGrades {
  const { isAuthenticated } = useAuth();
  const climbs = useMemo(() => climbsOfLinks(links), [links]);
  const combine = useCallback(
    (answers: UseQueryResult<ClimbStatsForClimbEntry[]>[]): LinkGrades =>
      gradesOfLinks(links, new Map(climbs.map(([boardType], index) => [boardType, answers[index]?.data ?? []]))),
    [links, climbs],
  );
  return useQueries({
    queries: climbs.map(([boardName, climbUuids]) => ({
      queryKey: ['homeLinkGrades', boardName, climbUuids],
      enabled: enabled && isAuthenticated,
      staleTime: STALE_MS,
      retry: false,
      queryFn: async () => {
        const response = await getHttpClient().request<ClimbStatsForClimbsResponse>(CLIMB_STATS_FOR_CLIMBS, {
          boardName,
          climbUuids,
        });
        return response.climbStatsForClimbs;
      },
    })),
    combine,
  });
}
