import { clearDownloadRequestAttribution } from '../offline/download-request-telemetry';
import { clearSprayWallArchives } from '../settings';
import { goneVideos } from './climb-videos/gone-videos';
import { logExtras } from './climb-videos/log-extras';
import { postFates } from './climb-videos/post-fates';
import { videoCommentCounts } from './climb-videos/video-comment-counts';
import { videoLikes } from './climb-videos/video-likes';
import { videoLogs } from './climb-videos/video-logs';
import { goneComments } from './comments/gone-comments';
import { forgetCrewRings } from './crew-rings-memory';
import { clearRecentPlaylistSearches } from './discover/playlist-search';
import { clearGymSearchRecents } from './gym-map/gym-search-recents';
import { clearHeaderProfile } from './header-profile-store';
import { hiddenImportCard } from './attempts/hidden-import-card';
import { forgetClimbTilesHeight } from './home-climb-tiles-memory';
import { forgetQuickTiles } from './home-quick-tiles-memory';
import { showFreshBetaByDefault } from './home-sections';
import { longTasks } from './long-tasks/registry';
import { forgetLastPlaylist } from './playlists/last-playlist-memory';
import { forgetProjectBetaSeen } from './project-beta-seen';
import { clearProfileSummaryCache } from './profile-summary/cache';
import { clearRememberedProfileSummary } from './profile-summary/choice-store';
import { forgetKeptAccess } from './video-post/kept-access';
import { clearPointsShelfMemory } from './profile-summary/points-shelf-memory';
import { videoWatches } from './video-watches/video-watches';

/**
 * The synchronous per-account caches `clearPersistedUserStores` (auth-provider)
 * drops at every confirmed account boundary: manual and forced sign-out,
 * expiry, remote sign-out, an authenticated identity change and a signed-out
 * cold start. Each is a plain delete that cannot fail the boundary.
 */
export function clearAccountScopedCaches(): void {
  // What the server last said about which walls are archived (the offline
  // loader's copy). Some of it is per account: who replaced a wall is only
  // shown to a viewer who may see the replacement.
  clearSprayWallArchives();
  clearDownloadRequestAttribution();
  // Discover's recent playlist searches (#8387) can be climbers' names; a
  // shared phone never shows the next climber what the last one looked up.
  clearRecentPlaylistSearches();
  // The gym map's recent searches: one can be your own home wall's name.
  clearGymSearchRecents();
  // The owner's Profile summary kept for opening offline (#8682).
  clearProfileSummaryCache();
  // Which Profile it drew last (`profile-summary`): flags are per account.
  clearRememberedProfileSummary();
  // The name and photo the header avatar opens with.
  clearHeaderProfile();
  // Whether this account may post videos: the next one is asked about itself.
  forgetKeptAccess();
  // Which videos this account deleted: the next one's lists are asked for anew.
  goneVideos.clear();
  // Whether the Points shelf had a standing last time: the points flag is per account.
  clearPointsShelfMemory();
  // Whose videos this account opened from the crew rings, and whether it had any rings.
  forgetCrewRings();
  // Which of Home's quick tiles this account had.
  forgetQuickTiles();
  // The playlist this account opened last: a private one's name must not greet the next climber.
  forgetLastPlaylist();
  // How tall this account's Climb and Session tiles were.
  forgetClimbTilesHeight();
  // Which videos this account watched and still had to send.
  videoWatches.forget();
  // Which of its projects' new videos this account opened from Home.
  forgetProjectBetaSeen();
  // Which log each video is on, for who could know that.
  videoLogs.clear();
  // Which videos this account liked.
  videoLikes.clear();
  // The videos, likes and comments on logs this account could read.
  logExtras.clear();
  // What the server said about the videos this account posted.
  postFates.clear();
  // Which comments this account reported, and how many are left on a video after that.
  goneComments.clear();
  videoCommentCounts.clear();
  // The long tasks this account had, with the failed and stopped ones it still had to look at.
  longTasks.forgetAccounts();
  // That this account hid the import card on Home.
  hiddenImportCard.forget();
  // Whether the server had a feed of videos for this account's board.
  showFreshBetaByDefault(false);
}
