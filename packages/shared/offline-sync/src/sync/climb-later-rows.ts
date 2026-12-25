import type { SqlExecutor } from '../database';

type QueuedClimbLaterWrite = {
  operation: string;
  boardType: string;
  climbUuid: string;
  savedAt: string | null;
};

const climbKey = (boardType: unknown, climbUuid: unknown) => `${String(boardType)}:${String(climbUuid)}`;

/** Whether a pulled save is the later word on its climb. A save the phone queued itself is, once it comes back. */
function isNewerThan(savedAt: string, write: QueuedClimbLaterWrite | undefined): boolean {
  if (!write) {
    return true;
  }
  if (write.savedAt === null) {
    return false;
  }
  return write.operation === 'delete' ? savedAt > write.savedAt : savedAt >= write.savedAt;
}

/**
 * The rows of a pulled `user_climb_later` page that may be written over the
 * phone's own copy.
 *
 * A page can carry an answer from before a tap that is still waiting to be sent.
 * Writing it would put back a climb the climber just took off, or an older save
 * over the new one. A save made later on another phone is newer than the queued
 * write and goes through, as it does on the server. Only `pending` writes count:
 * the server refused a dead letter, so its own row is right again.
 *
 * A remove takes every duplicate of its climb off with it, but the outbox only
 * names those this phone knew of. So a row is also held against a remove of the
 * climb it stands for.
 *
 * A write with no time came from a phone whose clock is years behind. The answer
 * cannot be placed before or after it, so the tap stands until it is sent.
 *
 * Both times come from `toISOString` or the server's copy of that form, so text
 * order is time order.
 */
export async function withoutQueuedClimbLaterChanges(
  transaction: SqlExecutor,
  documents: readonly Record<string, unknown>[],
): Promise<Record<string, unknown>[]> {
  const queued = await transaction.getAllAsync<QueuedClimbLaterWrite>(
    `SELECT operation, json_extract(payload, '$.boardType') AS boardType,
       json_extract(payload, '$.climbUuid') AS climbUuid, json_extract(payload, '$.savedAt') AS savedAt
     FROM pending_mutations WHERE table_name = 'user_climb_later' AND status = 'pending'`,
  );
  if (queued.length === 0) {
    return [...documents];
  }
  const queuedByClimb = new Map(queued.map((write) => [climbKey(write.boardType, write.climbUuid), write]));
  return documents.filter((document) => {
    const savedAt = String(document.saved_at);
    const own = queuedByClimb.get(climbKey(document.board_type, document.climb_uuid));
    const canonical = queuedByClimb.get(climbKey(document.board_type, document.canonical_climb_uuid));
    return isNewerThan(savedAt, own) && (canonical?.operation !== 'delete' || isNewerThan(savedAt, canonical));
  });
}
