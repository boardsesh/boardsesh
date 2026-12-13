import { describe, expect, it, vi } from 'vitest';
import type { IntegrationStatus } from '@boardsesh/shared-schema';

vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock('../../../providers/feature-flags-provider', () => ({
  useFeatureFlag: () => true,
  useFeatureFlagsResolved: () => true,
}));
vi.mock('../../../hooks/use-is-offline', () => ({ useIsOffline: () => false }));
vi.mock('../../graphql/hooks/use-integrations', () => ({ useIntegrationStatuses: () => ({}) }));
vi.mock('../../store-review', () => ({ SESSION_STORE_REVIEW_CANDIDATE_PARAM: '1' }));

import {
  GLOBAL_PROMPT_COOLDOWN_MS,
  POST_SESSION_MAX_SHOWS,
  emptyNudgeState,
  withNudgeDismissed,
  withNudgeShown,
} from '../../offline-nudges/nudge-policy';
import { resolveStravaPromptEligibility, type StravaPromptEligibilityInput } from '../use-strava-prompt-eligibility';

const NOW = 1_800_000_000_000;

const openStrava: IntegrationStatus = {
  provider: 'STRAVA',
  available: true,
  unavailableReason: null,
  connected: false,
  autoSyncEnabled: false,
  status: null,
};

function input(overrides: Partial<StravaPromptEligibilityInput> = {}): StravaPromptEligibilityInput {
  return {
    platform: 'ios',
    screenshotMode: false,
    reviewCandidate: true,
    summary: { totalAttempts: 12, totalSends: 4 },
    isAuthenticated: true,
    flagsResolved: true,
    flagEnabled: true,
    statuses: { isPending: false, isError: false, strava: openStrava },
    offline: false,
    nudgeState: emptyNudgeState(),
    nowMs: NOW,
    ...overrides,
  };
}

describe('resolveStravaPromptEligibility', () => {
  it('offers Strava to a signed-in climber who just ended a session and never connected', () => {
    expect(resolveStravaPromptEligibility(input())).toBe(true);
  });

  it.each([
    ['on web', { platform: 'web' }],
    ['in screenshot captures', { screenshotMode: true }],
    ['from session history', { reviewCandidate: false }],
    ['without a summary', { summary: null }],
    ['when signed out', { isAuthenticated: false }],
    ['for an empty session', { summary: { totalAttempts: 0, totalSends: 0 } }],
    ['with the flag off', { flagEnabled: false }],
    ['offline', { offline: true }],
    ['when the statuses failed to load', { statuses: { isPending: false, isError: true, strava: undefined } }],
  ] as [string, Partial<StravaPromptEligibilityInput>][])('says no %s', (_label, overrides) => {
    expect(resolveStravaPromptEligibility(input(overrides))).toBe(false);
  });

  it('answers no at once on web even before flags and statuses resolve', () => {
    expect(
      resolveStravaPromptEligibility(
        input({
          platform: 'web',
          flagsResolved: false,
          statuses: { isPending: true, isError: false, strava: undefined },
          nudgeState: null,
        }),
      ),
    ).toBe(false);
  });

  it.each([
    ['flags are resolving', { flagsResolved: false }],
    ['statuses are loading', { statuses: { isPending: true, isError: false, strava: undefined } }],
    ['the prompt state is loading', { nudgeState: null }],
  ] as [string, Partial<StravaPromptEligibilityInput>][])('waits while %s', (_label, overrides) => {
    expect(resolveStravaPromptEligibility(input(overrides))).toBe('pending');
  });

  it('never courts a climber who is connected or once was', () => {
    for (const strava of [
      { ...openStrava, connected: true, status: 'active' },
      { ...openStrava, status: 'revoked' },
      { ...openStrava, status: 'expired' },
    ] satisfies IntegrationStatus[]) {
      expect(resolveStravaPromptEligibility(input({ statuses: { isPending: false, isError: false, strava } }))).toBe(
        false,
      );
    }
  });

  it('hides when every spot is taken or Strava is closed', () => {
    for (const strava of [
      { ...openStrava, available: false, unavailableReason: 'full' },
      { ...openStrava, available: false, unavailableReason: 'not_enabled' },
      undefined,
    ] satisfies (IntegrationStatus | undefined)[]) {
      expect(resolveStravaPromptEligibility(input({ statuses: { isPending: false, isError: false, strava } }))).toBe(
        false,
      );
    }
  });

  it('respects the 72 h shared prompt cooldown', () => {
    const nudgeState = withNudgeShown(emptyNudgeState(), 'post_session', NOW);
    expect(resolveStravaPromptEligibility(input({ nudgeState, nowMs: NOW + GLOBAL_PROMPT_COOLDOWN_MS - 1 }))).toBe(
      false,
    );
    expect(resolveStravaPromptEligibility(input({ nudgeState, nowMs: NOW + GLOBAL_PROMPT_COOLDOWN_MS }))).toBe(true);
  });

  it('respects the lifetime cap and Don’t ask again', () => {
    let capped = emptyNudgeState();
    for (let show = 0; show < POST_SESSION_MAX_SHOWS; show += 1) {
      capped = withNudgeShown(capped, 'strava_post_session', NOW - 365 * 24 * 60 * 60 * 1000);
    }
    expect(resolveStravaPromptEligibility(input({ nudgeState: capped }))).toBe(false);
    const never = withNudgeDismissed(emptyNudgeState(), 'strava_post_session', 'forever', NOW - 1);
    expect(resolveStravaPromptEligibility(input({ nudgeState: never }))).toBe(false);
  });
});
