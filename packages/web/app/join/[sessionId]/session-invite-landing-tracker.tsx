'use client';

import { useEffect } from 'react';
import { useConsent } from '@/app/components/consent/consent-state-provider';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { trackBeforeNavigation } from '@/app/lib/analytics-capture';
import type { SessionInvitePageState } from './session-invite';

type SessionInviteLandingTrackerProps = {
  /**
   * The session the invite names. Left out when the link names no session:
   * that id is whatever sat in the URL (a typo, a crawler's guess), and it has
   * no business in analytics. Same rule as the store link's session id.
   */
  sessionId?: string;
  state: SessionInvitePageState;
  hasHost: boolean;
  hasGym: boolean;
};

/**
 * Landings already reported, keyed by the page path. React StrictMode mounts every effect twice in
 * development against a fresh component instance, so a ref would not hold;
 * module scope does. Same arrangement as `GymQrLandingTracker`.
 */
const reportedLandings = new Set<string>();

/** Test-only: the Set outlives every unmount. */
export function __resetReportedLandingsForTests(): void {
  reportedLandings.clear();
}

/**
 * Renders nothing; counts one `Session Invite Page Viewed` per landing.
 *
 * Wait until consent resolves. The analytics client drops events sent before
 * then, so marking a landing on mount would lose most first visits.
 */
export default function SessionInviteLandingTracker({
  sessionId,
  state,
  hasHost,
  hasGym,
}: SessionInviteLandingTrackerProps) {
  const { granted } = useConsent();
  useEffect(() => {
    if (!granted) {
      return;
    }
    const landingKey = window.location.pathname;
    if (reportedLandings.has(landingKey)) {
      return;
    }
    reportedLandings.add(landingKey);
    void trackBeforeNavigation(SHARED_EVENTS.SessionInvitePageViewed, {
      ...(sessionId ? { sessionId } : {}),
      state,
      hasHost,
      hasGym,
    });
  }, [granted, sessionId, state, hasHost, hasGym]);

  return null;
}
