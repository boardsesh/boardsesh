// What the phone's favourites, the store behind Climb later (#6002), need beyond
// one row per key. A favourite belongs to its climb: the server keeps one row for
// it whatever the angle, and a remove takes every angle and every duplicate.

import type { SqlExecutor } from '../database';

/** A favourite of the climb still waits to be sent. */
export const FAVORITE_HAS_QUEUED_ADD = `EXISTS (
  SELECT 1 FROM pending_mutations
  WHERE table_name = 'user_favorites' AND operation = 'create' AND status = 'pending'
    AND json_extract(payload, '$.climbUuid') = user_favorites.climb_uuid
)`;

/**
 * The rows of a pulled page that may be written. A page can carry an answer from
 * before a remove that is still waiting to be sent, and writing it would put back
 * a climb the climber just took off. A remove takes every duplicate of its climb
 * off too, so a row is also held against a remove of the climb it stands for.
 *
 * Only `pending` removes count: the server refused a dead letter, so its own row
 * is right again. `user_climb_later` is the store before this one, whose removes
 * can still be in an outbox.
 */
export async function withoutQueuedFavoriteRemovals(
  transaction: SqlExecutor,
  documents: readonly Record<string, unknown>[],
): Promise<Record<string, unknown>[]> {
  const queued = await transaction.getAllAsync<{ climbUuid: string }>(
    `SELECT json_extract(payload, '$.climbUuid') AS climbUuid FROM pending_mutations
     WHERE table_name IN ('user_favorites', 'user_climb_later') AND operation = 'delete' AND status = 'pending'`,
  );
  const removed = new Set(queued.map(({ climbUuid }) => climbUuid));
  return documents.filter(
    ({ climb_uuid: climbUuid, canonical_climb_uuid: canonicalUuid }) =>
      !removed.has(String(climbUuid)) && !removed.has(String(canonicalUuid)),
  );
}

/**
 * This phone's own row for a climb goes once the server turns out to hold another
 * for it: the climb was saved on another phone first, at another angle, and the
 * server kept that one. The tombstone of that row names its angle and would leave
 * ours behind, on the list for good. `deletedAt` is the tombstone's time; a row
 * written since stays, and the pull that follows brings it if the server has it.
 */
export async function dropOverruledFavorites(
  transaction: SqlExecutor,
  climbUuids: readonly string[],
  deletedAt?: string,
): Promise<number> {
  const removed = await transaction.runAsync(
    `DELETE FROM user_favorites
     WHERE is_own_write = 1 AND climb_uuid IN (SELECT value FROM json_each(?))
       AND NOT ${FAVORITE_HAS_QUEUED_ADD} AND (? IS NULL OR updated_at <= ?)`,
    [JSON.stringify(climbUuids), deletedAt ?? null, deletedAt ?? null],
  );
  return removed?.changes ?? 0;
}
