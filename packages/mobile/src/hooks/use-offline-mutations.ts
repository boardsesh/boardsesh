import { enqueueMeasuredMutation as enqueue, cancelMeasuredMutations } from '../offline/offline-write-context';
import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  getLocalUserId,
  getLatestClimbMutationKey,
  type GraphQLFetch,
  type OfflineDatabase,
} from '@boardsesh/offline-sync';
import { drainMutationQueue } from '../offline/offline-sync-adapter';
import { newEnqueueOutcome, reportEnqueueOutcome } from '../offline/enqueue-outcome';
import { notifyOutboxChanged } from '../offline/outbox-store';
import { runLocalWrite, runOrderedToggle } from '../offline/interactive-write';
import { captureLocalWriteWindow, type LocalWriteWindow } from '../offline/local-write-window';
import type { SaveTickMutationVariables } from '@boardsesh/graphql/operations/ticks';
import { readAuthorSnapshot, saveAuthorSnapshot, updateAuthorSnapshot } from '../db/queries/followed-authors-local';

export {
  addFavoriteLocal,
  favoriteAddKey,
  favoriteRemoveKey,
  removeFavoriteLocal,
  type FavoriteInput,
} from './favorite-offline-writes';

export async function writeAuthorFollowLocal(
  db: OfflineDatabase,
  userId: string,
  kind: 'setter' | 'user',
  identifier: string,
  follow: boolean,
): Promise<string[]> {
  const removedUserIds = new Set<string>();
  const table = kind === 'setter' ? 'setter_follows' : 'user_follows';
  const column = kind === 'setter' ? 'setter_username' : 'following_id';
  const payload = kind === 'setter' ? { setterUsername: identifier } : { followingId: identifier };
  const operation = follow ? 'create' : 'delete';
  const enqueueOutcome = newEnqueueOutcome();
  await runOrderedToggle(db, table, identifier, operation, async (txn) => {
    if ((await getLocalUserId(txn)) !== userId) {
      throw new Error('Offline follow belongs to another account');
    }
    const now = new Date().toISOString();
    if (follow) {
      await txn.runAsync(
        `INSERT OR IGNORE INTO ${table} (${column}, follower_id, created_at, updated_at) VALUES (?, ?, ?, ?)`,
        [identifier, userId, now, now],
      );
    } else {
      await txn.runAsync(`DELETE FROM ${table} WHERE ${column} = ?`, [identifier]);
    }
    await cancelMeasuredMutations(
      txn,
      "DELETE FROM pending_mutations WHERE idempotency_key = ? AND status = 'pending'",
      [`${follow ? 'del' : 'add'}:${table}:${identifier}`],
    );
    enqueueOutcome.result = await enqueue(
      txn,
      table,
      operation,
      payload,
      `${follow ? 'add' : 'del'}:${table}:${identifier}`,
    );
    if (enqueueOutcome.result.existingStatus === 'dead_letter') {
      throw new Error('Resolve the failed follow in Sync issues before retrying');
    }
    const snapshot = (await readAuthorSnapshot(txn, userId)) ?? {
      authors: { setterUsernames: [], users: [] },
      incompleteUserIds: [],
      complete: false,
    };
    const updatedSnapshot = updateAuthorSnapshot(snapshot, kind, identifier, follow);
    if (kind === 'setter' && !follow) {
      const remainingUserIds = new Set(updatedSnapshot.authors.users.map((user) => user.userId));
      for (const user of snapshot.authors.users) {
        if (!remainingUserIds.has(user.userId)) {
          await txn.runAsync('DELETE FROM user_follows WHERE following_id = ? AND follower_id = ?', [
            user.userId,
            userId,
          ]);
          removedUserIds.add(user.userId);
        }
      }
    }
    await saveAuthorSnapshot(txn, userId, updatedSnapshot);
  });
  // Renamed helper, same reporting: this call site does NOT pass
  // `reviveDeadLetter`, so `revived` is always false here and the outcome
  // reported is exactly the suppression it always was. It surfaces a
  // dead-lettered key to the climber by throwing above instead of reviving it.
  reportEnqueueOutcome(table, operation, enqueueOutcome);
  notifyOutboxChanged();
  return [...removedUserIds];
}

/** One outbox key per direction, so a toggle back cancels the write still waiting. */
export function playlistSaveKey(playlistUuid: string, save: boolean): string {
  return `${save ? 'add' : 'del'}:user_playlist_pins:${playlistUuid}`;
}

/**
 * Queue a Save or an unsave (#8387). Saving writes a pin, so the write shares
 * the pin table; `via: 'save'` makes the drainer send savePlaylist /
 * unsavePlaylist, and only unsave also drops the follow an older app left.
 * Pins do not sync to SQLite, so there is no local row: the outbox row is the
 * write, and the screen keeps its own optimistic state.
 */
export async function writePlaylistSaveLocal(
  db: OfflineDatabase,
  userId: string,
  playlistUuid: string,
  save: boolean,
): Promise<void> {
  const operation = save ? 'create' : 'delete';
  const enqueueOutcome = newEnqueueOutcome();
  await runOrderedToggle(db, 'user_playlist_pins', playlistUuid, operation, async (txn) => {
    if ((await getLocalUserId(txn)) !== userId) {
      throw new Error('Offline save belongs to another account');
    }
    // Cancel the opposite write that has not drained, but always queue this
    // one: the cancelled write may already be in flight, and both mutations
    // are idempotent on the server (the favorites pair's reasoning).
    await cancelMeasuredMutations(
      txn,
      `DELETE FROM pending_mutations WHERE idempotency_key = ? AND status IN ('pending', 'dead_letter')`,
      [playlistSaveKey(playlistUuid, !save)],
    );
    enqueueOutcome.result = await enqueue(
      txn,
      'user_playlist_pins',
      operation,
      { playlistUuid, via: 'save' },
      playlistSaveKey(playlistUuid, save),
      { reviveDeadLetter: true },
    );
  });
  reportEnqueueOutcome('user_playlist_pins', operation, enqueueOutcome);
  notifyOutboxChanged();
}

export type SaveTickInput = SaveTickMutationVariables['input'];

export function scheduleDrain(
  db: OfflineDatabase,
  queryClient: ReturnType<typeof useQueryClient>,
  graphqlFetch: GraphQLFetch,
) {
  void drainMutationQueue(db, queryClient, graphqlFetch).catch((error: unknown) => {
    if (__DEV__) {
      console.warn('[MutationQueue] drain failed after local write:', error);
    }
  });
}

export async function writeTickLocal(
  db: OfflineDatabase,
  input: SaveTickInput,
  tickUuid: string,
  writeWindow = captureLocalWriteWindow(),
): Promise<void> {
  const now = new Date().toISOString();
  const climbedAt = input.climbedAt ?? now;
  const sessionId = input.sessionId ?? null;

  await runLocalWrite(
    db,
    'boardsesh_ticks',
    'create',
    async (txn) => {
      // Stamp the owner so a local reader's `(user_id = ? OR user_id IS NULL)`
      // predicate can tell this tick from a previous account's leftovers. Rows
      // written before this existed stay NULL, which the `IS NULL` arm covers —
      // that arm cannot be dropped until every such row has synced back down.
      const ownerUserId = await getLocalUserId(txn);
      // OR IGNORE so a retried attempt is a no-op against a row the previous
      // attempt already committed: a `SQLITE_BUSY` can surface at COMMIT, which
      // makes "the transaction landed and still threw" a real shape. `uuid` is
      // the PRIMARY KEY, and every other statement here is already idempotent.
      //
      // `climb_revision` is stamped from the phone's own copy of the climb, and
      // never sent: the server picks the version itself. The stamp is for the
      // local sent marks only. They count a tick when its version is at or past
      // the climb's `holds_revision_number` (`tickOnCurrentHoldsLocalSql`), and
      // a NULL reads as version 1, so an unstamped send on a climb whose holds
      // moved would show as not sent until the pull brings the server's value.
      // The phone's row is never below its own holds version, so the stamp
      // always agrees with the local check. NULL when the board is not on the
      // phone, where no local sent mark reads it.
      await txn.runAsync(
        `INSERT OR IGNORE INTO boardsesh_ticks (uuid, user_id, board_type, climb_uuid, angle, status,
       attempt_count, quality, difficulty, comment, climbed_at, session_id, is_mirror, is_benchmark,
       created_at, updated_at, climb_revision)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
         (SELECT revision_number FROM board_climbs WHERE uuid = ? AND board_type = ?))`,
        [
          tickUuid,
          ownerUserId,
          input.boardType,
          input.climbUuid,
          input.angle,
          input.status,
          input.attemptCount,
          input.quality ?? null,
          input.difficulty ?? null,
          input.comment,
          climbedAt,
          sessionId,
          input.isMirror ? 1 : 0,
          input.isBenchmark ? 1 : 0,
          now,
          now,
          input.climbUuid,
          input.boardType,
        ],
      );

      // No suppressed-enqueue check and no `reviveDeadLetter`, and that is a
      // property of the key, not an oversight: every tick gets a fresh uuid, so
      // this INSERT OR IGNORE can never collide with an existing row. A future
      // tick key derived from climb+angle would inherit the deterministic-key
      // handling the favorites below need — re-check then.
      const dependsOnKey =
        input.boardType === 'spray' ? await getLatestClimbMutationKey(txn, input.boardType, input.climbUuid) : null;
      await enqueue(txn, 'boardsesh_ticks', 'create', input, tickUuid, dependsOnKey ? { dependsOnKey } : {});
    },
    { writeWindow },
  );
  // The outbox is one row longer. Told AFTER the transaction resolves, never
  // inside it: the gauge re-reads the table, and a read issued under the write
  // lock this call is holding would contend with it. A rolled-back write never
  // gets here, so the banner can't count a send that vanished.
  notifyOutboxChanged();
}

/**
 * Last-chance tick write: the outbox row ONLY, no `boardsesh_ticks` row (issue
 * #4315).
 *
 * Called when `writeTickLocal` has already lost the lock. A queued mutation is
 * self-contained — the drainer replays it from the payload alone — so an
 * outbox-only row is enough for the send to reach the server. It is also a
 * strictly smaller target than the full write: one `INSERT OR IGNORE`, no owner
 * read, at a later instant with its own (shorter) `busy_timeout`. It still opens
 * IMMEDIATE — `enqueue` reads the existing row before it decides what to write.
 *
 * No owner stamp is needed: the server derives ownership from the authenticated
 * call. What the user gives up is documented at the call site — no local tick
 * row means no "waiting to sync" badge, and the tick is missing from the local
 * logbook if the app is killed before it drains.
 *
 * The payload and key are byte-identical to what `writeTickLocal` would have
 * queued, so the drain path is unchanged.
 */
export async function enqueueTickOutboxOnly(
  db: OfflineDatabase,
  input: SaveTickInput,
  tickUuid: string,
  writeWindow: LocalWriteWindow,
): Promise<void> {
  await runLocalWrite(
    db,
    'boardsesh_ticks',
    'create',
    async (txn) => {
      const dependsOnKey =
        input.boardType === 'spray' ? await getLatestClimbMutationKey(txn, input.boardType, input.climbUuid) : null;
      await enqueue(txn, 'boardsesh_ticks', 'create', input, tickUuid, dependsOnKey ? { dependsOnKey } : {});
    },
    { writeWindow, outboxOnly: true },
  );
  notifyOutboxChanged();
}

export function useOfflineFollowUser(db: OfflineDatabase, graphqlFetch: GraphQLFetch) {
  const queryClient = useQueryClient();

  return useCallback(
    async (followingId: string) => {
      const now = new Date().toISOString();
      const idempotencyKey = `add:user_follows:${followingId}`;
      const enqueueOutcome = newEnqueueOutcome();

      await runOrderedToggle(db, 'user_follows', followingId, 'create', async (txn) => {
        await txn.runAsync(
          `INSERT OR IGNORE INTO user_follows (following_id, created_at, updated_at)
           VALUES (?, ?, ?)`,
          [followingId, now, now],
        );

        // Cancel a not-yet-drained unfollow (mirrors the favorites pair):
        // without this, offline follow→unfollow→follow leaves [add, del] in
        // the queue (the second add is INSERT OR IGNOREd away) and drains to
        // UNFOLLOWED — the opposite of the user's last action.
        await cancelMeasuredMutations(
          txn,
          `DELETE FROM pending_mutations WHERE idempotency_key = ? AND status IN ('pending', 'dead_letter')`,
          [`del:user_follows:${followingId}`],
        );
        enqueueOutcome.result = await enqueue(txn, 'user_follows', 'create', { followingId }, idempotencyKey, {
          reviveDeadLetter: true,
        });
      });

      reportEnqueueOutcome('user_follows', 'create', enqueueOutcome);
      notifyOutboxChanged();

      void queryClient.invalidateQueries({ queryKey: ['followers'] });
      void queryClient.invalidateQueries({ queryKey: ['following'] });

      scheduleDrain(db, queryClient, graphqlFetch);
    },
    [db, queryClient, graphqlFetch],
  );
}

export function useOfflineUnfollowUser(db: OfflineDatabase, graphqlFetch: GraphQLFetch) {
  const queryClient = useQueryClient();

  return useCallback(
    async (followingId: string) => {
      const idempotencyKey = `del:user_follows:${followingId}`;
      const enqueueOutcome = newEnqueueOutcome();

      await runOrderedToggle(db, 'user_follows', followingId, 'delete', async (txn) => {
        await txn.runAsync(`DELETE FROM user_follows WHERE following_id = ?`, [followingId]);

        // Cancel a not-yet-drained follow, but ALWAYS enqueue the unfollow —
        // same TOCTOU reasoning as removeFavoriteLocal: the canceled add may
        // already be in flight, and the server unfollow is an idempotent no-op.
        await cancelMeasuredMutations(
          txn,
          `DELETE FROM pending_mutations WHERE idempotency_key = ? AND status IN ('pending', 'dead_letter')`,
          [`add:user_follows:${followingId}`],
        );
        enqueueOutcome.result = await enqueue(txn, 'user_follows', 'delete', { followingId }, idempotencyKey, {
          reviveDeadLetter: true,
        });
      });

      reportEnqueueOutcome('user_follows', 'delete', enqueueOutcome);
      notifyOutboxChanged();

      void queryClient.invalidateQueries({ queryKey: ['followers'] });
      void queryClient.invalidateQueries({ queryKey: ['following'] });

      scheduleDrain(db, queryClient, graphqlFetch);
    },
    [db, queryClient, graphqlFetch],
  );
}
