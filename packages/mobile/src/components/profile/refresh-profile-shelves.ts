// Pull to refresh on the Profile: the shelves that own their queries move with
// the summary, so a send logged since shows in them too. Benchmarks counts that
// climber's benchmark sends. Points (#8409) is your own standing, the cache
// entry the shelf and the Your points screen share, so only your own Profile
// marks it stale.

import type { QueryClient } from '@tanstack/react-query';
import { PROFILE_BENCHMARKS_QUERY_KEY } from '../../lib/profile-benchmarks/use-profile-benchmarks';
import { contributionQueryKeys } from '../contributions/use-contribution-points';

export async function invalidateProfileShelves(
  queryClient: QueryClient,
  userId: string,
  isSelf: boolean,
): Promise<void> {
  const benchmarks = queryClient.invalidateQueries({ queryKey: [PROFILE_BENCHMARKS_QUERY_KEY, userId] });
  const standing = isSelf
    ? queryClient.invalidateQueries({ queryKey: contributionQueryKeys.standing(userId), exact: true })
    : undefined;
  await Promise.all([benchmarks, standing]);
}
