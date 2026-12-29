import {
  setPullWriteSettledReporter,
  setWriteContentionReporter,
  type PullWriteSettledReport,
} from '@boardsesh/offline-sync';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { track } from '../lib/analytics';
import { addErrorBreadcrumb, reportError } from '../lib/error-reporting';
import { getJsRestartCount } from '../lib/launch-reload-window';

/**
 * A sync write met contention on its first attempt (#5851). elapsedMs covers
 * the entire retry sequence, including queue waits and backoff. A broken
 * reporter must never fail the write.
 */
function reportSyncWriteRetried(report: PullWriteSettledReport): void {
  try {
    track(SHARED_EVENTS.OfflineSyncWriteRetried, {
      site: report.site,
      sizing: report.sizing,
      lockSource: report.lockSource,
      attempts: report.attempts,
      outcome: report.outcome,
      elapsedMs: report.elapsedMs,
      jsRestartCount: getJsRestartCount(),
    });
  } catch (reportError) {
    if (__DEV__) {
      console.warn('[Sync] sync write report failed:', reportError);
    }
  }
}

export function startSyncWriteTelemetry(): () => void {
  const unregisterWriteTelemetry = setPullWriteSettledReporter(reportSyncWriteRetried);
  // These timings describe the in-process queue, not SQLite's native lock.
  // Keep only bounded operation labels and timings, never mutation payloads.
  const unregisterContention = setWriteContentionReporter(
    ({ site, priority, ownerSite, ownerHeldMs, waitMs, outcome, firstSlowOwnerTimeout }) => {
      const timings = { site, priority, ownerSite, ownerHeldMs, waitMs, outcome };
      addErrorBreadcrumb({
        category: 'offline-sync.write-queue',
        message: 'Waited for local writer',
        level: outcome === 'expired' ? 'warning' : 'info',
        data: timings,
      });
      if (firstSlowOwnerTimeout) {
        reportError(new Error('Local write timed out behind a long-running writer'), {
          level: 'warning',
          tags: { source: 'offline-sync', kind: 'slow-write-owner' },
          extra: timings,
        });
      }
    },
  );
  return () => {
    unregisterWriteTelemetry();
    unregisterContention();
  };
}
