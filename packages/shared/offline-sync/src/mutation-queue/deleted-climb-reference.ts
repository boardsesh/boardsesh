import type { SqlExecutor } from '../database';
import { markCompleted, type PendingMutation } from './queue';

/**
 * Finish a queued write whose climb is gone from the server
 * (`isClimbReferenceToDeletedClimb`).
 *
 * A favourite or a playlist entry waits for the climb's tombstone to take its
 * local row. A Climb later save that never reached the server has no row there,
 * so no tombstone will name it, and its climb would stay on the list for good.
 */
export async function settleDeletedClimbReference(db: SqlExecutor, mutation: PendingMutation): Promise<void> {
  if (mutation.table_name === 'user_climb_later') {
    await db.runAsync(
      `DELETE FROM user_climb_later WHERE (board_type, climb_uuid) = (
         SELECT json_extract(payload, '$.boardType'), json_extract(payload, '$.climbUuid')
         FROM pending_mutations WHERE id = ?)`,
      [mutation.id],
    );
  }
  await markCompleted(db, mutation.id);
}
