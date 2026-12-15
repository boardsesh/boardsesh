import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import type { RecapOpenSource } from '@boardsesh/analytics';
import { trackRecapPlayed, type RecapStoryIdentity } from '../../../lib/profile-summary/profile-summary-analytics';

/**
 * Sends `Recap Played` once per open, with how far the climber got: when the player goes away
 * by any route (Close, the pull-down, the system back), or when the app goes to the background
 * first, since a recap left there can be killed without ever unmounting. `source` is how it
 * opened (`push` from the year recap push), fixed for the open.
 */
export function useRecapPlayedOnExit(
  story: RecapStoryIdentity,
  viewed: number,
  completed: boolean,
  source: RecapOpenSource | null = null,
): void {
  const { period, kind } = story;
  const played = useRef({ period, kind, viewed, completed, source });
  useEffect(() => {
    played.current = { period, kind, viewed, completed, source };
  }, [period, kind, viewed, completed, source]);
  useEffect(() => {
    let sent = false;
    const send = () => {
      if (sent) {
        return;
      }
      sent = true;
      const last = played.current;
      trackRecapPlayed({ period: last.period, kind: last.kind }, last.viewed, last.completed, last.source);
    };
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        send();
      }
    });
    return () => {
      subscription.remove();
      send();
    };
  }, []);
}
