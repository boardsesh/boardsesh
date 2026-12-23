import type { QueryClient } from '@tanstack/react-query';
import { invalidateGymFinderQueries } from './directory-invalidation';

/** Reads that show a gym's listing among others, beside the gym finder's lists: by slug, nearby boards, board lists, My gyms. */
const LISTING_QUERY_KEYS = [['gymBySlug'], ['nearbyBoards'], ['myBoards'], ['myGyms']] as const;

/**
 * Refresh every read that shows a gym's own listing after it changes (name,
 * address, visibility, logo): the gym itself by uuid and by slug, every gym
 * finder list (rows, name matches, nearby gyms), nearby boards, the board lists
 * whose rows carry the gym's name, and My gyms.
 *
 * Resolves once the gym's own read (`['gym', uuid]`, which the edit screen and
 * the gym page show) has refetched. The rest refresh in the background, so a
 * caller's spinner never waits on the finder's lists. React Query swallows a
 * background refetch's failure here; the query keeps its error state.
 */
export function invalidateGymListingQueries(queryClient: QueryClient, gymUuid: string): Promise<void> {
  const gymRefetched = queryClient.invalidateQueries({ queryKey: ['gym', gymUuid] });
  invalidateGymFinderQueries(queryClient);
  for (const queryKey of LISTING_QUERY_KEYS) {
    void queryClient.invalidateQueries({ queryKey });
  }
  return gymRefetched;
}
