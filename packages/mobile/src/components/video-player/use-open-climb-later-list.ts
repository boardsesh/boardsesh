import { useCallback } from 'react';
import { useNavigationContainerRef, useRouter } from 'expo-router';
import { resolveAppStackState } from '../../lib/phone-split-player';
import { smartPlaylistHref } from '../../lib/smart-playlists';
import type { usePlayerDismissAndWait } from '../create-climb/use-player-dismiss-and-wait';
import { usePushAfterPlayerDismiss } from '../play-drawer/use-push-after-player-dismiss';
import type { VideoToWatch } from './open-video';

const LIST = smartPlaylistHref('CLIMB_LATER', 'video');
/** With Discover's first page under it, for Back. */
const OVER_DISCOVER = { withAnchor: true };

/**
 * Leaves the video for the Climb later list. The video goes first, then the climb's own player where that is
 * under it: the list opens in a tab, and both of them cover the tabs.
 */
export function useOpenClimbLaterList(
  dismiss: ReturnType<typeof usePlayerDismissAndWait>,
  leaveClimb: VideoToWatch['leaveClimb'],
): () => void {
  const router = useRouter();
  const navigationRef = useNavigationContainerRef();
  const leaveVideo = usePushAfterPlayerDismiss(dismiss, 'video-climb-later-list');
  return useCallback(() => {
    const open = () => {
      const appStack = navigationRef.isReady() ? resolveAppStackState(navigationRef.getRootState()) : null;
      if (appStack?.routes[appStack.index]?.name === '(tabs)') {
        router.push(LIST, OVER_DISCOVER);
      } else {
        // From a page that lies over the tabs, like a profile, a push would put a second set of tabs on it.
        router.dismissTo(LIST, OVER_DISCOVER);
      }
    };
    leaveVideo(leaveClimb ? () => leaveClimb(open) : open);
  }, [router, navigationRef, leaveVideo, leaveClimb]);
}
