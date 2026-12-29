import type { OfflineBoardScope } from '@boardsesh/offline-sync';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import type { SQLiteDatabase } from 'expo-sqlite';
import { boardDownloadProgress } from '../components/board-discovery/board-offline-state';
import { track } from '../lib/analytics';
import { isOfflineEngineEnabled } from '../lib/offline-engine';
import { forgetDownloadTrigger, forgetOfflineBoardScope, setOfflineBoardEnabled } from '../settings';
import { getSyncStatusSnapshot } from '../sync/sync-status';
import { reportAbandonedDownloadOnDisable } from './abandoned-download-terminals';

/**
 * Turns offline off for a board, from its switch in My Boards or with Stop on its download. The rows and the
 * checkpoint stay, so turning it on again goes on from there: nothing is lost, and nobody has to be asked first.
 */
export async function turnOffOfflineBoard(
  { scope, scopeKey }: { scope: OfflineBoardScope; scopeKey: string },
  { source, progressEnabled, db }: { source: 'manage' | 'task'; progressEnabled: boolean; db: SQLiteDatabase | null },
): Promise<void> {
  // Read the live frame before disabling; telemetry keeps the last visible progress.
  const { isSyncing, progress } = getSyncStatusSnapshot();
  const liveProgress = boardDownloadProgress({
    scopeKey,
    isSyncing,
    currentTable: progress?.currentTable ?? null,
    phase: progress?.phase ?? null,
    download: progress?.download,
    snapshot: progress?.snapshot,
    progressEnabled,
  });
  setOfflineBoardEnabled(scope, false);
  // Drop the offline picker's snapshots for this scope too, so it stops
  // offering a board the user just opted out of.
  forgetOfflineBoardScope(scope);
  // …and its pending download attribution, so a later re-enable is attributed
  // to the tap that actually caused it rather than to this abandoned one.
  forgetDownloadTrigger(scopeKey);
  track(SHARED_EVENTS.OfflineBoardToggled, {
    scopeKey,
    enabled: false,
    source,
    offlineEngineEnabled: isOfflineEngineEnabled(),
  });
  if (liveProgress) {
    track(SHARED_EVENTS.OfflineBoardDownloadCancelled, {
      scopeKey,
      source,
      stage: liveProgress.stage,
      fraction: liveProgress.fraction,
      bytesDone: liveProgress.bytesDone,
      offlineEngineEnabled: isOfflineEngineEnabled(),
    });
  }
  // The funnel's terminal (issue #4452). Turning a board off deletes
  // nothing, so there is no teardown to hang this off — but the scope has
  // just left `syncEnabledBoards`, and pullSync only ever visits enabled
  // scopes, so this download is over for good. Reported and its markers
  // cleared, so a re-enable opens a fresh Started → Completed pair rather
  // than resuming a funnel this tap ended. Without a database the launch
  // sweep reports it.
  if (db) {
    await reportAbandonedDownloadOnDisable(db, scopeKey);
  }
}
