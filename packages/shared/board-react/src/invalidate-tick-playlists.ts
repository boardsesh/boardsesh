import type { QueryClient } from '@tanstack/react-query';
import type { SmartPlaylistType } from '@boardsesh/graphql/operations/playlists';

const tickPlaylists: readonly SmartPlaylistType[] = [
  'RECOMMENDED_AT_LEVEL',
  'RECOMMENDED_CROWD_FAVORITES',
  'RECOMMENDED_HIDDEN_GEMS',
  'RECOMMENDED_TRENDING',
  'RECOMMENDED_FRESH',
  'PROJECTS',
  // Its climbs stay when sent, but it can be filtered and sorted by the logbook (#6002).
  'CLIMB_LATER',
];

export function invalidateTickPlaylists(queryClient: QueryClient): void {
  for (const playlistType of tickPlaylists) {
    void queryClient.invalidateQueries({ queryKey: ['smartPlaylist', playlistType] });
  }
  void queryClient.invalidateQueries({ queryKey: ['mySmartPlaylistCounts'] });
  // Home's Trending and New on a board, which leave sent climbs out too.
  void queryClient.invalidateQueries({ queryKey: ['weekOnBoard'] });
}
