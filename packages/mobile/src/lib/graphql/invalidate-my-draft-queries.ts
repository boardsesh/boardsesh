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

export function invalidateMyDraftQueries(queryClient: QueryClient): void {
  for (const queryKey of MY_DRAFT_QUERY_KEYS) {
    void Promise.resolve(queryClient.invalidateQueries({ queryKey })).catch(() => {});
  }
}
