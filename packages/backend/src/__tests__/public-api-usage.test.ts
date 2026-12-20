import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

// `warn` is the error-level mock, as it always was in this file; `warning` is warn level.
const { capture, log, warn, warning } = vi.hoisted(() => ({
  capture: vi.fn(),
  log: vi.fn(),
  warn: vi.fn(),
  warning: vi.fn(),
}));
vi.mock('../services/analytics/posthog', () => ({ captureBackendEvent: capture }));
vi.mock('../utils/logger', () => ({ logger: { info: log, warn: warning, error: warn } }));

import { recordPartnerBusyRefusal } from '../services/partner-busy-refusals';
import {
  flushPublicApiUsage,
  recordPartnerConnectionCapRefusal,
  recordPublicApiRequest,
  resetPublicApiUsageAlertsForTests,
  startPublicApiUsageReporter,
  stopPublicApiUsageReporter,
} from '../services/public-api-usage';

describe('public API operational usage', () => {
  beforeEach(() => {
    stopPublicApiUsageReporter();
    resetPublicApiUsageAlertsForTests();
    vi.clearAllMocks();
    vi.useFakeTimers();
  });
  afterEach(() => {
    stopPublicApiUsageReporter();
    expect(capture).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('reports bounded aggregate latency and errors without climber identifiers', () => {
    for (let index = 0; index < 94; index++) {
      recordPublicApiRequest('app_one', 'api', 200, 40);
    }
    for (let index = 0; index < 6; index++) {
      recordPublicApiRequest('app_one', 'api', 500, 900);
    }
    flushPublicApiUsage();
    expect(log).toHaveBeenCalledWith('[public-api-usage] per-minute summary', {
      client_id: 'app_one',
      surface: 'api',
      requests: 100,
      client_errors: 0,
      server_errors: 6,
      rate_limited: 0,
      connection_cap_refusals: 0,
      pending_auth_address_refusals: 0,
      p95_ms: 1000,
    });
    expect(warn).toHaveBeenCalledExactlyOnceWith('[public-api-usage] app needs attention', {
      client_id: 'app_one',
      surface: 'api',
      window_minutes: 60,
      requests: 100,
      client_errors: 0,
      server_errors: 6,
      rate_limited: 0,
      error: expect.any(Error),
    });
    flushPublicApiUsage();
    expect(log).toHaveBeenCalledTimes(1);
  });

  it('does not alert on ordinary expiry but alerts when connection caps are hit', () => {
    recordPublicApiRequest(undefined, 'api', 401, 10);
    flushPublicApiUsage();
    expect(warn).not.toHaveBeenCalled();
    recordPartnerConnectionCapRefusal('app_two');
    flushPublicApiUsage();
    expect(warn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        client_id: 'app_two',
        connection_cap_refusals: 1,
        requests: 0,
        p95_ms: 0,
        error: expect.any(Error),
      }),
    );
  });

  it('bounds app cardinality and keeps API and OAuth counters separate', () => {
    for (let index = 0; index < 1100; index++) {
      recordPublicApiRequest(`app_${index}`, 'api', 200, 1);
    }
    recordPublicApiRequest('app_0', 'oauth', 429, 200);
    flushPublicApiUsage();
    expect(log.mock.calls.length).toBeLessThanOrEqual(1002);
    expect(log).toHaveBeenCalledWith(
      '[public-api-usage] per-minute summary',
      expect.objectContaining({ client_id: '(overflow)', surface: 'api', requests: 100 }),
    );
  });

  it('starts once, flushes each minute and flushes remaining requests on shutdown', () => {
    startPublicApiUsageReporter();
    startPublicApiUsageReporter();
    recordPublicApiRequest('app_one', 'api', 200, 4);
    vi.advanceTimersByTime(60_000);
    expect(log).toHaveBeenCalledTimes(1);
    recordPublicApiRequest('app_one', 'api', 204, 4);
    stopPublicApiUsageReporter();
    expect(log).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(60_000);
    expect(log).toHaveBeenCalledTimes(2);
  });

  it('keeps threshold alerts quiet for fifteen minutes before reporting again', () => {
    recordPartnerConnectionCapRefusal('app_cooldown');
    flushPublicApiUsage();
    expect(warn).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(15 * 60_000 - 1);
    recordPartnerConnectionCapRefusal('app_cooldown');
    flushPublicApiUsage();
    expect(warn).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1);
    recordPartnerConnectionCapRefusal('app_cooldown');
    flushPublicApiUsage();
    expect(warn).toHaveBeenCalledTimes(2);
  });

  describe('error and 429 ratios over the last hour', () => {
    /** One request a minute, the traffic production actually sees. */
    function oneRequestAMinute(clientId: string, statuses: number[]) {
      for (const status of statuses) {
        recordPublicApiRequest(clientId, 'api', status, 30);
        vi.advanceTimersByTime(60_000);
        flushPublicApiUsage();
      }
    }
    const ratioAlerts = () =>
      warn.mock.calls.filter(([, fields]) => (fields as { window_minutes?: number }).window_minutes === 60);

    it('alerts at one request a minute once 20 requests show over 5% server errors', () => {
      oneRequestAMinute('app_slow', [...Array.from({ length: 17 }, () => 200), 503, 503]);
      expect(ratioAlerts()).toHaveLength(0);
      oneRequestAMinute('app_slow', [200]);
      expect(ratioAlerts()).toHaveLength(1);
      expect(ratioAlerts()[0][1]).toEqual(
        expect.objectContaining({ client_id: 'app_slow', requests: 20, server_errors: 2, rate_limited: 0 }),
      );
    });

    it('alerts at most once an hour per app, then again while the ratio stays over', () => {
      oneRequestAMinute(
        'app_down',
        Array.from({ length: 20 }, () => 500),
      );
      expect(ratioAlerts()).toHaveLength(1);
      oneRequestAMinute(
        'app_down',
        Array.from({ length: 59 }, () => 500),
      );
      expect(ratioAlerts()).toHaveLength(1);
      oneRequestAMinute('app_down', [500]);
      expect(ratioAlerts()).toHaveLength(2);
    });

    it('alerts on over 20% 429s only once there are at least 10 of them', () => {
      // 5 of 20 is 25%, but five 429s in a quiet hour is not worth a page.
      oneRequestAMinute('app_quiet', [...Array.from({ length: 15 }, () => 200), 429, 429, 429, 429, 429]);
      expect(ratioAlerts()).toHaveLength(0);
      // 9 of 39 is 23%: still under 10.
      oneRequestAMinute('app_limited', [
        ...Array.from({ length: 30 }, () => 200),
        ...Array.from({ length: 9 }, () => 429),
      ]);
      expect(ratioAlerts()).toHaveLength(0);
      oneRequestAMinute('app_limited', [429]);
      expect(ratioAlerts()).toHaveLength(1);
      expect(ratioAlerts()[0][1]).toEqual(expect.objectContaining({ client_id: 'app_limited', rate_limited: 10 }));
    });

    it('stays quiet at exactly 20% 429s', () => {
      oneRequestAMinute('app_edge', [
        ...Array.from({ length: 40 }, () => 200),
        ...Array.from({ length: 10 }, () => 429),
      ]);
      expect(ratioAlerts()).toHaveLength(0);
    });

    it('alerts when half of an hour is 4xx', () => {
      oneRequestAMinute('app_broken', [
        ...Array.from({ length: 10 }, () => 200),
        ...Array.from({ length: 9 }, () => 404),
      ]);
      expect(ratioAlerts()).toHaveLength(0);
      oneRequestAMinute('app_broken', [403]);
      expect(ratioAlerts()).toHaveLength(1);
      expect(ratioAlerts()[0][1]).toEqual(expect.objectContaining({ client_id: 'app_broken', client_errors: 10 }));
    });

    it('forgets minutes older than an hour', () => {
      oneRequestAMinute('app_recovered', [500, 500]);
      vi.advanceTimersByTime(60 * 60_000);
      oneRequestAMinute(
        'app_recovered',
        Array.from({ length: 19 }, () => 200),
      );
      expect(ratioAlerts()).toHaveLength(0);
    });

    it('never judges requests no app authenticated', () => {
      for (let minute = 0; minute < 30; minute += 1) {
        recordPublicApiRequest(undefined, 'api', 503, 5);
        vi.advanceTimersByTime(60_000);
        flushPublicApiUsage();
      }
      expect(ratioAlerts()).toHaveLength(0);
    });
  });

  it('reports busy refusals once a minute per route family, with counts only, at warn below the floor', () => {
    recordPartnerBusyRefusal('oauth', 'lock_timeout');
    recordPartnerBusyRefusal('oauth', 'lock_timeout');
    recordPartnerBusyRefusal('oauth', 'admission_queue');
    recordPartnerBusyRefusal('api', 'deadlock');
    flushPublicApiUsage();
    expect(warn).not.toHaveBeenCalled();
    expect(warning).toHaveBeenCalledTimes(2);
    expect(warning).toHaveBeenCalledWith('[public-api-usage] partner requests refused while busy', {
      route_family: 'oauth',
      total: 3,
      busy_minutes_of_last_10: 1,
      lock_timeout: 2,
      statement_timeout: 0,
      deadlock: 0,
      admission_queue: 1,
      metadata_unavailable: 0,
      metadata_rate_limited: 0,
      app_share: 0,
    });
    flushPublicApiUsage();
    expect(warning).toHaveBeenCalledTimes(2);
  });

  it('pages on 5 busy refusals in a minute', () => {
    for (let refusal = 0; refusal < 5; refusal += 1) {
      recordPartnerBusyRefusal('mcp', 'metadata_unavailable');
    }
    flushPublicApiUsage();
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      '[public-api-usage] partner requests refused while busy',
      expect.objectContaining({ route_family: 'mcp', total: 5, metadata_unavailable: 5, error: expect.any(Error) }),
    );
  });

  it('never pages on callers over their own metadata fetch limit, however many', () => {
    for (let minute = 0; minute < 3; minute += 1) {
      for (let refusal = 0; refusal < 20; refusal += 1) {
        recordPartnerBusyRefusal('oauth', 'metadata_rate_limited');
      }
      flushPublicApiUsage();
      vi.advanceTimersByTime(60_000);
    }
    expect(warn).not.toHaveBeenCalled();
    expect(warning).toHaveBeenCalledTimes(3);
    expect(warning).toHaveBeenLastCalledWith(
      '[public-api-usage] partner requests refused while busy',
      expect.objectContaining({ route_family: 'oauth', metadata_rate_limited: 20, busy_minutes_of_last_10: 0 }),
    );
  });

  it('never pages on apps over their own share of heavy reads or body slots, however many', () => {
    for (let minute = 0; minute < 3; minute += 1) {
      for (let refusal = 0; refusal < 20; refusal += 1) {
        recordPartnerBusyRefusal('api', 'app_share');
      }
      flushPublicApiUsage();
      vi.advanceTimersByTime(60_000);
    }
    expect(warn).not.toHaveBeenCalled();
    expect(warning).toHaveBeenLastCalledWith(
      '[public-api-usage] partner requests refused while busy',
      expect.objectContaining({ route_family: 'api', app_share: 20, busy_minutes_of_last_10: 0 }),
    );
  });

  it('pages on busy refusals in 3 of the last 10 minutes, and forgets older minutes', () => {
    for (let minute = 0; minute < 3; minute += 1) {
      recordPartnerBusyRefusal('api', 'lock_timeout');
      flushPublicApiUsage();
      vi.advanceTimersByTime(60_000);
    }
    expect(warning).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      '[public-api-usage] partner requests refused while busy',
      expect.objectContaining({ route_family: 'api', busy_minutes_of_last_10: 3, error: expect.any(Error) }),
    );
    vi.advanceTimersByTime(10 * 60_000);
    recordPartnerBusyRefusal('api', 'lock_timeout');
    flushPublicApiUsage();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warning).toHaveBeenCalledTimes(3);
  });
});
