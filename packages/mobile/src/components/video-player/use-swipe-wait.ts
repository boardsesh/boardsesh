import { useEffect, useMemo } from 'react';
import { AppState } from 'react-native';
import { videoSwipeTimed, type VideoSwipeOutcome } from '@boardsesh/analytics';
import { track } from '../../lib/analytics';
import { isAttributionAuthorityGranted } from '../../lib/consent-state';
import type { VideoNews } from './turns';

type Swipe = {
  /** The page it went to. Null when there is nothing to wait for. */
  to: number | null;
  /** It could play already. */
  isLoaded: boolean;
  isMetered: boolean;
};

/**
 * Times the first swipe, from the page that turned to a video that plays. Once each time the player is open, or
 * how many of these there are would say how much somebody watched. It never knows which video it was, and only
 * goes out with their own Allow, like everything else about watching.
 */
export function useSwipeWait() {
  const wait = useMemo(() => {
    let waiting: { to: number; isLoaded: boolean; isMetered: boolean; since: number } | null = null;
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
      turned: ({ to, ...swipe }: Swipe) => {
        end('left');
        if (!isOver && to !== null) {
          waiting = { to, ...swipe, since: performance.now() };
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
