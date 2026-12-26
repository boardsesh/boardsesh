// What the phone's favourites, the store behind Climb later (#6002), need beyond
// one row per key. A favourite belongs to its climb: the server keeps one row for
// it whatever the angle, and a remove takes every angle and every duplicate.

import type { OfflineDatabase, SqlExecutor } from '../database';
import { runGuardedPullWrite } from './pull-write';

const hasAdd = (statuses: string) => `EXISTS (
  SELECT 1 FROM pending_mutations
  WHERE table_name = 'user_favorites' AND operation = 'create' AND status IN (${statuses})
    AND json_extract(payload, '$.climbUuid') = user_favorites.climb_uuid
)`;

/** A favourite of the climb still waits to be sent. */
export const FAVORITE_HAS_QUEUED_ADD = hasAdd("'pending'");

/** Or was refused, and is the climber's to send again from Sync issues. */
const FAVORITE_HAS_UNSENT_ADD = hasAdd("'pending', 'dead_letter'");

/**
 * `is_own_write` is null on a row the server sent. On the others it says why the
 * server may not have them:
 *
 * - `OWN_WRITE`: a tap on this phone wrote it.
 * - `FROM_BEFORE`: it was here before the column was. The server has nearly all of
 *   these, and the pull from the start that follows says which.
 */
const OWN_WRITE = 1;
const FROM_BEFORE = 2;

/** For every row there is when the column is added. One whose save has not been sent is a tap like any other. */
export const MARK_FAVORITES_FROM_BEFORE_SQL = `UPDATE user_favorites
  SET is_own_write = CASE WHEN ${FAVORITE_HAS_UNSENT_ADD} THEN ${OWN_WRITE} ELSE ${FROM_BEFORE} END`;

/** Longer than the server holds a row back from the pull after it was written, which is seconds. */
const RECENT_WRITE_MS = 10 * 60 * 1000;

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
 * After a pull has read every favourite there is: the rows from before the column
 * that it did not bring are not on the server, and nothing else would ever take
 * them off. A row whose save was not sent stays, and so does one so new that the
 * server may still be holding it back; the next pull settles that one.
 *
 * Only for a pull that reached the end. One that stopped halfway goes on from there
 * next time, so whichever reaches the end has the whole table behind it: the
 * checkpoint was deleted in the transaction that marked these rows. True when rows went.
 */
export async function dropUnconfirmedFavorites(db: OfflineDatabase, canWrite: () => boolean): Promise<boolean> {
  // Once the first pull is through there are none, so later ones write nothing.
  const isAnyLeft = await db.getFirstAsync('SELECT 1 FROM user_favorites WHERE is_own_write = ? LIMIT 1', [
    FROM_BEFORE,
  ]);
  if (!isAnyLeft) {
    return false;
  }
  const settledBefore = new Date(Date.now() - RECENT_WRITE_MS).toISOString();
  let dropped = 0;
  const isWritten = await runGuardedPullWrite(db, { site: 'favorites-unconfirmed', canWrite }, async (transaction) => {
    const removed = await transaction.runAsync(
      `DELETE FROM user_favorites
       WHERE is_own_write = ${FROM_BEFORE} AND NOT ${FAVORITE_HAS_UNSENT_ADD}
         AND (updated_at IS NULL OR updated_at < ?)`,
      [settledBefore],
    );
    dropped = removed?.changes ?? 0;
  });
  return isWritten && dropped > 0;
}

/**
 * This phone's own row for a climb goes once a page brings one from the server: the
 * climb was saved on another phone first, at another angle, and the server kept that
 * one. No tombstone would ever name ours.
 */
export async function dropOverruledFavorites(transaction: SqlExecutor, climbUuids: readonly string[]): Promise<void> {
  await transaction.runAsync(
    `DELETE FROM user_favorites
     WHERE is_own_write IS NOT NULL AND climb_uuid IN (SELECT value FROM json_each(?))
       AND NOT ${FAVORITE_HAS_QUEUED_ADD}`,
    [JSON.stringify(climbUuids)],
  );
}

/**
 * The same row when the server's was taken off on another phone: that tombstone
 * names the angle of the server's row, and would leave ours on the list for good.
 * One written after `deletedAt` stays, and the pull that follows brings it if the
 * server has it.
 *
 * A clear elsewhere brings hundreds of these in one page, so the board is named too:
 * with it the climb is found by the primary key, not by reading the table each time.
 */
export async function dropFavoriteRemovedElsewhere(
  transaction: SqlExecutor,
  { boardName, climbUuid, deletedAt }: { boardName: string; climbUuid: string; deletedAt: string },
): Promise<number> {
  const removed = await transaction.runAsync(
    `DELETE FROM user_favorites
     WHERE board_name = ? AND climb_uuid = ? AND is_own_write IS NOT NULL
       AND NOT ${FAVORITE_HAS_QUEUED_ADD} AND (updated_at IS NULL OR updated_at <= ?)`,
    [boardName, climbUuid, deletedAt],
  );
  return removed?.changes ?? 0;
}
