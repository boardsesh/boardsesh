import type { SyncProgress } from '@boardsesh/offline-sync';
import {
  beginDiagnosticOperation,
  diagnosticErrorAttributes,
  type DiagnosticOperation,
} from '../lib/mobile-diagnostics';

/** One cycle, not one progress callback: row/chunk counters never emit breadcrumbs. */
export function createSyncDiagnostics(name: string) {
  let operation: DiagnosticOperation | undefined;
  let lastPhase: string | undefined;
  let disposed = false;
  return {
    begin(initialPhase = 'outbox') {
      if (disposed) {
        return;
      }
      operation?.finish('superseded');
      operation = beginDiagnosticOperation('data', name);
      lastPhase = undefined;
      operation.step(initialPhase);
    },
    progress(progress: SyncProgress) {
      if (disposed || !operation) {
        return;
      }
      if (progress.phase === 'idle') {
        const outcome = progress.interrupted ? 'cancelled' : 'success';
        operation.finish(progress.failed ? 'failure' : outcome, {
          completedCount: progress.documentsProcessed,
        });
        operation = undefined;
      } else {
        // The pull client emits a weighted progress bar update just before
        // the snapshot or paged board data. Recording that as "bootstrap"
        // would resend the whole native diagnostic context on every update.
        const { download } = progress;
        if (
          progress.phase === 'bootstrap' &&
          !progress.snapshot &&
          download &&
          (download.phase === 'downloading' || download.phase === 'unpacking')
        ) {
          return;
        }
        const phase = progress.snapshot ? `snapshot_${progress.snapshot.stage}` : progress.phase;
        const transition = `${phase}:${progress.snapshot?.scopeKey ?? ''}`;
        if (transition === lastPhase) {
          return;
        }
        lastPhase = transition;
        operation.step(phase, progress.snapshot ? { downloadScope: progress.snapshot.scopeKey } : undefined);
      }
    },
    error(error: unknown) {
      operation?.finish(
        error instanceof Error && error.name === 'AbortError' ? 'cancelled' : 'failure',
        diagnosticErrorAttributes(error),
      );
      operation = undefined;
    },
    complete() {
      operation?.finish('success');
      operation = undefined;
    },
    dispose() {
      disposed = true;
      operation?.finish('cancelled');
      operation = undefined;
    },
  };
}
