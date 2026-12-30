import { memo, useCallback, useEffect, useRef } from 'react';
import { useIsFocused } from 'expo-router';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { track } from '../../lib/analytics';
import { markCrewRingOpened } from '../../lib/crew-rings-memory';
import { hapticLight } from '../../lib/haptics';
import { useOpenLiveSession } from '../live-sessions/use-open-live-session';
import { openVideo } from '../video-player/open-video';
import { CrewRingsRow } from './CrewRingsRow';
import { useCrewRings } from './use-crew-rings';
import { useRingsAfterWatching } from './use-rings-after-watching';

/** The player goes first, and there is no other one under it to close. */
const leaveClimb = (push: () => void) => push();

/** The climbers you follow who are on a wall now or have new videos. Mounts only while it is on Home. */
export const HomeCrewRingsSection = memo(function HomeCrewRingsSection() {
  const { viewerId, rings, isHoldingPlace, isSettled } = useCrewRings();
  const openLiveSession = useOpenLiveSession();
  const noteOpened = useRingsAfterWatching();
  const ringsRef = useRef(rings);
  ringsRef.current = rings;

  const isFocused = useIsFocused();
  const liveCount = rings.filter(({ kind }) => kind === 'live').length;
  const wasCounted = useRef(false);
  useEffect(() => {
    if (!isFocused) {
      wasCounted.current = false;
    } else if (isSettled && !wasCounted.current) {
      // Once per visit to Home.
      wasCounted.current = true;
      const state = liveCount > 0 ? 'loaded' : 'empty';
      track(SHARED_EVENTS.LiveSessionsShelfViewed, { surface: 'home_rail', count: liveCount, state });
    }
  }, [isFocused, isSettled, liveCount]);

  const handlePress = useCallback(
    (userId: string) => {
      const ring = ringsRef.current.find((each) => each.userId === userId);
      if (!ring) {
        return;
      }
      if (ring.kind === 'live') {
        openLiveSession(ring.session);
        return;
      }
      const [video] = ring.videos;
      if (!video) {
        return;
      }
      hapticLight();
      track(SHARED_EVENTS.HomeSectionTapped, { section: 'rings', target: 'video' });
      if (viewerId !== undefined) {
        markCrewRingOpened(viewerId, userId, ring.latestPostedAt);
      }
      noteOpened();
      openVideo({ video, list: { videos: ring.videos, from: { kind: 'climber', userId } }, leaveClimb });
    },
    [viewerId, openLiveSession, noteOpened],
  );

  return <CrewRingsRow rings={rings} isHoldingPlace={isHoldingPlace} onPress={handlePress} />;
});
