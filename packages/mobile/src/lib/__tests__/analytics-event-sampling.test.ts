import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SHARED_EVENTS, type AnalyticsCaptureOptions, type AnalyticsEventProperties } from '@boardsesh/analytics';
import { grantAnalyticsForTest, grantedConsent } from '../../../test/consent-fixture';
import { updateConsentState } from '../consent-state';

type TestClient = {
  capture: (name: string, properties?: AnalyticsEventProperties, options?: AnalyticsCaptureOptions) => void;
  getSessionId: () => string;
};

const sdk = vi.hoisted(() => ({
  capture: vi.fn<(name: string, properties?: AnalyticsEventProperties, options?: AnalyticsCaptureOptions) => void>(),
  getSessionId: vi.fn<() => string>(),
  getClient: vi.fn<() => TestClient | null>(),
  client: null as TestClient | null,
  sessionId: '',
}));

vi.mock('../posthog-client', () => ({
  getPostHogClient: sdk.getClient,
  registerAppSuperProperties: vi.fn(),
  clearPosthogQueues: vi.fn(),
  applyPosthogConsent: async () => {},
  subscribePosthogInitialized: () => () => {},
}));

import { capture, track } from '../analytics';

const INCLUDED_SESSION = 'session-5';
const EXCLUDED_SESSION = 'session-0';

beforeEach(() => {
  grantAnalyticsForTest();
  vi.clearAllMocks();
  sdk.sessionId = EXCLUDED_SESSION;
  sdk.client = { capture: sdk.capture, getSessionId: sdk.getSessionId };
  sdk.getClient.mockImplementation(() => sdk.client);
  sdk.getSessionId.mockImplementation(() => sdk.sessionId);
});

describe('mobile analytics event sampling', () => {
  it('drops both impressions together and accepts repeated captures without re-rolling', () => {
    for (let repeat = 0; repeat < 3; repeat += 1) {
      track(SHARED_EVENTS.WallControlShown, { state: 'connect', climbUuid: 'climb-1' });
      expect(capture(SHARED_EVENTS.PlayDrawerActionsShown, { climbUuid: 'climb-1' })).toBe(true);
    }

    expect(sdk.getSessionId).toHaveBeenCalled();
    expect(sdk.capture).not.toHaveBeenCalled();
  });

  it('retains an included impression with its original options and sampling metadata', () => {
    sdk.sessionId = INCLUDED_SESSION;
    const options = {
      timestamp: new Date('2026-12-01T00:00:00Z'),
      uuid: 'e34ab92e-39aa-41ef-92f9-972c38564552',
    };

    expect(capture(SHARED_EVENTS.PlayDrawerActionsShown, { climbUuid: 'climb-1', absent: undefined }, options)).toBe(
      true,
    );

    expect(sdk.capture).toHaveBeenCalledExactlyOnceWith(
      SHARED_EVENTS.PlayDrawerActionsShown,
      {
        climbUuid: 'climb-1',
        analytics_sampling_version: 1,
        analytics_sample_cohort: 'included',
        analytics_sample_rate: 0.1,
        analytics_sample_weight: 10,
      },
      options,
    );
  });

  it.each([SHARED_EVENTS.TickLogged, SHARED_EVENTS.ClimbSentToBoardSuccess, SHARED_EVENTS.BoardRenderFailed])(
    'keeps %s at full volume in a session excluded from impression sampling',
    (eventName) => {
      track(eventName, { boardName: 'kilter' });

      expect(sdk.capture).toHaveBeenCalledExactlyOnceWith(
        eventName,
        expect.objectContaining({
          boardName: 'kilter',
          analytics_sampling_version: 1,
          analytics_sample_cohort: 'excluded',
          analytics_sample_rate: 1,
          analytics_sample_weight: 1,
        }),
      );
    },
  );

  it('tags full-rate actions in the included session for matching exposure comparisons', () => {
    sdk.sessionId = INCLUDED_SESSION;

    track(SHARED_EVENTS.WallControlTapped, { action: 'connect' });

    expect(sdk.capture).toHaveBeenCalledExactlyOnceWith(
      SHARED_EVENTS.WallControlTapped,
      expect.objectContaining({
        action: 'connect',
        analytics_sampling_version: 1,
        analytics_sample_cohort: 'included',
        analytics_sample_rate: 1,
        analytics_sample_weight: 1,
      }),
    );
  });

  it('keeps the same decision when the SDK client is replaced and changes when its session rotates', () => {
    sdk.sessionId = INCLUDED_SESSION;
    track(SHARED_EVENTS.WallControlShown);
    sdk.client = { capture: sdk.capture, getSessionId: sdk.getSessionId };
    track(SHARED_EVENTS.PlayDrawerActionsShown);
    expect(sdk.capture).toHaveBeenCalledTimes(2);

    sdk.sessionId = EXCLUDED_SESSION;
    track(SHARED_EVENTS.WallControlShown);
    track(SHARED_EVENTS.PlayDrawerActionsShown);
    expect(sdk.capture).toHaveBeenCalledTimes(2);
  });

  it.each(['denied', 'unanswered'] as const)('does not read a sampling session when analytics is %s', (choice) => {
    updateConsentState({ record: choice === 'denied' ? { ...grantedConsent, analytics: 'denied' } : null });

    track(SHARED_EVENTS.WallControlShown);
    expect(capture(SHARED_EVENTS.PlayDrawerActionsShown)).toBe(false);
    track(SHARED_EVENTS.TickLogged);

    expect(sdk.getClient).not.toHaveBeenCalled();
    expect(sdk.getSessionId).not.toHaveBeenCalled();
    expect(sdk.capture).not.toHaveBeenCalled();
  });

  it('returns false and never reads a sampling session when no SDK client exists', () => {
    sdk.client = null;

    expect(capture(SHARED_EVENTS.PlayDrawerActionsShown)).toBe(false);
    track(SHARED_EVENTS.WallControlShown);

    expect(sdk.getSessionId).not.toHaveBeenCalled();
    expect(sdk.capture).not.toHaveBeenCalled();
  });

  it('fails open while the SDK has no session id', () => {
    sdk.sessionId = '';

    track(SHARED_EVENTS.WallControlShown);

    expect(sdk.capture).toHaveBeenCalledExactlyOnceWith(
      SHARED_EVENTS.WallControlShown,
      expect.objectContaining({
        analytics_sampling_version: 1,
        analytics_sample_cohort: 'unavailable',
        analytics_sample_rate: 1,
        analytics_sample_weight: 1,
      }),
    );
  });
});
