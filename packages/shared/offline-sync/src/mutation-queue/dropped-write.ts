import type { SqlExecutor } from '../database';
import { isClimbReferenceToDeletedClimb } from './error-classification';
import { markCompleted, type PendingMutation } from './queue';

/**
 * Did the server refuse this write because its climb or tick is gone? A dead
 * letter would sit in Sync issues with a Retry that cannot work.
 */
export function isDroppedWrite({ table_name, operation }: PendingMutation, error: unknown): boolean {
  return isClimbReferenceToDeletedClimb(table_name, operation, error);
}

/**
 * Take a dropped write out of the queue. A playlist entry waits for the climb's
 * tombstone to take its local row. A favourite the server never had gets no
 * tombstone, so its row goes here, or the climb would count as saved for good. A
 * newer tap on the climb has taken this write out of the queue already, and then
 * its row is not ours to touch.
 */
export async function settleDroppedWrite(db: SqlExecutor, mutation: PendingMutation): Promise<void> {
  if (mutation.table_name === 'user_favorites' && mutation.operation === 'create') {
    await db.runAsync(
      `DELETE FROM user_favorites WHERE is_own_write IS NOT NULL AND climb_uuid IN (
         SELECT json_extract(payload, '$.climbUuid') FROM pending_mutations WHERE id = ?)`,
      [mutation.id],
    );
  }
  await markCompleted(db, mutation.id);
}
