import { useCallback, useMemo } from 'react';
import { router } from 'expo-router';
import { usePlayerDismissAndWait } from '../create-climb/use-player-dismiss-and-wait';
import { gymPageHref } from '../gym-page/gym-page-route';
import type { VideoToWatch } from './open-video';

type UseLeaveVideo = {
  leaveClimb: VideoToWatch['leaveClimb'];
  review: VideoToWatch['review'];
  climberId: string | undefined;
  /** Opens Your videos. Null for a video that is not on a log with more attempts. */
  openAttempts: (() => void) | null;
};

/** The ways out of the video: the player goes first, then the climb's own player where that is under it. */
export function useLeaveVideo({ leaveClimb, review, climberId, openAttempts }: UseLeaveVideo) {
  const dismiss = usePlayerDismissAndWait();
  /** The player goes first: whatever comes next is under it. */
  const leaveFor = useCallback(
    async (then: () => void) => {
      if ((await dismiss()).status === 'dismissed') {
        then();
      }
    },
    [dismiss],
  );
  const leave = useCallback(
    (then: () => void) => void leaveFor(() => (leaveClimb ? leaveClimb(then) : then())),
    [leaveFor, leaveClimb],
  );
  const openProfile = useMemo(
    () =>
      // Without a climb under it, it was opened from that profile.
      climberId && leaveClimb
        ? () => leave(() => router.push({ pathname: '/users/[userId]', params: { userId: climberId } }))
        : null,
    [climberId, leaveClimb, leave],
  );
  // An admin is in the middle of a queue of reports, and would lose their place in it.
  const openGym = (gym: { uuid: string; name: string } | null | undefined) => {
    if (!gym || review) {
      return null;
    }
    return { name: gym.name, onOpen: () => leave(() => router.push(gymPageHref(gym.uuid))) };
  };
  // Your videos lies on whatever the player lay on, as when a log opens it.
  const seeAttempts = useMemo(() => openAttempts && (() => void leaveFor(openAttempts)), [openAttempts, leaveFor]);
  return { dismiss, leave, openProfile, openGym, seeAttempts };
}
