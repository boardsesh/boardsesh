import { getLocalUserId, type OfflineDatabase, type SqlExecutor } from '@boardsesh/offline-sync';
import { newEnqueueOutcome, reportEnqueueOutcome, type EnqueueOutcome } from '../offline/enqueue-outcome';
import { runOrderedToggle } from '../offline/interactive-write';
import { cancelMeasuredMutations, enqueueMeasuredMutation as enqueue } from '../offline/offline-write-context';
import { notifyOutboxChanged } from '../offline/outbox-store';

// The favourites half of the outbox: the one store behind Climb later (#6002). A
// favourite belongs to its climb. The server keeps one row for it whatever the
// angle, and a remove takes every angle and every duplicate of the climb off.

const TABLE = 'user_favorites';

/** `angle` is the wall's when the climb was saved; 0 when nobody knew it. */
export type FavoriteInput = {
  boardName: string;
  climbUuid: string;
  angle: number;
};

export function favoriteAddKey(input: FavoriteInput): string {
  return `add:${TABLE}:${input.boardName}:${input.climbUuid}:${input.angle}`;
}

export function favoriteRemoveKey(input: FavoriteInput): string {
  return `del:${TABLE}:${input.boardName}:${input.climbUuid}:${input.angle}`;
}

const favoriteTarget = ({ boardName, climbUuid }: FavoriteInput) => `${boardName}:${climbUuid}`;

type TakenOffRow = { angle: number; created_at: string | null };

/** The server's rows that removes took since the app started, for a climb saved again before its remove was sent. */
const takenOff = new Map<string, TakenOffRow>();
const takenOffKey = (ownerUserId: string | null, input: FavoriteInput) => `${ownerUserId}:${favoriteTarget(input)}`;

/** The climbs with a save in the outbox. Refused ones too: those are the climber's to send again. */
const UNSENT_FAVORITE_UUIDS = `SELECT json_extract(payload, '$.climbUuid') FROM pending_mutations
  WHERE table_name IN ('user_favorites', 'user_climb_later') AND operation = 'create'`;

/** The database is somebody else's after a sign-out whose wipe failed: a tap must not land in it. */
async function assertOwnDatabase(txn: SqlExecutor, userId: string | undefined): Promise<string | null> {
  const ownerUserId = await getLocalUserId(txn);
  if (userId !== undefined && ownerUserId !== null && ownerUserId !== userId) {
    throw new Error('Favorite write belongs to another account');
  }
  return ownerUserId;
}

/**
 * Cancels the queued writes of one operation for a climb, at every angle: an add
 * queued at 40° would survive a remove at 25° and, queued ahead of a later
 * re-add, leave the climb off the server's list. Also those an earlier version
 * queued for the store before this one, which the server writes to favourites.
 *
 * Dead letters go too (#4331): one is by definition not in flight, and leaving it
 * would keep the "Sync issues" badge lit for a tap this one has replaced.
 *
 * `substr` rather than LIKE: a climb uuid could carry `_`, a LIKE wildcard, and
 * the trailing `:` keeps one uuid from matching another that starts with it.
 */
async function cancelQueuedWrites(
  txn: SqlExecutor,
  operation: 'add' | 'del',
  target: Pick<FavoriteInput, 'boardName' | 'climbUuid'>,
): Promise<number> {
  const climb = `${target.boardName}:${target.climbUuid}`;
  const prefix = `${operation}:${TABLE}:${climb}:`;
  return cancelMeasuredMutations(
    txn,
    `DELETE FROM pending_mutations
     WHERE (substr(idempotency_key, 1, ?) = ? OR idempotency_key = ?) AND status IN ('pending', 'dead_letter')`,
    [prefix.length, prefix, `${operation}:user_climb_later:${climb}`],
  );
}

/**
 * Save a climb on this phone and queue it for the server, in one transaction. A
 * climb that has a row already, at any angle, keeps it and its place on the list,
 * as on the server. `savedAt` is for Undo: the climb goes back to its old place.
 * It stays on this phone. The server dates a favourite itself.
 *
 * After a remove that was never sent the server still has the climb, at the angle
 * and time it had, and ignores this save. So the row goes back to those: no pull
 * would ever correct it.
 */
export async function addFavoriteLocal(
  db: OfflineDatabase,
  input: FavoriteInput,
  { userId, savedAt, canonicalUuid }: { userId?: string; savedAt?: string; canonicalUuid?: string } = {},
): Promise<void> {
  const now = new Date().toISOString();
  const { boardName, climbUuid, angle } = input;
  const enqueueOutcome = newEnqueueOutcome();
  await runOrderedToggle(db, TABLE, favoriteTarget(input), 'create', async (txn) => {
    const ownerUserId = await assertOwnDatabase(txn, userId);
    const cancelledRemoves = await cancelQueuedWrites(txn, 'del', input);
    if (cancelledRemoves === 0) {
      // The server has that remove by now.
      takenOff.delete(takenOffKey(ownerUserId, input));
    }
    const keptByServer = takenOff.get(takenOffKey(ownerUserId, input));
    await txn.runAsync(
      `INSERT INTO user_favorites
         (board_name, climb_uuid, angle, user_id, created_at, updated_at, canonical_climb_uuid, is_own_write)
       SELECT ?, ?, ?, ?, ?, ?, ?, 1
       WHERE NOT EXISTS (SELECT 1 FROM user_favorites WHERE board_name = ? AND climb_uuid = ?)`,
      [
        boardName,
        climbUuid,
        keptByServer?.angle ?? angle,
        ownerUserId,
        keptByServer?.created_at ?? savedAt ?? now,
        now,
        canonicalUuid ?? null,
        // Only the row to insert; the rest names the climb it must not have yet.
        boardName,
        climbUuid,
      ],
    );
    // A retry re-runs this and reassigns the holder: last attempt wins. Re-running
    // `enqueue` against a row a previous attempt committed reports `pending`, which
    // neither the revived nor the suppressed report fires on.
    enqueueOutcome.result = await enqueue(
      txn,
      TABLE,
      'create',
      { boardName, climbUuid, angle },
      favoriteAddKey(input),
      {
        reviveDeadLetter: true,
      },
    );
  });
  reportEnqueueOutcome(TABLE, 'create', enqueueOutcome);
  // Also when the enqueue changed nothing: a waiting remove was cancelled, so the
  // queued count moved either way.
  notifyOutboxChanged();
}

/** The named rows of a climb, and every other row of it this phone holds. */
async function uuidsOfClimb(txn: SqlExecutor, boardName: string, named: readonly string[]): Promise<string[]> {
  const rows = await txn.getAllAsync<{ climb_uuid: string }>(
    `WITH named AS (SELECT value AS uuid FROM json_each(?)),
       climb AS (
         SELECT uuid FROM named
         UNION SELECT canonical_climb_uuid FROM user_favorites
           WHERE board_name = ? AND canonical_climb_uuid IS NOT NULL AND climb_uuid IN (SELECT uuid FROM named))
     SELECT DISTINCT climb_uuid FROM user_favorites
     WHERE board_name = ? AND (climb_uuid IN (SELECT uuid FROM climb) OR canonical_climb_uuid IN (SELECT uuid FROM climb))`,
    [JSON.stringify(named), boardName, boardName],
  );
  return [...new Set([...named, ...rows.map((row) => row.climb_uuid)])];
}

/**
 * Take a climb off, at every angle and with every duplicate of it, as the
 * server's remove does. `duplicateUuids` are other rows of the climb the caller
 * knows of; the ones in SQLite are found here.
 *
 * Each uuid gets its own remove in the outbox, though the server needs only one:
 * the pull and the readers match a waiting write to a row by its uuid. It is
 * queued even when it cancelled a waiting add: the drainer does not mark rows in
 * flight, so that add may be on its way already, and removing nothing is harmless.
 */
export async function removeFavoriteLocal(
  db: OfflineDatabase,
  input: FavoriteInput,
  { userId, duplicateUuids = [] }: { userId?: string; duplicateUuids?: readonly string[] } = {},
): Promise<void> {
  const { boardName, climbUuid, angle } = input;
  let enqueueOutcomes: EnqueueOutcome[] = [];
  await runOrderedToggle(db, TABLE, favoriteTarget(input), 'delete', async (txn) => {
    enqueueOutcomes = [];
    const ownerUserId = await assertOwnDatabase(txn, userId);
    const removedUuids = await uuidsOfClimb(txn, boardName, [climbUuid, ...duplicateUuids]);
    for (const removedUuid of removedUuids) {
      const removal = { boardName, climbUuid: removedUuid, angle };
      const row = await txn.getFirstAsync<TakenOffRow>(
        `SELECT angle, created_at FROM user_favorites WHERE board_name = ? AND climb_uuid = ?
         ORDER BY created_at DESC, angle DESC LIMIT 1`,
        [boardName, removedUuid],
      );
      await txn.runAsync('DELETE FROM user_favorites WHERE board_name = ? AND climb_uuid = ?', [
        boardName,
        removedUuid,
      ]);
      const cancelledSaves = await cancelQueuedWrites(txn, 'add', removal);
      // Of a climb with duplicates one remove is still sent when another row of it is
      // saved again, and takes them all off the server: then the save is a new one.
      if (!row || removedUuids.length > 1) {
        takenOff.delete(takenOffKey(ownerUserId, removal));
      } else if (cancelledSaves === 0) {
        takenOff.set(takenOffKey(ownerUserId, removal), row);
      }
      // Else the row was never sent. What an earlier remove took, the server still has.
      const enqueueOutcome = newEnqueueOutcome();
      enqueueOutcome.result = await enqueue(txn, TABLE, 'delete', removal, favoriteRemoveKey(removal), {
        reviveDeadLetter: true,
      });
      enqueueOutcomes.push(enqueueOutcome);
    }
  });
  enqueueOutcomes.forEach((enqueueOutcome) => reportEnqueueOutcome(TABLE, 'delete', enqueueOutcome));
  notifyOutboxChanged();
}

/**
 * Drop climbs the server has already taken off, after Clear list or Remove sent
 * climbs. No writes are queued. A climb that was saved again meanwhile, and waits
 * to be sent, stays.
 */
export async function dropFavoritesLocal(
  db: OfflineDatabase,
  userId: string,
  climbs: readonly { boardType: string; climbUuid: string }[],
): Promise<void> {
  if (climbs.length === 0) {
    return;
  }
  await runOrderedToggle(db, TABLE, 'all', 'delete', async (txn) => {
    await assertOwnDatabase(txn, userId);
    await txn.runAsync(
      `WITH gone AS (
         SELECT json_extract(value, '$[0]') AS board, json_extract(value, '$[1]') AS uuid FROM json_each(?))
       DELETE FROM user_favorites
       WHERE ((board_name, climb_uuid) IN (SELECT board, uuid FROM gone)
           OR (board_name, canonical_climb_uuid) IN (SELECT board, uuid FROM gone))
         AND climb_uuid NOT IN (${UNSENT_FAVORITE_UUIDS})`,
      [JSON.stringify(climbs.map(({ boardType, climbUuid }) => [boardType, climbUuid]))],
    );
  });
}

/** The climbs saved on this phone whose save is still in the outbox, waiting or refused. */
export async function readUnsentFavorites(
  db: OfflineDatabase,
): Promise<readonly { boardType: string; climbUuid: string }[]> {
  return db.getAllAsync<{ boardType: string; climbUuid: string }>(
    `SELECT DISTINCT board_name AS boardType, climb_uuid AS climbUuid FROM user_favorites
     WHERE climb_uuid IN (${UNSENT_FAVORITE_UUIDS})`,
  );
}
