import type { QueryClient } from '@tanstack/react-query';
import { SMART_PLAYLIST_COUNTS_QUERY_KEY } from '@boardsesh/playlists-react';
import { MY_DRAFT_CLIMBS_QUERY_KEY } from '../my-climbs/my-climbs-drafts';

/**
 * The caches that list or count the climber's own drafts and authored climbs:
 * My climbs' drafts list, the smart-playlist counts (the draft count's key sits
 * under that prefix) and the created-climbs smart list.
 *
 * Refreshed after anything that changes which drafts exist: a save, a publish,
 * hiding a climb again, or deleting a draft.
 */
const MY_DRAFT_QUERY_KEYS: ReadonlyArray<readonly string[]> = [
  MY_DRAFT_CLIMBS_QUERY_KEY,
  [SMART_PLAYLIST_COUNTS_QUERY_KEY],
  ['smartPlaylist', 'CREATED_CLIMBS'],
];

/**
 * `background` is the creator's silent autosave, which runs every few seconds
 * while a climber paints. The drafts list is then only marked stale, not
 * fetched again: the creator's own My climbs shelf keeps that query mounted, so
 * a refetch on every autosave would reload a list nobody is looking at. The
 * shelf asks again when it opens or the editor regains focus, and My climbs ›
 * Drafts asks again on every focus.
 */
export function invalidateMyDraftQueries(queryClient: QueryClient, { background = false } = {}): void {
  for (const queryKey of MY_DRAFT_QUERY_KEYS) {
    const filters =
      background && queryKey === MY_DRAFT_CLIMBS_QUERY_KEY ? { queryKey, refetchType: 'none' as const } : { queryKey };
    void Promise.resolve(queryClient.invalidateQueries(filters)).catch(() => {});
  }
}
