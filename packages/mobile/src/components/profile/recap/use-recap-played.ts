import type { RecapKind } from '@boardsesh/profile-stats';
import { useEffect, useRef } from 'react';
import { trackRecapPlayed } from '../../../lib/profile-summary/profile-summary-analytics';

/**
 * Sends `Recap Played` once, when the player goes away by any route (Close, the pull-down, the
 * system back), with how far the climber got.
 */
export function useRecapPlayedOnExit(kind: RecapKind, viewed: number, completed: boolean): void {
  const played = useRef({ kind, viewed, completed });
  useEffect(() => {
    played.current = { kind, viewed, completed };
  }, [kind, viewed, completed]);
  useEffect(
    () => () => {
      const last = played.current;
      trackRecapPlayed(last.kind, last.viewed, last.completed);
    },
    [],
  );
}
