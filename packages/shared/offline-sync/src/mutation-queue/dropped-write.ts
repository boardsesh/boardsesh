import type { SqlExecutor } from '../database';
import { getErrorStatus, isClimbReferenceToDeletedClimb } from './error-classification';
import { hasGraphqlErrorCode } from './graphql-errors';
import { markCompleted, type PendingMutation } from './queue';

/** `addClimbLater` answers this for a new climb when the list holds as many as it takes. */
export const CLIMB_LATER_FULL = 'CLIMB_LATER_FULL';

function isClimbLaterFull(tableName: string, operation: string, error: unknown): boolean {
  const status = getErrorStatus(error);
  // As for a deleted climb: only a resolver's own answer counts, never a proxy's.
  const isResolverAnswer = status === null || (status >= 200 && status < 300);
  return (
    isResolverAnswer &&
    tableName === 'user_climb_later' &&
    operation === 'create' &&
    hasGraphqlErrorCode(error, CLIMB_LATER_FULL)
  );
}

/**
 * Did the server refuse this write in a way that leaves nothing to keep? Its
 * climb or tick is gone, or the Climb later list is full. A dead letter would
 * sit in Sync issues with a Retry that cannot work.
 */
export function isDroppedWrite({ table_name, operation }: PendingMutation, error: unknown): boolean {
  return isClimbReferenceToDeletedClimb(table_name, operation, error) || isClimbLaterFull(table_name, operation, error);
}

/**
 * Take a dropped write out of the queue. A favourite or a playlist entry waits
 * for the climb's tombstone to take its local row. A Climb later save the server
 * never had gets no tombstone, so its row goes here, or it would stay for good.
 *
 * Returns the code to pass on when the climber should hear why: the list is
 * full, and the save is still theirs. A newer tap on the climb has taken this
 * write out of the queue already, and then there is nothing to say.
 */
export async function settleDroppedWrite(
  db: SqlExecutor,
  mutation: PendingMutation,
  error: unknown,
): Promise<{ refusedWith?: string }> {
  let isStillQueued = false;
  if (mutation.table_name === 'user_climb_later') {
    const queued = await db.getFirstAsync<{ boardType: string; climbUuid: string }>(
      `SELECT json_extract(payload, '$.boardType') AS boardType, json_extract(payload, '$.climbUuid') AS climbUuid
       FROM pending_mutations WHERE id = ?`,
      [mutation.id],
    );
    if (queued) {
      isStillQueued = true;
      await db.runAsync('DELETE FROM user_climb_later WHERE board_type = ? AND climb_uuid = ?', [
        queued.boardType,
        queued.climbUuid,
      ]);
    }
  }
  await markCompleted(db, mutation.id);
  return isStillQueued && isClimbLaterFull(mutation.table_name, mutation.operation, error)
    ? { refusedWith: CLIMB_LATER_FULL }
    : {};
}
