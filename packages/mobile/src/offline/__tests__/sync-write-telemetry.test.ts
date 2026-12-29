import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { resetLaunchReloadWindowForTests, setJsRestartCount } from '../../lib/launch-reload-window';
import { startSyncWriteTelemetry } from '../sync-write-telemetry';

// The background-write telemetry seam (#5851): the sink the adapter registers,
// and the label the engine leaves on a lock error that escaped a cycle.
const pullWriteTelemetry = vi.hoisted(() => ({
  reporter: null as ((report: Record<string, unknown>) => void) | null,
  unregister: vi.fn(),
}));
const contentionTelemetry = vi.hoisted(() => ({
  reporter: null as ((report: Record<string, unknown>) => void) | null,
  unregister: vi.fn(),
}));
vi.mock('@boardsesh/offline-sync', () => ({
  setPullWriteSettledReporter: (reporter: (report: Record<string, unknown>) => void) => {
    pullWriteTelemetry.reporter = reporter;
    return pullWriteTelemetry.unregister;
  },
  setWriteContentionReporter: (reporter: (report: Record<string, unknown>) => void) => {
    contentionTelemetry.reporter = reporter;
    return contentionTelemetry.unregister;
  },
}));

const addErrorBreadcrumb = vi.fn();
const reportError = vi.fn();
vi.mock('../../lib/error-reporting', () => ({
  addErrorBreadcrumb: (...args: unknown[]) => addErrorBreadcrumb(...args),
  reportError: (...args: unknown[]) => reportError(...args),
}));
const trackMock = vi.fn();
vi.mock('../../lib/analytics', () => ({ track: (...args: unknown[]) => trackMock(...args) }));

beforeEach(() => {
  vi.clearAllMocks();
  contentionTelemetry.reporter = null;
  pullWriteTelemetry.reporter = null;
});

describe('startSyncWriteTelemetry', () => {
  it('leaves only writer labels and timing on the error trail and unregisters on stop', () => {
    const stop = startSyncWriteTelemetry();
    const report = {
      site: 'boardsesh_ticks',
      priority: 'foreground',
      ownerSite: 'snapshot-import',
      ownerHeldMs: 2_600,
      waitMs: 2_500,
      outcome: 'expired',
    };
    contentionTelemetry.reporter?.({ ...report, firstSlowOwnerTimeout: false, payload: 'must stay local' });
    expect(addErrorBreadcrumb).toHaveBeenCalledWith({
      category: 'offline-sync.write-queue',
      message: 'Waited for local writer',
      level: 'warning',
      data: report,
    });
    expect(reportError).not.toHaveBeenCalled();
    expect(trackMock).not.toHaveBeenCalled();
    stop();
    expect(contentionTelemetry.unregister).toHaveBeenCalledTimes(1);
  });

  it('reports a slow writer independently once and keeps leaving sanitized breadcrumbs', () => {
    const stop = startSyncWriteTelemetry();
    const timings = {
      site: 'boardsesh_ticks',
      priority: 'foreground',
      ownerSite: 'snapshot-import',
      ownerHeldMs: 30_000,
      waitMs: 2_500,
      outcome: 'expired',
    };
    contentionTelemetry.reporter?.({ ...timings, firstSlowOwnerTimeout: true, payload: 'must stay local' });
    contentionTelemetry.reporter?.({ ...timings, firstSlowOwnerTimeout: false });
    expect(reportError).toHaveBeenCalledOnce();
    expect(reportError).toHaveBeenCalledWith(expect.any(Error), {
      level: 'warning',
      tags: { source: 'offline-sync', kind: 'slow-write-owner' },
      extra: timings,
    });
    expect(addErrorBreadcrumb).toHaveBeenCalledTimes(2);
    expect(addErrorBreadcrumb).toHaveBeenNthCalledWith(1, expect.objectContaining({ data: timings }));
    expect(trackMock).not.toHaveBeenCalled();
    stop();
  });

  it('reports a contended sync write as one PostHog event and unregisters on stop (#5851)', () => {
    const stop = startSyncWriteTelemetry();
    expect(pullWriteTelemetry.reporter).toBeTypeOf('function');

    pullWriteTelemetry.reporter?.({
      site: 'scope-complete',
      sizing: 'background',
      attempts: 2,
      outcome: 'refused',
      lockSource: 'sqlite',
      payload: 'must stay local',
      elapsedMs: 5_310,
    });

    expect(trackMock).toHaveBeenCalledWith(SHARED_EVENTS.OfflineSyncWriteRetried, {
      site: 'scope-complete',
      sizing: 'background',
      attempts: 2,
      outcome: 'refused',
      lockSource: 'sqlite',
      elapsedMs: 5_310,
      jsRestartCount: null,
    });
    stop();
    expect(pullWriteTelemetry.unregister).toHaveBeenCalledTimes(1);
  });

  // #6689: a sync write that never wins after a reload is the old runtime's orphan.
  it('says how many times this runtime has been restarted on a contended sync write', () => {
    setJsRestartCount(1);
    try {
      const stop = startSyncWriteTelemetry();
      pullWriteTelemetry.reporter?.({
        site: 'deletions-coverage',
        sizing: 'background',
        attempts: 3,
        outcome: 'exhausted',
        lockSource: 'writer_timeout',
        elapsedMs: 15_520,
      });
      stop();
      expect(trackMock).toHaveBeenCalledWith(
        SHARED_EVENTS.OfflineSyncWriteRetried,
        expect.objectContaining({ outcome: 'exhausted', lockSource: 'writer_timeout', jsRestartCount: 1 }),
      );
    } finally {
      resetLaunchReloadWindowForTests();
    }
  });
});
