// The global half of a pull: the server's tombstone stream, applied page by page.
// Runs before the table pulls, and in every cycle that runs at all, a held
// background one included (see mutation-queue/background-guard.ts).
import type { OfflineDatabase } from '../database';
import type { SyncCursorInput, SyncDeletionsResult } from '../types';
import { PAGE_LIMIT, TABLE_CONFIGS } from './table-config';
import { DELETIONS_CHECKPOINT_KEY, getCheckpoint, setCheckpoint } from './checkpoints';
import { runPullWrite } from './pull-write';
import { applyCompositeTombstone } from './composite-tombstone';
import { removeClimbFromHoldIndex } from '../holds-index/hold-index';
import { hasLostHold, shouldYield } from '../mutation-queue/background-guard';
import { HoldEndedError, stopWithHold } from '../db/stop-with-hold';
import { hasPurgeLanded, isSigningOut, type PurgeToken } from '../mutation-queue/drainer';
import type { BoardScopeKey, InvalidateKeys } from './invalidate-keys';
import type { InvalidationBatch } from './invalidation-batch';

export const SYNC_DELETIONS_QUERY = `
  query SyncDeletions($cursor: SyncCursorInput, $limit: Int! = ${PAGE_LIMIT}) {
    syncDeletions(cursor: $cursor, limit: $limit) {
      deletions {
        tableName
        recordId
        deletedAt
      }
      cursor {
        updatedAt
        syncSeq
      }
      hasMore
    }
  }
`;

/**
 * Rows a tombstone has just removed, with the columns their table asked to keep
 * (`TableSyncConfig.captureOnDelete`).
 *
 * The deletion processor deletes by primary key and owns no filesystem, so this
 * is how a platform learns that a wall's photograph is now unreferenced. Fired
 * AFTER the page commits, for the same reason `onDocumentsPulled` is: a row the
 * transaction rolled back still has its file.
 *
 * May throw; the caller swallows it, because an orphaned file is not a reason to
 * stop applying tombstones.
 */
export type RowsDeletedSink = (info: {
  tableName: string;
  rows: Record<string, unknown>[];
  db: OfflineDatabase;
}) => void | Promise<void>;

/** Wall identity is exact; renderer queries append viewer/version arguments. */
export function invalidateDeletedSprayWalls(invalidations: InvalidationBatch, rows: Record<string, unknown>[]): void {
  for (const row of rows) {
    if (typeof row.layout_id === 'number') {
      invalidations.addFilters({ queryKey: ['sprayWallByLayout', row.layout_id], exact: true });
    }
    if (typeof row.board_uuid === 'string') {
      for (const namespace of ['sprayWallRenderData', 'sprayWallWithVersions']) {
        invalidations.addFilters({ queryKey: [namespace, row.board_uuid] });
      }
    }
  }
}

export async function processDeletions(
  db: OfflineDatabase,
  /** The cycle's batch; pullSync flushes it with the user tables. */
  invalidations: InvalidationBatch,
  graphqlFetch: <T>(query: string, variables?: Record<string, unknown>) => Promise<T>,
  /** The purge token pullSync captured at CYCLE start — see `cycleAborted` there. */
  purgeToken: PurgeToken,
  onProgress?: (documentsProcessed: number) => void,
  onRowsDeleted?: RowsDeletedSink,
): Promise<{ reachedTail: boolean }> {
  const checkpointKey = DELETIONS_CHECKPOINT_KEY;
  const checkpoint = await getCheckpoint(db, checkpointKey);

  let cursor: SyncCursorInput | undefined = checkpoint
    ? { updatedAt: checkpoint.updatedAt, syncSeq: checkpoint.syncSeq }
    : undefined;
  const epochCursor: SyncCursorInput = { updatedAt: '1970-01-01T00:00:00.000Z', syncSeq: '0' };
  let totalProcessed = 0;

  class DeletionPageAbortedError extends Error {}

  // See syncTable: catch a wipe that ran while a page was on the wire, and why the
  // token is the cycle's rather than one captured here.
  //
  // GLOBAL, no namespace: the tombstone stream and its cursor are user-wide, and
  // removeBoardScopeData touches neither. A board removal must not stop this.

  let hasMore = true;
  while (hasMore) {
    // Sign-out is wiping local data: stop before this page writes the old
    // user's rows back (mirrors the drainer's guard).
    if (isSigningOut() || hasPurgeLanded(purgeToken) || shouldYield()) {
      return { reachedTail: false };
    }
    const response = await graphqlFetch<{ syncDeletions: SyncDeletionsResult }>(SYNC_DELETIONS_QUERY, {
      cursor,
      limit: PAGE_LIMIT,
    });
    const result = response.syncDeletions;

    if (isSigningOut() || hasPurgeLanded(purgeToken) || shouldYield()) {
      return { reachedTail: false };
    }

    // Empty page can't advance the cursor; break to avoid an infinite loop if
    // the backend returns deletions:[] with hasMore:true (I2).
    if (result.deletions.length === 0) {
      break;
    }

    // Apply one fetched page and its cursor atomically. The old one-autocommit-
    // per-tombstone path made a large replay expensive and exposed a crash gap:
    // some rows could be deleted while the page checkpoint stayed behind. One
    // exclusive transaction gives SQLite one lock/commit per page and ensures a
    // failed tombstone rolls the entire page back for a clean retry.
    // What the page has to tell the UI, queued once the page has committed.
    const pageInvalidations: { keys: InvalidateKeys; board?: BoardScopeKey }[] = [];
    // Rows the page actually removed, per table, with the columns that table
    // asked to keep. Filled inside the transaction, used after it commits.
    const pageDeletedRows = new Map<string, Record<string, unknown>[]>();
    try {
      await runPullWrite(
        db,
        (connection) =>
          stopWithHold(connection, hasLostHold, async (transaction) => {
            // A retried attempt starts from a rollback: nothing it found was deleted.
            pageInvalidations.length = 0;
            pageDeletedRows.clear();
            // Expo opens this wrapper with deferred BEGIN: entering the callback is
            // NOT writer-lock ownership — `beginImmediateWrite` inside runPullWrite is
            // what takes it, before the first statement below rather than because of
            // it. Re-writing the page's current cursor (or creating the epoch cursor on
            // page one) then runs with the writer lock already held, so it still
            // waits behind a purge and the guard after it still rolls this write back
            // if the purge won.
            // If we won, a purge cannot finish until this transaction commits or
            // rolls back. This closes the queue gap where a stale page could otherwise
            // commit after a wipe that landed between callback entry and first DELETE.
            await setCheckpoint(transaction, checkpointKey, cursor ?? epochCursor);
            if (isSigningOut() || hasPurgeLanded(purgeToken) || shouldYield()) {
              throw new DeletionPageAbortedError();
            }

            for (const deletion of result.deletions) {
              const config = TABLE_CONFIGS[deletion.tableName];
              if (!config) {
                continue;
              }

              const pkColumns = config.primaryKeyColumns;

              // Resurrection guard: a tombstone must not delete a row NEWER than the
              // deletion (delete-then-re-add on another device — the re-added row and
              // the stale tombstone can arrive in the same pull). Rows the tombstone
              // post-dates are deleted; ties delete too (same-transaction recreate),
              // which converges because deletions are applied BEFORE the table pulls.
              const hasUpdatedAt = config.localColumns.includes('updated_at');
              const guardClause = hasUpdatedAt ? ' AND (updated_at IS NULL OR updated_at <= ?)' : '';
              const guardParams = hasUpdatedAt ? [deletion.deletedAt] : [];
              let rowsDeleted = 0;
              // Set for a deleted climb: the one board whose lists lost a row.
              let changedBoard: BoardScopeKey | undefined;

              if (pkColumns.length === 1) {
                // Read what the platform will need once the row is gone. Only the
                // single-key branch: `captureOnDelete` exists for `spray_walls`,
                // whose key is one column, and a composite-key table would need the
                // same split the DELETE below does — add it there when one asks.
                let captured: Record<string, unknown> | null = null;
                // A climb leaves the device-derived holds index with it (below). Its
                // postings are per (board, layout), so read those now, before the row
                // is gone.
                const deletedClimb =
                  deletion.tableName === 'board_climbs'
                    ? await transaction.getFirstAsync<{ board_type: string | null; layout_id: number | null }>(
                        'SELECT board_type, layout_id FROM board_climbs WHERE uuid = ?',
                        [deletion.recordId],
                      )
                    : null;
                if (config.captureOnDelete && config.captureOnDelete.length > 0) {
                  captured = await transaction.getFirstAsync<Record<string, unknown>>(
                    `SELECT ${config.captureOnDelete.join(', ')} FROM ${deletion.tableName} WHERE ${pkColumns[0]} = ?`,
                    [deletion.recordId],
                  );
                }
                const deleteResult = await transaction.runAsync(
                  `DELETE FROM ${deletion.tableName} WHERE ${pkColumns[0]} = ?${guardClause}`,
                  [deletion.recordId, ...guardParams],
                );
                rowsDeleted = deleteResult?.changes ?? 0;
                if (deletedClimb?.board_type && deletedClimb.layout_id !== null) {
                  changedBoard = { boardType: deletedClimb.board_type, layoutId: deletedClimb.layout_id };
                }
                // Local cascade: the server's whole-playlist delete cascades
                // playlist_climbs in Postgres but deliberately emits NO child
                // tombstones (see 0144's NULL-parent guard), and the local SQLite has
                // no FK cascade — without this, a deleted playlist's climb rows would
                // accumulate as invisible orphans forever. Gated on the parent delete
                // actually removing a row so a resurrection-guarded (stale) playlist
                // tombstone doesn't strip a live playlist's climbs.
                if (deletion.tableName === 'playlists' && (deleteResult?.changes ?? 0) > 0) {
                  await transaction.runAsync(`DELETE FROM playlist_climbs WHERE playlist_uuid = ?`, [
                    deletion.recordId,
                  ]);
                }
                // Same local cascade for the device-derived holds index: nothing on
                // the server tombstones it, because the server never sent it. Gated
                // the same way, so a resurrection-guarded tombstone keeps a live
                // climb indexed.
                if (deletedClimb?.board_type && deletedClimb.layout_id !== null && (deleteResult?.changes ?? 0) > 0) {
                  await removeClimbFromHoldIndex(transaction, {
                    uuid: deletion.recordId,
                    boardType: deletedClimb.board_type,
                    layoutId: deletedClimb.layout_id,
                  });
                }
                // Only when the row really went: a resurrection-guarded tombstone
                // leaves a live row behind, and deleting its photograph would blank
                // a wall the device still has.
                if (captured && (deleteResult?.changes ?? 0) > 0) {
                  const rows = pageDeletedRows.get(deletion.tableName) ?? [];
                  rows.push(captured);
                  pageDeletedRows.set(deletion.tableName, rows);
                }
              } else {
                // Backend encodes composite PKs as exactly N colon-separated segments
                // matching primaryKeyColumns order (e.g. "kilter:uuid:40" for
                // board_climb_stats with PK [board_type, climb_uuid, angle]). The split
                // must produce exactly pkColumns.length parts — if not, skip the deletion
                // rather than silently deleting the wrong row.
                const recordIdParts = deletion.recordId.split(':');
                if (recordIdParts.length !== pkColumns.length) {
                  console.warn(
                    `[Sync] Skipping deletion: expected ${pkColumns.length} PK parts for ${deletion.tableName}, got ${recordIdParts.length} from "${deletion.recordId}"`,
                  );
                  continue;
                }
                const key = { keyParts: recordIdParts, keyColumns: pkColumns, guardClause, guardParams };
                rowsDeleted = await applyCompositeTombstone(transaction, deletion, key);
                // A stats or grade row hangs off a climb, and the server deletes them
                // ahead of it, so the climb is normally still here to say which board
                // this was. Without it a deleted wall climb with one ascent would
                // refresh every board's lists through its stats tombstone. Only read
                // for a row that was really removed: most of these name boards the
                // device never held.
                const climbUuid = recordIdParts[pkColumns.indexOf('climb_uuid')];
                if (config.isPerBoard && rowsDeleted > 0 && climbUuid !== undefined) {
                  const climb = await transaction.getFirstAsync<{
                    board_type: string | null;
                    layout_id: number | null;
                  }>('SELECT board_type, layout_id FROM board_climbs WHERE uuid = ?', [climbUuid]);
                  if (climb?.board_type && climb.layout_id !== null) {
                    changedBoard = { boardType: climb.board_type, layoutId: climb.layout_id };
                  }
                }
              }

              // Board tombstones go to every device, for every board (#6302), in
              // volume: a fresh install replays thousands of stats rows for boards it
              // never held. One that removes nothing here says nothing, where it used
              // to refetch every climb list on screen. The price is a board that is
              // not downloaded: its lists come from the network, and a climb deleted
              // there now stays until the list goes stale, like any other change made
              // on the server. A user-table tombstone always counts. Those are the
              // climber's own rows, few, and can be on screen from the network without
              // ever having been pulled into SQLite.
              if (config.isPerBoard && rowsDeleted === 0) {
                continue;
              }
              pageInvalidations.push({ keys: config.invalidateKeys, board: changedBoard });
            }

            // A purge/background transition may start while we hold the writer lock.
            // Roll back before publishing the page cursor so the purge can take the
            // lock next; if it starts after this guard, it necessarily runs after our
            // commit and clears this cursor itself.
            if (isSigningOut() || hasPurgeLanded(purgeToken) || shouldYield()) {
              throw new DeletionPageAbortedError();
            }
            await setCheckpoint(transaction, checkpointKey, result.cursor);
          }),
        { site: 'deletions-page' },
      );
    } catch (error) {
      if (error instanceof DeletionPageAbortedError || error instanceof HoldEndedError) {
        return { reachedTail: false };
      }
      throw error;
    }

    // The rows this page removed, handed over now that the delete is durable.
    // Never fatal: an orphaned file is a wasted megabyte, and refusing to apply
    // the rest of the tombstone stream over one would be far worse.
    if (onRowsDeleted) {
      for (const [tableName, rows] of pageDeletedRows) {
        try {
          await onRowsDeleted({ tableName, rows, db });
        } catch {
          // The next prune reclaims it.
        }
      }
    }

    const deletedWalls = pageDeletedRows.get('spray_walls');
    if (deletedWalls) {
      invalidateDeletedSprayWalls(invalidations, deletedWalls);
    }

    // Queue as soon as this page commits, not at the stream tail: page N can
    // commit and advance its checkpoint, then a later request can fail. The
    // retry resumes after page N, so keys only gathered at the tail would leave
    // those deleted rows in React Query for the rest of the app process. The
    // cycle flushes the batch on every exit, a throw included.
    for (const { keys, board } of pageInvalidations) {
      invalidations.add(keys, board);
    }

    totalProcessed += result.deletions.length;
    onProgress?.(totalProcessed);

    cursor = { updatedAt: result.cursor.updatedAt, syncSeq: result.cursor.syncSeq };
    hasMore = result.hasMore;
  }

  // Both loop exits mean the server has nothing more past this cursor. Only THIS
  // outcome licenses stamping the coverage marker: a pull that was backgrounded on
  // its first page must not claim a full retention window (mirrors syncTable).
  return { reachedTail: true };
}
