// Every way into Climbs but Home's Climb tile, which waits for the switch itself: a
// tap on the tab, a tablet's rail, a link in the app, starting there. This watches
// the route and acts when the list is in front, so none of them has to know.
//
// A finding that was ready on the way in is acted on. One that lands later switches
// only while the list is untouched, and never opens the picker over it: the card above
// the list says it then. That also goes for anybody with a screen reader on, whose
// reading of the list is no touch the app can see.
//
// A climb link, a page inside Climbs and anything over it are left alone. They count
// as using the list, so what comes back from under them gets the card.

import { useEffect, useRef } from 'react';
import { useScreenReaderEnabled } from '../../hooks/use-screen-reader-enabled';
import { useSetting } from '../../settings';
import { useIsAppBackgrounded } from '../app-visibility';
import { isTopLevelTabRoute, rememberBoardArtTab, tabsActiveSegment } from '../route-segments';
import { useSegmentsInSight } from '../see-through-screen';
import { actOnArrival } from './arrival-actions';
import { beginClimbsVisit, isClimbsTouched, noteClimbsTouched, useIsClimbsTouched } from './arrival-climbs-visit';
import { ARRIVAL_MAX_AGE_MS, getArrival, useArrival } from './arrival-store';

export function useArrivalOnClimbs(userId: string): void {
  const segments = useSegmentsInSight();
  const isOnTop = tabsActiveSegment(segments) === 'climbs' && isTopLevelTabRoute(segments);
  const lastTab = useRef<string | null>(null);
  const isEntering = useRef(false);

  useEffect(() => {
    const tab = rememberBoardArtTab(segments, lastTab.current);
    const isFirstTab = lastTab.current === null;
    const hasArrived = tab === 'climbs' && lastTab.current !== 'climbs';
    lastTab.current = tab;
    isEntering.current = hasArrived && isOnTop;
    // The app opened here: a touch from before this mounted still counts.
    if (hasArrived && !isFirstTab) {
      beginClimbsVisit();
    }
    if (tab === 'climbs' && !isOnTop) {
      noteClimbsTouched();
    }
  }, [segments, isOnTop]);

  // Back after a while with the list still there: what they did with it was then.
  const isBackgrounded = useIsAppBackgrounded();
  const leftAtMs = useRef<number | null>(null);
  useEffect(() => {
    if (isBackgrounded) {
      leftAtMs.current = Date.now();
      return;
    }
    const awayMs = leftAtMs.current === null ? 0 : Date.now() - leftAtMs.current;
    leftAtMs.current = null;
    if (isOnTop && awayMs > ARRIVAL_MAX_AGE_MS) {
      beginClimbsVisit();
    }
  }, [isBackgrounded, isOnTop]);

  const arrival = useArrival(userId);
  const isTouched = useIsClimbsTouched();
  const isScreenReaderOn = useScreenReaderEnabled();
  const [switchesByItself] = useSetting('switchBoardsAtGyms');
  useEffect(() => {
    if (!isOnTop || isBackgrounded) {
      return;
    }
    const isLate = !isEntering.current;
    isEntering.current = false;
    // Read now: the effect above may have just begun the visit.
    if (arrival === null || !arrival.settled || !switchesByItself || isClimbsTouched()) {
      return;
    }
    if (isLate && (arrival.outcome !== 'switch' || isScreenReaderOn)) {
      return;
    }
    void actOnArrival('climbs')?.then((acted) => {
      // It could not be done, so the card offers it. Trying again by itself might go on for ever.
      if (acted.kind === 'nothing' && getArrival(userId)?.settled) {
        noteClimbsTouched();
      }
    });
  }, [isOnTop, isBackgrounded, arrival, isTouched, isScreenReaderOn, switchesByItself, userId]);
}
