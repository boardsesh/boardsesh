import { getLocalUserId, type OfflineDatabase, type SqlExecutor } from '@boardsesh/offline-sync';
import { savedAtOfRemoval, sendableSavedAt, type ClimbLaterRef, type ClimbLaterSave } from '@boardsesh/climb-actions';
import type { AddClimbLaterInput, RemoveClimbLaterInput } from '@boardsesh/shared-schema';
import { cancelMeasuredMutations, enqueueMeasuredMutation as enqueue } from '../offline/offline-write-context';
import { runOrderedToggle } from '../offline/interactive-write';
import { notifyOutboxChanged } from '../offline/outbox-store';
import { newEnqueueOutcome, reportEnqueueOutcome } from './use-offline-mutations';

// The Climb later half of the outbox (#6002), beside the favourites pair in
// use-offline-mutations.ts and by the same rules. Two differences:
//
//  - A tap cancels every queued write for its climb, not only the opposite one.
//    The key holds no time, so a second save would otherwise be dropped behind a
//    first that is still waiting, and go out with the first one's `savedAt`.
//  - A remove names the save it takes off by `savedAt`. The server keeps a save
//    made later, on another phone, while this one had no signal.

const TABLE = 'user_climb_later';

const climbTarget = ({ boardType, climbUuid }: ClimbLaterRef) => `${boardType}:${climbUuid}`;

export const climbLaterAddKey = (climb: ClimbLaterRef) => `add:${TABLE}:${climbTarget(climb)}`;
export const climbLaterRemoveKey = (climb: ClimbLaterRef) => `del:${TABLE}:${climbTarget(climb)}`;

async function assertOwnDatabase(txn: SqlExecutor, userId: string): Promise<string | null> {
  const ownerUserId = await getLocalUserId(txn);
  if (ownerUserId !== null && ownerUserId !== userId) {
    throw new Error('Climb later write belongs to another account');
  }
  return ownerUserId;
}

/** Dead letters too: a newer tap has replaced them, so there is nothing left to retry. */
async function cancelQueuedWrites(txn: SqlExecutor, climb: ClimbLaterRef): Promise<void> {
  await cancelMeasuredMutations(
    txn,
    "DELETE FROM pending_mutations WHERE idempotency_key IN (?, ?) AND status IN ('pending', 'dead_letter')",
    [climbLaterAddKey(climb), climbLaterRemoveKey(climb)],
  );
}

/**
 * Save a climb on this phone and queue it for the server, in one transaction.
 * Returns the id of the queued write, which the drainer's answer names.
 */
export async function addClimbLaterLocal(
  db: OfflineDatabase,
  userId: string,
  save: ClimbLaterSave,
): Promise<number | undefined> {
  const { boardType, climbUuid, angle, isMirror, savedAt } = save;
  const enqueueOutcome = newEnqueueOutcome();
  let mutationId: number | undefined;
  await runOrderedToggle(db, TABLE, climbTarget(save), 'create', async (txn) => {
    const ownerUserId = await assertOwnDatabase(txn, userId);
    // As the server does: saving again moves the angle, mirror and time along.
    await txn.runAsync(
      `INSERT INTO user_climb_later (board_type, climb_uuid, angle, is_mirror, saved_at, user_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (board_type, climb_uuid) DO UPDATE SET angle = excluded.angle, is_mirror = excluded.is_mirror,
         saved_at = excluded.saved_at, user_id = excluded.user_id, updated_at = excluded.updated_at
       WHERE excluded.saved_at > user_climb_later.saved_at`,
      [boardType, climbUuid, angle, isMirror ? 1 : 0, savedAt, ownerUserId, savedAt, savedAt],
    );
    await cancelQueuedWrites(txn, save);
    const input: AddClimbLaterInput = {
      boardType,
      climbUuid,
      angle,
      isMirror,
      savedAt: sendableSavedAt(savedAt),
    };
    enqueueOutcome.result = await enqueue(txn, TABLE, 'create', input, climbLaterAddKey(save), {
      reviveDeadLetter: true,
    });
    const queued = await txn.getFirstAsync<{ id: number }>(
      'SELECT id FROM pending_mutations WHERE idempotency_key = ?',
      [climbLaterAddKey(save)],
    );
    mutationId = queued?.id;
  });
  reportEnqueueOutcome(TABLE, 'create', enqueueOutcome);
  notifyOutboxChanged();
  return mutationId;
}

/** The saves a remove takes off: those named, and every other save of the same climb in SQLite. */
async function uuidsToRemove(
  txn: SqlExecutor,
  boardType: string,
  named: readonly ClimbLaterSave[],
  savedAt: string | undefined,
): Promise<string[]> {
  const uuids = named.flatMap(({ climbUuid, canonicalUuid }) => [climbUuid, canonicalUuid ?? climbUuid]);
  const rows = await txn.getAllAsync<{ climb_uuid: string }>(
    `WITH named AS (SELECT value AS uuid FROM json_each(?)),
       climb AS (
         SELECT uuid FROM named
         UNION SELECT canonical_climb_uuid FROM user_climb_later
           WHERE board_type = ? AND canonical_climb_uuid IS NOT NULL AND climb_uuid IN (SELECT uuid FROM named))
     SELECT climb_uuid FROM user_climb_later
     WHERE board_type = ? AND saved_at <= COALESCE(?, saved_at)
       AND (climb_uuid IN (SELECT uuid FROM climb) OR canonical_climb_uuid IN (SELECT uuid FROM climb))`,
    [JSON.stringify(uuids), boardType, boardType, savedAt ?? null],
  );
  return [...new Set([...named.map(({ climbUuid }) => climbUuid), ...rows.map((row) => row.climb_uuid)])];
}

/**
 * Take a climb off. `saves` are the entries being removed, not just their climb:
 * more than one when duplicates of it were saved too. All go up to the time of
 * the newest, as on the server. A newer save this phone has pulled since stays,
 * here and there.
 *
 * Each uuid gets its own remove in the outbox, though the server needs only one:
 * the pull and the readers match a waiting write to a row by its uuid.
 */
export async function removeClimbLaterLocal(
  db: OfflineDatabase,
  userId: string,
  saves: readonly [ClimbLaterSave, ...ClimbLaterSave[]],
): Promise<void> {
  const { boardType } = saves[0];
  // Without a time the server takes the climb off whenever it was saved, and so does this.
  const savedAt = savedAtOfRemoval(saves);
  let enqueueOutcomes: ReturnType<typeof newEnqueueOutcome>[] = [];
  await runOrderedToggle(db, TABLE, climbTarget(saves[0]), 'delete', async (txn) => {
    enqueueOutcomes = [];
    await assertOwnDatabase(txn, userId);
    for (const climbUuid of await uuidsToRemove(txn, boardType, saves, savedAt)) {
      const climb = { boardType, climbUuid };
      await txn.runAsync(
        'DELETE FROM user_climb_later WHERE board_type = ? AND climb_uuid = ? AND saved_at <= COALESCE(?, saved_at)',
        [boardType, climbUuid, savedAt ?? null],
      );
      // The remove is always queued, even when it cancelled the save: that save may
      // already be on its way, and removing nothing is harmless.
      await cancelQueuedWrites(txn, climb);
      const input: RemoveClimbLaterInput = { boardType, climbUuid, savedAt };
      const enqueueOutcome = newEnqueueOutcome();
      enqueueOutcome.result = await enqueue(txn, TABLE, 'delete', input, climbLaterRemoveKey(climb), {
        reviveDeadLetter: true,
      });
      enqueueOutcomes.push(enqueueOutcome);
    }
  });
  enqueueOutcomes.forEach((enqueueOutcome) => reportEnqueueOutcome(TABLE, 'delete', enqueueOutcome));
  notifyOutboxChanged();
}

/**
 * The phone's half of Clear list: drop every save made at or before
 * `savedBefore`, and every save still waiting to be sent or set aside after
 * failing. Without that, one of them would reach the server after the clear and
 * put its climb back.
 *
 * Call it once the server's `clearClimbLater(savedBefore)` has answered, with
 * the same time: the clear is online only, and a refused one must leave the
 * phone as it was. A save being sent at that very moment is out of reach here,
 * so the caller clears the server again when one may have been. True when saves
 * were waiting: a drain that is running may hold a copy of them.
 *
 * It waits its turn behind earlier taps. Run between them, it would miss a save
 * that was tapped before it and is written after it.
 */
export async function clearClimbLaterLocal(db: OfflineDatabase, userId: string, savedBefore: string): Promise<boolean> {
  let cancelledCount = 0;
  await runOrderedToggle(db, TABLE, 'all', 'delete', async (txn) => {
    await assertOwnDatabase(txn, userId);
    cancelledCount = await cancelMeasuredMutations(
      txn,
      `DELETE FROM pending_mutations WHERE table_name = '${TABLE}' AND operation = 'create'
         AND status IN ('pending', 'dead_letter') AND COALESCE(json_extract(payload, '$.savedAt'), '') <= ?`,
      [savedBefore],
    );
    await txn.runAsync('DELETE FROM user_climb_later WHERE saved_at <= ?', [savedBefore]);
  });
  notifyOutboxChanged();
  return cancelledCount > 0;
}
