// After a write to a gym or a board: the reads that list them.
//
// A leaf (query keys and a type only), so the writers outside the `hooks`
// barrel, such as the spray wizard and the setup-change writer, call it without
// pulling the HTTP client in. Not in the barrel, which is over the file-length
// cap and can't grow.

import type { QueryClient } from '@tanstack/react-query';
import { GYM_BOARDS_QUERY_KEY, GYM_FINDER_GYMS_QUERY_KEY, GYM_FINDER_NAME_MATCHES_QUERY_KEY } from '../query-keys';

/** `nearbyGyms` is the older proximity read the add-a-board gym step still uses. */
const GYM_LIST_QUERY_ROOTS = [GYM_FINDER_GYMS_QUERY_KEY, GYM_FINDER_NAME_MATCHES_QUERY_KEY, 'nearbyGyms'] as const;

/**
 * Refetch every gym list after a write that changes what one shows: a gym's
 * name, address, pin or listing, or the boards linked to it. Without this the
 * finder keeps the old rows, pins and suggestions for up to five minutes.
 */
export function invalidateGymFinderQueries(queryClient: QueryClient): void {
  for (const root of GYM_LIST_QUERY_ROOTS) {
    void queryClient.invalidateQueries({ queryKey: [root] });
  }
}

/**
 * Refetch the board itself, the climber's own boards, the board map and search,
 * every gym's board list, and the gym lists, whose board types and setups come
 * from the boards linked to each gym. For a write that changes how a board
 * lists: its visibility, gym, angle or setup.
 */
export function invalidateBoardListReads(queryClient: QueryClient, boardUuid: string): void {
  for (const queryKey of [
    ['board', boardUuid],
    ['myBoards'],
    ['nearbyBoards'],
    ['searchBoards'],
    GYM_BOARDS_QUERY_KEY,
  ]) {
    void queryClient.invalidateQueries({ queryKey });
  }
  invalidateGymFinderQueries(queryClient);
}
