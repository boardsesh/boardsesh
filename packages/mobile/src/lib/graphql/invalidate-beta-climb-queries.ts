import type { QueryClient } from '@tanstack/react-query';

/** Beta contributes to search membership as well as the climb's video list. */
export function invalidateBetaClimbQueries(queryClient: QueryClient, boardType: string, climbUuid: string): void {
  void queryClient.invalidateQueries({ queryKey: ['betaLinks', boardType, climbUuid] });
  for (const queryRoot of [
    'searchClimbs',
    'infiniteSearchClimbs',
    'searchClimbsCount',
    'playlistClimbs',
    'smartPlaylist',
    'playlistSetters',
  ]) {
    void queryClient.invalidateQueries({ queryKey: [queryRoot] });
  }
}
