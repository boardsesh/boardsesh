import type { QueryClient } from '@tanstack/react-query';

export function invalidateTickPlaylists(queryClient: QueryClient): void {
  // Beta attached to a tick changes missing-beta views; progress and rating
  // filters can also change membership in an ordinary playlist.
  void queryClient.invalidateQueries({ queryKey: ['playlistClimbs'] });
  void queryClient.invalidateQueries({ queryKey: ['playlistSetters'] });
  void queryClient.invalidateQueries({ queryKey: ['smartPlaylist'] });
  void queryClient.invalidateQueries({ queryKey: ['mySmartPlaylistCounts'] });
}
