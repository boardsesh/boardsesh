// The delete half of a snapshot import: local rows the artifact should hold and
// doesn't. One unbatched transaction, so it never starts while the app is away.

import type { SqlExecutor } from '../database';
import { deferToForeground, isHeldInBackground } from '../mutation-queue/background-guard';
import type { OfflineBoardScope } from '../offline-board-key';
import { climbsScopeFilter, isSizeScopedBoard } from './board-scope-sql';
import type { SyncCheckpoint } from './checkpoints';
import type { SnapshotTableName } from './snapshot-manifest';
import { SnapshotYieldedError } from './snapshot-transaction';

function checkpointLeqSql(columnPrefix: string): string {
  return `(${columnPrefix}updated_at < ? OR (${columnPrefix}updated_at = ? AND ${columnPrefix}sync_seq <= ?))`;
}

function checkpointLeqParams(checkpoint: SyncCheckpoint): (string | number)[] {
  return [checkpoint.updatedAt, checkpoint.updatedAt, checkpoint.syncSeq];
}

/**
 * Reconcile now, or leave it for when the app is in front.
 *
 * Two DELETEs over whole tables can take seconds on a layout the phone already
 * has rows of, and half a second is all there is once the system card ends. A
 * layout with no rows has nothing to delete, which is every first download, so
 * that one goes on with the phone locked. Call it inside the transaction: rows
 * another writer adds can't slip in between.
 */
export async function reconcileOrDefer(
  txn: SqlExecutor,
  scope: OfflineBoardScope,
  scopeKey: string,
  watermarks: Record<SnapshotTableName, SyncCheckpoint>,
  snapshotAlias: string,
): Promise<void> {
  if (isHeldInBackground()) {
    // An index seek. Both DELETEs only touch rows of a climb in this layout.
    const local = await txn.getFirstAsync(
      'SELECT 1 FROM main.board_climbs WHERE board_type = ? AND layout_id = ? LIMIT 1',
      [scope.boardType, scope.layoutId],
    );
    if (!local) {
      return;
    }
    // Again: the app can have come back during the read.
    if (isHeldInBackground()) {
      deferToForeground(scopeKey);
      throw new SnapshotYieldedError();
    }
  }
  await reconcileScope(txn, scope, watermarks, snapshotAlias);
}

async function reconcileScope(
  txn: SqlExecutor,
  scope: OfflineBoardScope,
  watermarks: Record<SnapshotTableName, SyncCheckpoint>,
  snapshotAlias: string,
): Promise<void> {
  const mainClimbScope = climbsScopeFilter(scope, 'main_climb.');
  const snapshotClimbScope = climbsScopeFilter(scope, 'snapshot_climb.');

  const sizeScoped = isSizeScopedBoard(scope.boardType);
  const localStatsSize = sizeScoped
    ? ' AND main_climb.compatible_size_ids IS NOT NULL AND EXISTS (SELECT 1 FROM json_each(main_climb.compatible_size_ids) WHERE value = ?)'
    : '';
  const snapshotStatsSize = sizeScoped
    ? ' AND snapshot_climb.compatible_size_ids IS NOT NULL AND EXISTS (SELECT 1 FROM json_each(snapshot_climb.compatible_size_ids) WHERE value = ?)'
    : '';

  const statsParams: (string | number)[] = [
    scope.boardType,
    ...checkpointLeqParams(watermarks.board_climb_stats),
    scope.boardType,
    scope.layoutId,
  ];
  if (sizeScoped) {
    statsParams.push(scope.sizeId);
  }
  statsParams.push(scope.boardType, scope.layoutId);
  if (sizeScoped) {
    statsParams.push(scope.sizeId);
  }

  await txn.runAsync(
    `DELETE FROM main.board_climb_stats AS main_stats
     WHERE main_stats.board_type = ?
       AND ${checkpointLeqSql('main_stats.')}
       AND EXISTS (
         SELECT 1 FROM main.board_climbs main_climb
         WHERE main_climb.uuid = main_stats.climb_uuid
           AND main_climb.board_type = ?
           AND main_climb.layout_id = ?${localStatsSize}
       )
       AND NOT EXISTS (
         SELECT 1 FROM ${snapshotAlias}.board_climb_stats snapshot_stats
         WHERE snapshot_stats.board_type = main_stats.board_type
           AND snapshot_stats.climb_uuid = main_stats.climb_uuid
           AND snapshot_stats.angle = main_stats.angle
           AND EXISTS (
             SELECT 1 FROM ${snapshotAlias}.board_climbs snapshot_climb
             WHERE snapshot_climb.uuid = snapshot_stats.climb_uuid
               AND snapshot_climb.board_type = ?
               AND snapshot_climb.layout_id = ?${snapshotStatsSize}
           )
       )`,
    statsParams,
  );

  await txn.runAsync(
    `DELETE FROM main.board_climbs AS main_climb
     WHERE ${mainClimbScope.sql}
       AND ${checkpointLeqSql('main_climb.')}
       AND NOT EXISTS (
         SELECT 1 FROM ${snapshotAlias}.board_climbs snapshot_climb
         WHERE snapshot_climb.uuid = main_climb.uuid
           AND ${snapshotClimbScope.sql}
       )`,
    [...mainClimbScope.params, ...checkpointLeqParams(watermarks.board_climbs), ...snapshotClimbScope.params],
  );
}
