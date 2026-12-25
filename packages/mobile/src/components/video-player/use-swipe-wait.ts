import { useEffect, useMemo } from 'react';
import { AppState } from 'react-native';
import { videoSwipeTimed, type VideoSwipeOutcome } from '@boardsesh/analytics';
import { track } from '../../lib/analytics';
import { isAttributionAuthorityGranted } from '../../lib/consent-state';
import type { VideoNews } from './turns';

/** Back this soon is a swipe they thought better of. */
const CHANGED_MIND_MS = 1000;

type Swipe = {
  /** It could play already. */
  isLoaded: boolean;
  isMetered: boolean;
};

/**
 * Times the first swipe, from the page that turned to a video that plays. Once each time the player is open, or
 * how many of these there are would say how much somebody watched. It never knows which video it was, so their own
 * Allow is enough, whichever text that was given to.
 */
export function useSwipeWait() {
  const wait = useMemo(() => {
    let waiting: (Swipe & { to: number; since: number }) | null = null;
    let isOver = false;
    const end = (outcome: VideoSwipeOutcome) => {
      if (waiting && isAttributionAuthorityGranted()) {
        const { since, isLoaded: preloaded, isMetered: metered } = waiting;
        const { name, properties } = videoSwipeTimed({
          outcome,
          waitMs: performance.now() - since,
          preloaded,
          metered,
        });
        track(name, properties);
      }
      waiting = null;
    };
    return {
      /** To another page. Null when that is not a next video. */
      turned: (to: number, swipe: Swipe | null) => {
        if (waiting && to === waiting.to - 1 && performance.now() - waiting.since < CHANGED_MIND_MS) {
          waiting = null;
          isOver = false;
          return;
        }
        end('left');
        if (!isOver && swipe) {
          waiting = { ...swipe, to, since: performance.now() };
        }
        isOver = true;
      },
      hear: (index: number, news: VideoNews) => {
        if (index !== waiting?.to) {
          return;
        }
        if (news === 'plays') {
          end('played');
        } else if (news === 'failed') {
          end('failed');
        } else if (news === 'lost') {
          // Something else is over the video now, and that is not a wait for it.
          waiting = null;
        }
      },
      left: () => end('left'),
      drop: () => {
        waiting = null;
      },
    };
  }, []);
  useEffect(() => {
    const appState = AppState.addEventListener('change', (next) => {
      if (next !== 'active') {
        wait.drop();
      }
    });
    return () => {
      appState.remove();
      wait.left();
    };
  }, [wait]);
  return wait;
}
