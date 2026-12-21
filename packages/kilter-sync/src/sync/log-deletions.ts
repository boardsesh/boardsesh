import { and, eq, inArray } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { boardseshTicks } from '@boardsesh/db/schema';
import { selectDeletedUpstreamTickIds } from '@boardsesh/db/queries';
import type { PowerSyncOp } from '../api/powersync-client';
import { KILTER_BOARD_TYPE } from '../api/types';

export type RawLog = {
  id: string;
  log_uuid: string;
  climb_uuid: string;
  user_uuid: string;
  gym_uuid: string | null;
  wall_uuid: string | null;
  product_layout_uuid: string | null;
  angle: number;
  flashed: 0 | 1;
  topped: 0 | 1;
  attempts: number;
  created_at: string;
};

/** Called under the user tick lock with one final operation per Kilter ID. */
export async function applyLogDeletions(
  tx: PgDatabase<PgQueryResultHKT, Record<string, unknown>>,
  userId: string,
  ops: PowerSyncOp[],
  addTouchedKey: (climbUuid: string, angle: number) => void,
) {
  const removeIds: string[] = [];
  const puts = new Map<string, RawLog>();
  for (const op of ops) {
    if (op.op === 'REMOVE') {
      removeIds.push(op.object_id);
    } else if (op.op === 'PUT' && op.data) {
      const raw = op.data as RawLog;
      puts.set(raw.log_uuid, raw);
    }
  }

  if (removeIds.length > 0) {
    // Detach final removals while retaining notes and local tick history.
    // A later snapshot can re-adopt the row by natural key.
    const removed = await tx
      .update(boardseshTicks)
      .set({
        // REMOVE and PUT can land in separate flushes. If the climber deletes
        // the tick between them, deleteTick still needs the old log UUID.
        kilterDetachedId: boardseshTicks.kilterId,
        kilterId: null,
        kilterType: null,
        kilterSyncedAt: null,
        kilterSyncError: null,
        // Mark the row upstream-deleted. Clearing kilter_id alone would make it
        // look never-pushed — push-back would re-push it (echo loop) and the
        // recompute would keep counting it. The marker (excluded from both) is
        // reset if a later PUT re-links the same log (adoption path below).
        kilterDetachedAt: new Date().toISOString(),
        // boardsesh_ticks.updated_at is `timestamp({ mode: 'string' })`
        // in the schema, so the writer must hand drizzle an ISO string,
        // not a Date.
        updatedAt: new Date().toISOString(),
      })
      .where(and(eq(boardseshTicks.userId, userId), inArray(boardseshTicks.kilterId, removeIds)))
      .returning({ climbUuid: boardseshTicks.climbUuid, angle: boardseshTicks.angle });
    for (const row of removed) {
      addTouchedKey(row.climbUuid, row.angle);
    }
  }

  // Read under the same user lock as deleteTick, once per flush. Filtering
  // before either match also prevents a deleted log from claiming a new tick
  // at the same climb, angle and time, or warning about a foreign owner.
  if (puts.size > 0) {
    const deletedIds = await selectDeletedUpstreamTickIds(tx, userId, KILTER_BOARD_TYPE, 'kilter', [...puts.keys()]);
    for (const deletedId of deletedIds) {
      puts.delete(deletedId);
    }
  }
  return puts;
}
