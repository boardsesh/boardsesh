import { describe, expect, it, vi } from 'vitest';
import { AppleAnalyticsError, type AnalyticsResource } from '../lib/apple-analytics-client.ts';
import { crashMonitorMarkdown, monitorAppleCrashes, type AnalyticsReader } from '../lib/apple-crash-monitor.ts';
import { monitorArguments } from '../mobile-store-crash-monitor.ts';

const appId = '6761350784';
const now = new Date('2026-12-15T12:00:00Z');
const headers = 'Date\tApp Name\tApp Apple Identifier\tApp Version\tDevice\tPlatform Version\tCrashes\tUnique Devices';
const resource = (type: string, id: string, attributes: Record<string, unknown>): AnalyticsResource => ({
  type,
  id,
  attributes,
});
const request = resource('analyticsReportRequests', 'request', {
  accessType: 'ONGOING',
  stoppedDueToInactivity: false,
});
const report = resource('analyticsReports', 'report', { name: 'App Crashes' });
const instance = (id = 'instance', processingDate = '2026-12-15') =>
  resource('analyticsReportInstances', id, { granularity: 'DAILY', processingDate });
const segment = (id = 'segment') => resource('analyticsReportSegments', id, {});
const reportText = (crashes = 8, date = '2026-12-14', os = 'iOS 17.6.1', version = '2.8.3') =>
  `${headers}\n${date}\tBoardsesh\t${appId}\t${version}\tiPhone\t${os}\t${crashes}\t5\n`;

function reader(overrides: Partial<AnalyticsReader> = {}): AnalyticsReader {
  return {
    single: vi.fn(async () => resource('apps', appId, { bundleId: 'com.boardsesh.app' })),
    collection: vi.fn(async (path: string) => {
      if (path.endsWith('/analyticsReportRequests')) {
        return [request];
      }
      if (path.endsWith('/reports')) {
        return [report];
      }
      if (path.includes('/instances?')) {
        return [instance()];
      }
      if (path.endsWith('/segments')) {
        return [segment()];
      }
      throw new Error('Unexpected test endpoint.');
    }),
    download: vi.fn(async () => reportText()),
    initialize: vi.fn(async () => {}),
    ...overrides,
  };
}

describe('Apple crash coverage evaluation', () => {
  it('alerts on reported crashes for older and newer operating systems alike', async () => {
    for (const os of ['iOS 17.6.1', 'iOS 27.2', 'macOS 27.2']) {
      const result = await monitorAppleCrashes(reader({ download: async () => reportText(8, '2026-12-14', os) }), {
        appId,
        now,
      });
      expect(result.state).toBe('crashes-observed');
      expect(result.failed).toBe(true);
      expect(result.reportedCrashes).toBe(8);
      expect(result.alertCohorts).toEqual([{ appVersion: '2.8.3', platformVersion: os, crashes: 8 }]);
    }
  });

  it('uses a configurable count threshold without inventing a crash rate', async () => {
    const result = await monitorAppleCrashes(reader(), { appId, now, crashCountThreshold: 10 });
    expect(result.state).toBe('below-alert-threshold');
    expect(result.failed).toBe(false);
    expect(result.reportedCrashes).toBe(8);
    expect(result).not.toHaveProperty('crashRate');
    expect(result.limitations.join(' ')).toContain('not crash rates');
  });

  it('labels returned zero counts narrowly without claiming fleet health', async () => {
    const result = await monitorAppleCrashes(reader({ download: async () => reportText(0) }), { appId, now });
    expect(result.state).toBe('no-crashes-in-returned-data');
    expect(result.message).toContain('not proof');
  });

  it.each([
    ['not-requested', []],
    ['request-inactive', [{ ...request, attributes: { accessType: 'ONGOING', stoppedDueToInactivity: true } }]],
  ])('fails visibly when report access is %s', async (state, requests) => {
    const service = reader({ collection: async () => requests });
    const result = await monitorAppleCrashes(service, { appId, now });
    expect(result.state).toBe(state);
    expect(result.failed).toBe(true);
    expect(result.reportedCrashes).toBeNull();
    expect(service.initialize).not.toHaveBeenCalled();
  });

  it('creates an ongoing request only for explicit initialization and still reports unavailable data', async () => {
    const service = reader({ collection: async () => [] });
    const result = await monitorAppleCrashes(service, { appId, now, initializeReports: true });
    expect(service.initialize).toHaveBeenCalledWith(appId);
    expect(result.state).toBe('awaiting-report');
    expect(result.failed).toBe(true);
    expect(result.message).toContain('1–2 days');
  });

  it('does not create a request when an ongoing request is already active', async () => {
    const service = reader();
    await monitorAppleCrashes(service, { appId, now, initializeReports: true });
    expect(service.initialize).not.toHaveBeenCalled();
  });

  it.each(['forbidden', 'authentication-failed', 'transport-error', 'schema-error'] as const)(
    'never turns %s into zero crashes',
    async (state) => {
      const service = reader({
        collection: async () => {
          throw new AppleAnalyticsError(state, 'Access unavailable.');
        },
      });
      const result = await monitorAppleCrashes(service, { appId, now });
      expect(result.state).toBe(state);
      expect(result.failed).toBe(true);
      expect(result.reportedCrashes).toBeNull();
    },
  );

  it('fails closed on absent reports, instances or segments and on suppressed rows', async () => {
    for (const missing of ['/reports', '/instances?', '/segments']) {
      const base = reader();
      const service = reader({
        collection: async (path, type) => (path.includes(missing) ? [] : base.collection(path, type)),
      });
      const result = await monitorAppleCrashes(service, { appId, now });
      expect(result.failed).toBe(true);
      expect(result.reportedCrashes).toBeNull();
      expect(['awaiting-report', 'insufficient-or-suppressed-data']).toContain(result.state);
    }
    const result = await monitorAppleCrashes(reader({ download: async () => `${headers}\n` }), { appId, now });
    expect(result.state).toBe('insufficient-or-suppressed-data');
    expect(result.failed).toBe(true);
  });

  it('detects stale processing and stale event coverage independently', async () => {
    const base = reader();
    const processing = await monitorAppleCrashes(
      reader({
        collection: async (path, type) =>
          path.includes('/instances?') ? [instance('old', '2026-12-11')] : base.collection(path, type),
      }),
      { appId, now },
    );
    expect(processing.state).toBe('stale');
    expect(processing.reportedCrashes).toBeNull();
    const events = await monitorAppleCrashes(reader({ download: async () => reportText(8, '2026-12-09') }), {
      appId,
      now,
    });
    expect(events.state).toBe('stale');
    expect(events.failed).toBe(true);
    expect(events.reportedCrashes).toBe(8);
  });

  it.each([
    ['header-only newest instance', `${headers}\n`, '2026-12-14', '2026-12-13', 'insufficient-or-suppressed-data'],
    ['out-of-window correction above stale data', reportText(0, '2026-11-01'), '2026-12-11', '2026-12-11', 'stale'],
    [
      'out-of-window correction above recent data',
      reportText(0, '2026-11-01'),
      '2026-12-14',
      '2026-12-13',
      'insufficient-or-suppressed-data',
    ],
  ])(
    'does not claim current coverage from a %s',
    async (_scenario, newestReport, olderProcessingDate, olderEventDate, expectedState) => {
      const base = reader();
      const service = reader({
        collection: async (path, type) => {
          if (path.includes('/instances?')) {
            return [instance('latest'), instance('older', olderProcessingDate)];
          }
          if (path.includes('/latest/segments')) {
            return [segment('latest')];
          }
          if (path.includes('/older/segments')) {
            return [segment('older')];
          }
          return base.collection(path, type);
        },
        download: async (item) => (item.id === 'latest' ? newestReport : reportText(0, olderEventDate)),
      });
      const result = await monitorAppleCrashes(service, { appId, now });
      expect(result.state).toBe(expectedState);
      expect(result.failed).toBe(true);
      expect(result.latestProcessingDate).toBe(olderProcessingDate);
      expect(result.latestEventDate).toBe(olderEventDate);
      expect(result.reportedCrashes).toBe(0);
    },
  );

  it('assembles a header-only segment with its meaningful sibling before judging freshness', async () => {
    const base = reader();
    const download = vi.fn(async (item: AnalyticsResource) => (item.id === 'empty' ? `${headers}\n` : reportText(0)));
    const result = await monitorAppleCrashes(
      reader({
        collection: async (path, type) =>
          path.endsWith('/segments') ? [segment('empty'), segment('meaningful')] : base.collection(path, type),
        download,
      }),
      { appId, now },
    );
    expect(download).toHaveBeenCalledTimes(2);
    expect(result.state).toBe('no-crashes-in-returned-data');
    expect(result.failed).toBe(false);
    expect(result.latestProcessingDate).toBe('2026-12-15');
  });

  it('assembles every segment before replacing corrected event dates', async () => {
    const base = reader();
    const download = vi.fn(async (item: AnalyticsResource) => {
      if (item.id === 'old-a') {
        return reportText(20);
      }
      if (item.id === 'old-b') {
        return reportText(3, '2026-12-13');
      }
      return reportText(1);
    });
    const service = reader({
      collection: async (path, type) => {
        if (path.includes('/instances?')) {
          return [instance('old', '2026-12-14'), instance('new')];
        }
        if (path.includes('/old/segments')) {
          return [segment('old-a'), segment('old-b')];
        }
        if (path.includes('/new/segments')) {
          return [segment('new-a')];
        }
        return base.collection(path, type);
      },
      download,
    });
    const result = await monitorAppleCrashes(service, { appId, now });
    expect(download).toHaveBeenCalledTimes(3);
    expect(result.reportedCrashes).toBe(4);
    expect(result.cohorts).toEqual([{ appVersion: '2.8.3', platformVersion: 'iOS 17.6.1', crashes: 4 }]);
  });

  it('rejects mismatched app identity, incomplete request state and future event dates', async () => {
    const wrong = await monitorAppleCrashes(
      reader({ single: async () => resource('apps', '123', { bundleId: 'other' }) }),
      { appId, now },
    );
    expect(wrong.state).toBe('schema-error');
    const incomplete = await monitorAppleCrashes(
      reader({ collection: async () => [{ ...request, attributes: { accessType: 'ONGOING' } }] }),
      { appId, now },
    );
    expect(incomplete.state).toBe('schema-error');
    const future = await monitorAppleCrashes(reader({ download: async () => reportText(1, '2026-12-16') }), {
      appId,
      now,
    });
    expect(future.state).toBe('schema-error');
  });

  it('escapes cohort text and retains the limitations in the summary', async () => {
    const result = await monitorAppleCrashes(
      reader({ download: async () => reportText(8, '2026-12-14', 'iOS 27', '2.8|<tag>') }),
      { appId, now },
    );
    const summary = crashMonitorMarkdown(result);
    expect(summary).toContain('2.8\\|&lt;tag&gt;');
    expect(summary).toContain('opted-in');
    expect(summary).toContain('not crash rates');
    expect(summary).not.toContain('Unique Devices |');
  });

  it('requires valid bounded monitoring options', async () => {
    await expect(monitorAppleCrashes(reader(), { appId, now, crashCountThreshold: 0 })).rejects.toThrow('Invalid');
    await expect(monitorAppleCrashes(reader(), { appId, now, lookbackDays: 100 })).rejects.toThrow('Invalid');
    expect(monitorArguments(['--initialize-reports', '--crash-count-threshold', '5']).initializeReports).toBe(true);
    expect(monitorArguments([]).initializeReports).toBeUndefined();
    expect(() => monitorArguments(['--unknown', '1'])).toThrow('Unknown');
  });
});
