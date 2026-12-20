// Removing a downloaded board's data from this device (issue #3617).
//
// The engine owns the SQL (@boardsesh/offline-sync's removeBoardScopeData); this
// module owns the ORDER, which is the part that can go wrong without any SQL being
// wrong at all.

import type { QueryClient } from '@tanstack/react-query';
import { forgetSprayWallCapability, rememberSprayWallDownloadCapability } from './opened-spray-wall-pins';
import {
  beginScopePurge,
  beginGlobalPurge,
  isSyncInFlight,
  hasPendingClimbWritesForScope,
  purgeNamespaceKey,
  removeBoardScopeData,
  offlineBoardKey,
  parseOfflineBoardKey,
  vacuumDatabase,
  TABLE_CONFIGS,
  BOARD_DATA_TABLES,
  type OfflineBoardScope,
  type OfflineDatabase,
  type ScopeTeardownResult,
} from '@boardsesh/offline-sync';
import {
  getSetting,
  setSetting,
  setOfflineBoardEnabled,
  forgetOfflineBoardScope,
  rememberOfflineBoards,
} from '../settings';
import { getCredentialGeneration } from '../lib/privacy/privacy-cache';
import { reportScopeDownloadAbandoned } from './offline-sync-adapter';
import { reportHandledError } from '../lib/error-reporting';
import { deleteStoredSprayPhoto } from '../lib/spray/spray-photo-store';
import { clearSprayWallPrivateCaches } from '../lib/spray/spray-privacy-cleanup';
import { clearSprayPhotoPending } from './spray-photo-retry';
import { sweepOverlaysForScope } from '../lib/sweep-caches';
import { getDownloadRequest, transitionDownload } from './download-lifecycle';
import { holdDownloadRemoval } from './download-removal';

/** The query keys that read board reference rows, derived from the tables we delete from. */
function boardDataQueryKeys(): readonly (readonly unknown[])[] {
  const keys = BOARD_DATA_TABLES.flatMap((tableName) => TABLE_CONFIGS[tableName]?.invalidateKeys ?? []);
  // Deduplicate: the three board tables deliberately share most of their reader keys.
  const seen = new Set<string>();
  return keys.filter((key) => {
    const id = JSON.stringify(key);
    if (seen.has(id)) {
      return false;
    }
    seen.add(id);
    return true;
  });
}

/**
 * Invalidate everything that could still be holding rows we just deleted. Without
 * this a local-first climb search keeps serving the removed catalog straight out of
 * the React Query cache, and the board looks downloaded when it isn't.
 */
function invalidateBoardReaders(queryClient: QueryClient): void {
  for (const queryKey of boardDataQueryKeys()) {
    void queryClient.invalidateQueries({ queryKey });
  }
  // The "Available offline" signal My Boards reads, and this screen's own measurement.
  void queryClient.invalidateQueries({ queryKey: ['downloadedScopeKeys'] });
  void queryClient.invalidateQueries({ queryKey: ['offlineStorage'] });
}

/**
 * Remove one downloaded board scope: turn its offline toggle off, then delete its
 * rows and every marker describing them.
 *
 * The order is load-bearing.
 *
 * 1. THE SETTING GOES FIRST. `getEnabledBoards()` is read at the top of every sync
 *    cycle, and a cycle fires on any foreground or connectivity change. If the scope
 *    were still listed when the next one ran, the pull client would find no checkpoint
 *    and no scope-complete marker — i.e. a brand-new board — and re-download the whole
 *    catalog on cellular without asking. The user taps Remove, watches the number hit
 *    zero, and watches it climb straight back.
 * 2. `beginScopePurge(namespace)` aborts THIS layout's in-flight pull, so a page
 *    already on the wire can't land after the delete and resurrect rows with a
 *    checkpoint past them. Its release is called from a `finally` — the latch, not
 *    just the epoch bump, is what covers the seconds the delete transaction holds.
 *    It deliberately does NOT abort other boards' downloads, the mutation drain,
 *    the user-data pull or the deletions pull: none of them writes a row this
 *    delete can touch (issue #4370).
 * 3. The retained set is read AFTER step 1, so it's exactly "every scope that must
 *    survive" — this scope has already dropped out of it.
 *
 * Killed between 1 and 4? The setting is gone and the rows remain — benign, because
 * isBoardDownloadedLocally checks the setting first so nothing reads them, and the
 * teardown is idempotent so the next attempt reaps them. The reverse order is the
 * dangerous one.
 */
export async function removeOfflineBoard(params: {
  db: OfflineDatabase;
  queryClient: QueryClient;
  scope: OfflineBoardScope;
}): Promise<ScopeTeardownResult> {
  const { db, queryClient, scope } = params;
  const generation = getCredentialGeneration();
  if (scope.boardType === 'spray' && (await hasPendingClimbWritesForScope(db, scope))) {
    throw new Error('Sync your saved climbs before removing this wall');
  }
  const wasEnabled = getSetting('syncEnabledBoards').includes(offlineBoardKey(scope));
  const capabilityLedger = getSetting('offlineOpenedSprayWallsV1');
  const rememberedBoards = getSetting('offlineBoardsV1').filter(
    (board) =>
      board.boardType === scope.boardType && board.layoutId === scope.layoutId && board.sizeId === scope.sizeId,
  );

  const downloadRequest = getDownloadRequest(offlineBoardKey(scope));
  if (downloadRequest) {
    transitionDownload(downloadRequest, 'deferred', { reason: 'removal-pending' });
  }
  setOfflineBoardEnabled(scope, false, { preserveDownloadRequest: true });
  forgetSprayWallCapability(scope);
  // The offline picker's snapshots for this scope go with the data. Left behind,
  // they'd offer a board whose climbs have just been deleted.
  forgetOfflineBoardScope(scope);
  const releasePurge = beginScopePurge(purgeNamespaceKey(scope));
  const releaseDownloadRemoval = downloadRequest ? holdDownloadRemoval(downloadRequest.requestId) : () => {};
  if (scope.boardType === 'spray') {
    clearSprayWallPrivateCaches(scope.layoutId);
  }

  const retainedScopes = getSetting('syncEnabledBoards')
    .map(parseOfflineBoardKey)
    .filter((parsed): parsed is OfflineBoardScope => parsed !== null);

  let result: ScopeTeardownResult;
  try {
    result = await removeBoardScopeData({
      db,
      scope,
      scopeKey: offlineBoardKey(scope),
      retainedScopes,
      // The download funnel's terminal for a board removed mid-download (issue
      // #4406). It belongs to the teardown because the teardown is what deletes
      // the `scope-started:` marker: after this call nothing can tell an
      // abandoned download from a board that was never downloaded.
      onDownloadAbandoned: reportScopeDownloadAbandoned,
      // The wall photograph, for a spray scope (#5448). The engine reads the key
      // inside its transaction and hands it here; without this the JPEG would
      // outlive every row that names it, in a directory no sweeper walks.
      removeSprayPhoto: deleteStoredSprayPhoto,
    });
  } catch (error) {
    if (
      scope.boardType === 'spray' &&
      generation === getCredentialGeneration() &&
      (await hasPendingClimbWritesForScope(db, scope))
    ) {
      if (wasEnabled) {
        setOfflineBoardEnabled(scope, true, { preserveDownloadRequest: true });
      }
      if (downloadRequest) {
        transitionDownload(downloadRequest, 'deferred', { reason: 'removal-rejected' });
      }
      rememberOfflineBoards(rememberedBoards);
      await rememberSprayWallDownloadCapability(rememberedBoards);
      const currentLedger = getSetting('offlineOpenedSprayWallsV1');
      const oldCapability = capabilityLedger?.walls[offlineBoardKey(scope)];
      if (oldCapability && currentLedger?.userId === capabilityLedger?.userId) {
        setSetting('offlineOpenedSprayWallsV1', {
          ...currentLedger,
          walls: { ...currentLedger.walls, [offlineBoardKey(scope)]: oldCapability },
        });
      }
    }
    if (
      downloadRequest &&
      generation === getCredentialGeneration() &&
      !getSetting('syncEnabledBoards').includes(downloadRequest.scopeKey)
    ) {
      transitionDownload(downloadRequest, 'abandoned', { reason: 'disabled' });
    }
    throw error;
  } finally {
    // Unconditional: a latch left set would block this layout's downloads for the
    // rest of the app session.
    releasePurge();
    releaseDownloadRemoval();
  }
  if (downloadRequest && generation === getCredentialGeneration()) {
    transitionDownload(downloadRequest, 'abandoned', { reason: 'removed' });
  }

  // The wall's pending-photo marker (#5448). `scopeSyncMetaKeys` cannot carry it:
  // that list is derived from the scope key, and this marker is keyed by layout
  // id. Left behind, its attempt count carries into the next download of the same
  // wall and could spend the retry budget before the first try.
  if (scope.boardType === 'spray') {
    try {
      await clearSprayPhotoPending(db, scope.layoutId);
    } catch (error) {
      reportHandledError(error, { tags: { source: 'offline-sync', kind: 'spray-photo-pending-clear' } });
    }
  }

  // The rendered PNGs for this board are cache, not data, so they are swept
  // AFTER the rows are gone and never allowed to change the teardown result —
  // same posture as compactOfflineDatabase. Remove is a reclaim-space action and
  // the art re-renders locally in tens of milliseconds, no network, so leaving it
  // behind would just be the leftover this screen exists to reap.
  try {
    await sweepOverlaysForScope(scope);
  } catch (error) {
    reportHandledError(error, { tags: { source: 'offline-sync', kind: 'scope-overlay-sweep' } });
  }

  invalidateBoardReaders(queryClient);
  return result;
}

/** What a compaction attempt actually did. `deferred` never touched the database. */
export type CompactionOutcome = 'truncated' | 'not-truncated' | 'deferred';

/**
 * Hand the freed pages back to the filesystem.
 *
 * Kept separate from the teardowns above, and best-effort by design: the teardown
 * transactions have already committed, so a failure here means "the data is gone but
 * the file didn't shrink" — never data loss. That's worth reporting (a persistent
 * failure means users can't actually reclaim space) but never worth surfacing as an
 * error that implies the removal didn't work. Runs once after all teardowns, not per
 * scope: it rebuilds the entire file each time.
 *
 * VACUUM takes an exclusive lock for 5-20s on a 200-400MB database, and a snapshot
 * import that meets it raises SQLITE_BUSY — which the bootstrap retry ladder charges
 * as a structural failure, two of which strand a board on the paged crawl. Before
 * #4370 a removal's global epoch bump guaranteed every in-flight import had already
 * bailed for free before this ran; now that a removal spares the other boards, the
 * two calling surfaces need different answers:
 *
 *  - `deferWhileSyncing: true` (the automatic post-removal compaction) returns
 *    'deferred' without touching the database while a cycle is in flight. The
 *    storage figure not moving is exactly what the reclaimable banner and the manual
 *    Compact button already exist for.
 *  - `deferWhileSyncing: false` (the deliberate, spinner-backed Compact button) bumps
 *    the GLOBAL epoch first, so in-flight cycles abort cleanly — no burned attempt,
 *    resumed from checkpoints next cycle — which is what db/vacuum.ts has always
 *    required.
 */
export async function compactOfflineDatabase(
  db: OfflineDatabase,
  options: { deferWhileSyncing: boolean },
): Promise<CompactionOutcome> {
  if (options.deferWhileSyncing && isSyncInFlight()) {
    return 'deferred';
  }
  beginGlobalPurge('compaction');
  try {
    // False = the rebuild landed but a reader blocked the WAL truncation, so the file
    // may not have shrunk as far as it should. Same user-facing story as a throw
    // (the data is gone, the number may not have moved), so it's reported the same way.
    const truncated = await vacuumDatabase(db);
    if (!truncated) {
      // A warning, not an error: the VACUUM landed and the rows are gone — a
      // reader simply held the WAL open, which on a connection the whole app
      // shares is routine and self-corrects at the next checkpoint. It used to
      // arrive as an `error`-level SQLITE_LOCKED exception from inside
      // vacuumDatabase instead (Sentry BOARDSESH-D7), which read as a broken
      // database when nothing was broken. Still reported: a PERSISTENT failure
      // means users cannot actually reclaim space.
      reportHandledError(new Error('wal_checkpoint(TRUNCATE) was busy after VACUUM; -wal not truncated'), {
        level: 'warning',
        tags: { source: 'offline-sync', kind: 'vacuum' },
      });
    }
    return truncated ? 'truncated' : 'not-truncated';
  } catch (error) {
    reportHandledError(error, { tags: { source: 'offline-sync', kind: 'vacuum' } });
    return 'not-truncated';
  }
}
