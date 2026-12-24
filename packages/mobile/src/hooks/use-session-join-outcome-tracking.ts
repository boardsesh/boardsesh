import { useEffect, useRef } from 'react';
import { joinScreenDeadEnd, trackSessionJoinOutcome, type JoinScreenState } from '../lib/session-join-analytics';

/**
 * Fire `Session Join Outcome` once for each dead end the join screen shows:
 * session not found, session ended, host away, sign-in needed, or the invite
 * failed to load. A failed join after tapping Join is tracked where it is caught.
 *
 * Fires on a change of outcome, not on every render. A retry that fails again
 * is the same dead end, a retry that then finds the session ended is a new one.
 */
export function useSessionJoinOutcomeTracking(sessionId: string | undefined, state: JoinScreenState): void {
  const deadEnd = joinScreenDeadEnd(state);

  const reported = useRef<string | null>(null);
  useEffect(() => {
    if (!sessionId || !deadEnd) {
      return;
    }
    const reportKey = `${sessionId}:${deadEnd}`;
    if (reported.current === reportKey) {
      return;
    }
    reported.current = reportKey;
    trackSessionJoinOutcome(sessionId, deadEnd, 'preview');
  }, [sessionId, deadEnd]);
}
