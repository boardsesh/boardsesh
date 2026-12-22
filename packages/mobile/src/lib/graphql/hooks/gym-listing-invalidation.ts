import type { QueryClient } from '@tanstack/react-query';

/**
 * Refresh every read that shows a gym's own listing after it changes (name,
 * address, visibility, logo): the gym itself by uuid and by slug, the gym
 * finder's nearby gyms and boards, the board lists whose rows carry the gym's
 * name, and My gyms. Resolves once the queries on screen have refetched.
 */
export async function invalidateGymListingQueries(queryClient: QueryClient, gymUuid: string): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: ['gym', gymUuid] }),
    queryClient.invalidateQueries({ queryKey: ['gymBySlug'] }),
    queryClient.invalidateQueries({ queryKey: ['nearbyGyms'] }),
    queryClient.invalidateQueries({ queryKey: ['nearbyBoards'] }),
    queryClient.invalidateQueries({ queryKey: ['myBoards'] }),
    queryClient.invalidateQueries({ queryKey: ['myGyms'] }),
  ]);
}
