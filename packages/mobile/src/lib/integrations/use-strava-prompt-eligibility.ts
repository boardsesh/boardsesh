// Whether the session summary may offer Strava, before the arbiter weighs it
// against the store review and the offline prompt.
//
// `'pending'` holds the summary's one prompt slot empty instead of guessing:
// handing the slot to the offline prompt and then taking it back would flash a
// card. Every gate that can answer at once (platform, flag off or not resolved
// yet, signed out, not a session the climber just ended) answers `false` at
// once, so the offline prompt never waits on a Strava question that was never
// going to be asked. Flags resolve within 2 s of launch, long before anyone
// ends a session, so reading an unresolved flag as off costs nothing real.
//
// Captures never reach the offer: the integration bootstrap marks it dismissed
// on the test device (src/dev/integration/capture-prompts.ts), and the recorded
// GetIntegrations answer carries no `available`, which reads as closed. So
// GetStravaSlots is never sent there.

import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import type { IntegrationStatus, SessionSummary } from '@boardsesh/shared-schema';
import { useAuth } from '../../providers/auth-provider';
import { useFeatureFlag, useFeatureFlagsResolved } from '../../providers/feature-flags-provider';
import { useIsOffline } from '../../hooks/use-is-offline';
import { useIntegrationStatuses } from '../graphql/hooks/use-integrations';
import { SESSION_STORE_REVIEW_CANDIDATE_PARAM } from '../store-review';
import { shouldShowStravaPrompt, type OfflineNudgeState } from '../offline-nudges/nudge-policy';
import { loadNudgeState } from '../offline-nudges/nudge-storage';

export type StravaPromptEligibility = boolean | 'pending';

export type StravaPromptEligibilityInput = {
  platform: string;
  /** The summary was opened by ending a session, not from history. */
  reviewCandidate: boolean;
  summary: Pick<SessionSummary, 'totalAttempts' | 'totalSends'> | null | undefined;
  isAuthenticated: boolean;
  flagsResolved: boolean;
  flagEnabled: boolean;
  statuses: { isPending: boolean; isError: boolean; strava: IntegrationStatus | undefined };
  offline: boolean;
  /** Null until the persisted prompt state has loaded. */
  nudgeState: OfflineNudgeState | null;
  nowMs: number;
};

/** The whole decision as a pure function, so every gate is unit-testable. */
export function resolveStravaPromptEligibility(input: StravaPromptEligibilityInput): StravaPromptEligibility {
  if (input.platform === 'web') return false;
  if (!input.reviewCandidate || !input.summary || !input.isAuthenticated) return false;
  // A session with nothing in it has nothing to put on Strava.
  if (input.summary.totalAttempts < 1 && input.summary.totalSends < 1) return false;
  if (!input.flagsResolved || !input.flagEnabled) return false;
  if (input.offline) return false;
  if (input.statuses.isError) return false;
  if (input.statuses.isPending) return 'pending';
  const strava = input.statuses.strava;
  // `status` is set for anyone who ever connected: someone who disconnected
  // chose to, and is never courted again.
  if (!strava || !strava.available || strava.connected || strava.status != null) return false;
  if (input.nudgeState === null) return 'pending';
  return shouldShowStravaPrompt({ state: input.nudgeState, nowMs: input.nowMs, eligible: true });
}

export function useStravaPromptEligibility(
  summary: Pick<SessionSummary, 'totalAttempts' | 'totalSends'> | null | undefined,
  reviewCandidateParam: string | undefined,
): StravaPromptEligibility {
  const { isAuthenticated } = useAuth();
  const flagsResolved = useFeatureFlagsResolved();
  const flagEnabled = useFeatureFlag('strava-integration') === true;
  const offline = useIsOffline();
  const statuses = useIntegrationStatuses();

  // The state as it was when the screen opened. The offer's own impression
  // writes a new state; reading that back would fail the very cooldown that
  // just passed and retract the card it counted.
  const [nudgeState, setNudgeState] = useState<OfflineNudgeState | null>(null);
  useEffect(() => {
    let cancelled = false;
    loadNudgeState()
      .then((loaded) => {
        if (!cancelled) setNudgeState(loaded);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  return resolveStravaPromptEligibility({
    platform: Platform.OS,
    reviewCandidate: reviewCandidateParam === SESSION_STORE_REVIEW_CANDIDATE_PARAM,
    summary,
    isAuthenticated,
    flagsResolved,
    flagEnabled,
    statuses: {
      isPending: statuses.isPending,
      isError: statuses.isError,
      strava: statuses.data?.find((status) => status.provider === 'STRAVA'),
    },
    offline,
    nudgeState,
    nowMs: Date.now(),
  });
}
