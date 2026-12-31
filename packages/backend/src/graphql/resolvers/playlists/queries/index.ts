import { userPlaylists, allUserPlaylists } from './user-playlists';
import { playlist, playlistsForClimb, playlistsForClimbs } from './playlist-detail';
import { playlistClimbs } from './playlist-climbs';
import { playlistSetters } from './playlist-setters';
import { discoverPlaylists, playlistCreators } from './discover';
import { searchPlaylists } from './search';
import { playlistScopeCounts } from './scope-counts';
import { myPinnedPlaylists } from './pinned';
import { userPublicPlaylists } from './user-public-playlists';
import { smartPlaylist, mySmartPlaylistCounts } from './smart-playlists';
import { newBenchmarksForMe } from './new-benchmarks';
import { weekOnBoard } from './week-on-board';

export const playlistQueries = {
  userPlaylists,
  allUserPlaylists,
  playlist,
  playlistsForClimb,
  playlistsForClimbs,
  playlistClimbs,
  playlistSetters,
  discoverPlaylists,
  playlistCreators,
  searchPlaylists,
  playlistScopeCounts,
  myPinnedPlaylists,
  userPublicPlaylists,
  smartPlaylist,
  mySmartPlaylistCounts,
  newBenchmarksForMe,
  weekOnBoard,
};
