import { describe, expect, it } from 'vitest';
import { createSessionEventSampler } from '../event-sampling';
import { SHARED_EVENTS } from '../events';

const includedSessionId = 'session-5';
const excludedSessionId = 'session-0';
const impressionNames = [SHARED_EVENTS.PlayDrawerActionsShown, SHARED_EVENTS.WallControlShown];

describe('session event sampling', () => {
  it('keeps both impressions in the same session cohort and labels their collection rate', () => {
    const sampler = createSessionEventSampler(() => includedSessionId);

    for (const name of impressionNames) {
      expect(sampler(name, { climbUuid: 'climb-1' })).toEqual({
        included: true,
        properties: {
          climbUuid: 'climb-1',
          analytics_sampling_version: 1,
          analytics_sample_cohort: 'included',
          analytics_sample_rate: 0.1,
          analytics_sample_weight: 10,
        },
      });
    }
  });

  it('cannot retry an excluded session into the sample, including after a relaunch', () => {
    const sampler = createSessionEventSampler(() => excludedSessionId);

    for (let render = 0; render < 100; render += 1) {
      for (const name of impressionNames) {
        expect(sampler(name).included).toBe(false);
      }
    }
    const relaunchedSampler = createSessionEventSampler(() => excludedSessionId);
    for (const name of impressionNames) {
      expect(relaunchedSampler(name).included).toBe(false);
    }
  });

  it('samples the board scan on app open with them, and never one a climber asked for', () => {
    const scan = (trigger: string) => [SHARED_EVENTS.BoardQuickstartScanFinished, { trigger }] as const;
    const excluded = createSessionEventSampler(() => excludedSessionId);
    expect(excluded(...scan('app_open')).included).toBe(false);
    expect(excluded(...scan('picker_auto')).included).toBe(true);
    expect(excluded(...scan('picker_tap')).properties?.analytics_sample_rate).toBe(1);
    const included = createSessionEventSampler(() => includedSessionId);
    expect(included(...scan('app_open'))).toMatchObject({
      included: true,
      properties: { trigger: 'app_open', analytics_sample_rate: 0.1, analytics_sample_weight: 10 },
    });
  });

  it('uses the current SDK session without remembering an earlier decision', () => {
    let sessionId = excludedSessionId;
    const sampler = createSessionEventSampler(() => sessionId);

    expect(sampler(SHARED_EVENTS.PlayDrawerActionsShown).included).toBe(false);
    sessionId = includedSessionId;
    expect(sampler(SHARED_EVENTS.WallControlShown).included).toBe(true);
    expect(sampler(SHARED_EVENTS.TickLogged).properties?.analytics_sample_cohort).toBe('included');
    sessionId = excludedSessionId;
    expect(sampler(SHARED_EVENTS.WallControlShown).included).toBe(false);
    expect(sampler(SHARED_EVENTS.TickLogged).properties?.analytics_sample_cohort).toBe('excluded');
  });

  it('keeps about ten percent of a synthetic session population', () => {
    let sessionId = '';
    const sampler = createSessionEventSampler(() => sessionId);
    let includedSessions = 0;

    for (let index = 0; index < 10_000; index += 1) {
      sessionId = `session-${index}`;
      if (sampler(SHARED_EVENTS.PlayDrawerActionsShown).included) {
        includedSessions += 1;
      }
    }

    expect(includedSessions).toBeGreaterThan(800);
    expect(includedSessions).toBeLessThan(1200);
  });

  it('retains every outcome, action and error, with the cohort needed for exposure comparisons', () => {
    const sampler = createSessionEventSampler(() => excludedSessionId);
    const fullRateNames = [
      SHARED_EVENTS.TickLogged,
      SHARED_EVENTS.ClimbSentToBoardSuccess,
      SHARED_EVENTS.SignupCompleted,
      SHARED_EVENTS.BoardRenderFailed,
      SHARED_EVENTS.WallControlTapped,
      'Build Plans Pack Purchased',
      '$screen',
      '$exception',
      'A Future Event',
    ];

    for (const name of fullRateNames) {
      expect(sampler(name, { outcome: 'recorded' })).toEqual({
        included: true,
        properties: {
          outcome: 'recorded',
          analytics_sampling_version: 1,
          analytics_sample_cohort: 'excluded',
          analytics_sample_rate: 1,
          analytics_sample_weight: 1,
        },
      });
    }
  });

  it.each([undefined, null, '', '   '])('fails open for unavailable session %j', (sessionId) => {
    const sampler = createSessionEventSampler(() => sessionId);
    const properties = { climbUuid: 'climb-1' };

    for (const name of impressionNames) {
      expect(sampler(name, properties)).toEqual({
        included: true,
        properties: {
          climbUuid: 'climb-1',
          analytics_sampling_version: 1,
          analytics_sample_cohort: 'unavailable',
          analytics_sample_rate: 1,
          analytics_sample_weight: 1,
        },
      });
    }
    expect(sampler(SHARED_EVENTS.TickLogged, properties)).toEqual({ included: true, properties });
    expect(sampler(SHARED_EVENTS.TickLogged, properties).properties).toBe(properties);
    expect(sampler(SHARED_EVENTS.TickLogged)).toEqual({ included: true, properties: undefined });
  });

  it('keeps events when the SDK session getter throws', () => {
    const sampler = createSessionEventSampler(() => {
      throw new Error('SDK is not ready');
    });

    expect(sampler(SHARED_EVENTS.PlayDrawerActionsShown)).toEqual({
      included: true,
      properties: {
        analytics_sampling_version: 1,
        analytics_sample_cohort: 'unavailable',
        analytics_sample_rate: 1,
        analytics_sample_weight: 1,
      },
    });
    expect(sampler(SHARED_EVENTS.TickLogged)).toEqual({ included: true, properties: undefined });
  });

  it('owns its metadata and never exports the raw SDK session identifier', () => {
    const sampler = createSessionEventSampler(() => includedSessionId);
    const properties = {
      analytics_sampling_version: 99,
      analytics_sample_cohort: 'excluded',
      analytics_sample_rate: 0,
      analytics_sample_weight: 999,
    };

    const impression = sampler(SHARED_EVENTS.WallControlShown, properties);
    expect(impression.properties).toEqual({
      analytics_sampling_version: 1,
      analytics_sample_cohort: 'included',
      analytics_sample_rate: 0.1,
      analytics_sample_weight: 10,
    });
    expect(JSON.stringify(impression)).not.toContain(includedSessionId);
    expect(sampler(SHARED_EVENTS.TickLogged, properties).properties).toEqual({
      analytics_sampling_version: 1,
      analytics_sample_cohort: 'included',
      analytics_sample_rate: 1,
      analytics_sample_weight: 1,
    });
    const fallbackSampler = createSessionEventSampler(() => null);
    expect(fallbackSampler(SHARED_EVENTS.TickLogged, properties).properties).toEqual({
      analytics_sampling_version: 1,
      analytics_sample_cohort: 'unavailable',
      analytics_sample_rate: 1,
      analytics_sample_weight: 1,
    });
  });
});
