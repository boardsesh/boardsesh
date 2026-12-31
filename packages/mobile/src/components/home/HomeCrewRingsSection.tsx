import { memo, useCallback, useEffect, useRef } from 'react';
import { useIsFocused } from 'expo-router';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { track } from '../../lib/analytics';
import { markCrewRingOpened } from '../../lib/crew-rings-memory';
import { hapticLight } from '../../lib/haptics';
import { useOpenLiveSession } from '../live-sessions/use-open-live-session';
import { openVideo } from '../video-player/open-video';
import { CrewRingsRow } from './CrewRingsRow';
import { countRings, type CrewRingItem } from './crew-rings';
import { useCrewRings } from './use-crew-rings';
import { useRingsAfterWatching } from './use-rings-after-watching';
import { useRingsRoom } from './use-rings-room';

/** The player goes first, and there is no other one under it to close. */
const leaveClimb = (push: () => void) => push();
const NO_RINGS: readonly CrewRingItem[] = [];

/** The climbers you follow who are on a wall now or have new videos. Mounts only while it is on Home. */
export const HomeCrewRingsSection = memo(function HomeCrewRingsSection() {
  const { viewerId, rings: found, isHoldingPlace, outcome } = useCrewRings();
  const hasRoom = useRingsRoom(found.length > 0 || isHoldingPlace);
  const rings = hasRoom ? found : NO_RINGS;
  const openLiveSession = useOpenLiveSession();
  const noteOpened = useRingsAfterWatching();
  const ringsRef = useRef(rings);
  ringsRef.current = rings;

  const isFocused = useIsFocused();
  const wasCounted = useRef(false);
  useEffect(() => {
    if (!isFocused) {
      wasCounted.current = false;
    } else if (outcome && !wasCounted.current) {
      // Once per visit to Home, also when there was nobody to show, so the visits can be counted.
      wasCounted.current = true;
      // Found too late to push Climb down: they are there, and on screen the next visit.
      const withRings = hasRoom ? 'loaded' : 'withheld';
      const answered = found.length > 0 ? withRings : 'empty';
      track(SHARED_EVENTS.LiveSessionsShelfViewed, {
        surface: 'home_rings',
        count: found.length,
        state: outcome === 'answered' ? answered : outcome,
        ...countRings(found),
      });
    }
  }, [isFocused, outcome, found, hasRoom]);

  const handlePress = useCallback(
    (userId: string) => {
      const ring = ringsRef.current.find((each) => each.userId === userId);
      if (!ring) {
        return;
      }
      if (ring.kind === 'live') {
        openLiveSession(ring.session, { surface: 'home_rings', ...countRings(ringsRef.current) });
        return;
      }
      const [video] = ring.videos;
      if (!video) {
        return;
      }
      hapticLight();
      track(SHARED_EVENTS.HomeSectionTapped, {
        section: 'rings',
        target: 'video',
        surface: 'home_rings',
        ...countRings(ringsRef.current),
      });
      if (viewerId !== undefined) {
        markCrewRingOpened(viewerId, userId, ring.latestPostedAt);
      }
      noteOpened();
      openVideo({
        video,
        list: { videos: ring.videos, from: { kind: 'climber', userId } },
        leaveClimb,
        source: 'crew_ring',
      });
    },
    [viewerId, openLiveSession, noteOpened],
  );

  return <CrewRingsRow rings={rings} isHoldingPlace={hasRoom && found.length === 0} onPress={handlePress} />;
});
