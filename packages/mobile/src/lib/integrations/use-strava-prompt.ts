// Persistence and analytics for the session summary's Strava offer. Whether it
// may show at all is `useStravaPromptEligibility` + the arbiter; this records
// what the climber did with it.

import { useCallback, useEffect, useMemo, useRef } from 'react';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { track } from '../analytics';
import { withNudgeAccepted, withNudgeDismissed, withNudgeShown } from '../offline-nudges/nudge-policy';
import { updateNudgeState } from '../offline-nudges/nudge-storage';

const SURFACE = 'strava_post_session';

export type StravaPromptOutcome = 'connected' | 'not_now' | 'never' | 'full';

export type StravaPromptController = {
  /** Record the climber's connect: starts the 30-day post-accept quiet. */
  accept: () => void;
  dismiss: (dismissKind: 'once' | 'forever') => void;
  /** The spots filled mid-connect. Not a dismissal: nothing is written. */
  resolveFull: () => void;
};

/**
 * `shown` turns true when the offer is actually on screen. The impression is
 * counted once per mount, with the spots the climber saw.
 */
export function useStravaPrompt({
  shown,
  remainingSlots,
}: {
  shown: boolean;
  remainingSlots: number | null;
}): StravaPromptController {
  const countedRef = useRef(false);
  useEffect(() => {
    if (!shown || countedRef.current) {
      return;
    }
    countedRef.current = true;
    // The climber saw it whether or not the count reached storage, so the
    // event goes either way; shownCount is null when the write failed.
    void updateNudgeState((current) => withNudgeShown(current, SURFACE, Date.now()))
      .then(
        (next): number | null => next.surfaces[SURFACE].shownCount,
        () => null,
      )
      .then((shownCount) => {
        track(SHARED_EVENTS.StravaPromptShown, { surface: 'session_summary', remainingSlots, shownCount });
      });
  }, [shown, remainingSlots]);

  const resolve = useCallback((outcome: StravaPromptOutcome) => {
    track(SHARED_EVENTS.StravaPromptResolved, { surface: 'session_summary', outcome });
  }, []);

  const accept = useCallback(() => {
    resolve('connected');
    void updateNudgeState((current) => withNudgeAccepted(current, SURFACE, Date.now())).catch(() => undefined);
  }, [resolve]);

  const dismiss = useCallback(
    (dismissKind: 'once' | 'forever') => {
      resolve(dismissKind === 'once' ? 'not_now' : 'never');
      void updateNudgeState((current) => withNudgeDismissed(current, SURFACE, dismissKind, Date.now())).catch(
        () => undefined,
      );
    },
    [resolve],
  );

  const resolveFull = useCallback(() => resolve('full'), [resolve]);

  return useMemo(() => ({ accept, dismiss, resolveFull }), [accept, dismiss, resolveFull]);
}
