import type { RecapKind } from '@boardsesh/profile-stats';
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { trackRecapPlayed } from '../../../lib/profile-summary/profile-summary-analytics';

/**
 * Sends `Recap Played` once per open, with how far the climber got: when the player goes away
 * by any route (Close, the pull-down, the system back), or when the app goes to the background
 * first, since a recap left there can be killed without ever unmounting.
 */
export function useRecapPlayedOnExit(kind: RecapKind, viewed: number, completed: boolean): void {
  const played = useRef({ kind, viewed, completed });
  useEffect(() => {
    played.current = { kind, viewed, completed };
  }, [kind, viewed, completed]);
  useEffect(() => {
    let sent = false;
    const send = () => {
      if (sent) {
        return;
      }
      sent = true;
      const last = played.current;
      trackRecapPlayed(last.kind, last.viewed, last.completed);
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
