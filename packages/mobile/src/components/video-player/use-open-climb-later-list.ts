import { useCallback } from 'react';
import { useGoToClimbLaterList } from '../../hooks/use-go-to-climb-later-list';
import type { usePlayerDismissAndWait } from '../create-climb/use-player-dismiss-and-wait';
import { usePushAfterPlayerDismiss } from '../play-drawer/use-push-after-player-dismiss';
import type { VideoToWatch } from './open-video';

/**
 * Leaves the video for the Climb later list. The video goes first, then the climb's own player where that is
 * under it: the list opens in a tab, and both of them cover the tabs.
 */
export function useOpenClimbLaterList(
  dismiss: ReturnType<typeof usePlayerDismissAndWait>,
  leaveClimb: VideoToWatch['leaveClimb'],
): () => void {
  const goToList = useGoToClimbLaterList();
  const leaveVideo = usePushAfterPlayerDismiss(dismiss, 'video-climb-later-list');
  return useCallback(() => {
    const open = () => goToList('video');
    leaveVideo(leaveClimb ? () => leaveClimb(open) : open);
  }, [goToList, leaveVideo, leaveClimb]);
}
