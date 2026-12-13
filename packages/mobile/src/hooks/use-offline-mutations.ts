import { enqueueMeasuredMutation as enqueue, cancelMeasuredMutations } from '../offline/offline-write-context';
import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  getLocalUserId,
  getLatestClimbMutationKey,
  runCoordinatedImmediateWrite,
  runLocalWriteWithRetry,
  OFFLINE_DB_FOREGROUND_WRITE_TIMEOUT_MS,
  OFFLINE_DB_RETRY_BUSY_TIMEOUT_MS,
  OFFLINE_DB_FALLBACK_BUSY_TIMEOUT_MS,
  WriteQueueTimeoutError,
  type EnqueueResult,
  type GraphQLFetch,
  type OfflineDatabase,
  type SqlExecutor,
} from '@boardsesh/offline-sync';
import { drainMutationQueue } from '../offline/offline-sync-adapter';
import { reportEnqueueRevived, reportEnqueueSuppressed } from '../offline/outbox-telemetry';
import { notifyOutboxChanged } from '../offline/outbox-store';
import { localWriteRetryOptions } from '../offline/local-write-telemetry';
import { captureLocalWriteWindow, type LocalWriteWindow } from '../offline/local-write-window';
import { takeInjectedWriteFault } from '../offline/dev/write-fault-injection';
import type { SaveTickMutationVariables } from '../lib/graphql/operations';
import { readAuthorSnapshot, saveAuthorSnapshot, updateAuthorSnapshot } from '../db/queries/followed-authors-local';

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
    if ((await getLocalUserId(txn)) !== userId) throw new Error('Offline follow belongs to another account');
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
    if (enqueueOutcome.result.existingStatus === 'dead_letter')
      throw new Error('Resolve the failed follow in Sync issues before retrying');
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
    if ((await getLocalUserId(txn)) !== userId) throw new Error('Offline save belongs to another account');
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

export type FavoriteInput = {
  boardName: string;
  climbUuid: string;
  angle: number;
};

function scheduleDrain(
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

/**
 * Run one local write through the shared retry ladder (issue #4315).
 *
 * Every write in this file is a single `withExclusiveTransactionAsync` task, so
 * losing the single-writer lock rolls back both the data row and the outbox row
 * it would have queued — the whole write vanishes and, for a tick, the send is
 * gone.
 *
 * The task opens IMMEDIATE rather than just arming `busy_timeout` (#4332). These
 * tasks read before they write — `getLocalUserId` for the owner stamp — and a
 * deferred transaction that reads first never reaches SQLite's busy handler when
 * it upgrades to a write, so the timeout was set and then ignored and a contended
 * tick died in about a millisecond. `beginImmediateWrite` takes the write lock up
 * front, which is the only way the wait below is real. Keep using it even in a
 * task that happens to write first today: the next person to add a read above the
 * INSERT would silently bring the bug back.
 *
 * Every statement inside `task` MUST be safe to re-run: a `SQLITE_BUSY` can
 * surface at COMMIT, so a retry can follow an attempt that actually landed.
 */
function runLocalWrite(
  db: OfflineDatabase,
  tableName: string,
  operation: 'create' | 'delete',
  task: (txn: SqlExecutor) => Promise<void>,
  {
    writeWindow = captureLocalWriteWindow(),
    outboxOnly = false,
  }: {
    writeWindow?: LocalWriteWindow;
    outboxOnly?: boolean;
  } = {},
): Promise<void> {
  const { deadlineMs, assertCurrent } = writeWindow;
  return runLocalWriteWithRetry(
    async (attempt) => {
      assertCurrent();
      if (__DEV__ && !outboxOnly) {
        const injectedFault = takeInjectedWriteFault('before-task');
        if (injectedFault) throw injectedFault;
      }
      const timeoutMs = outboxOnly
        ? OFFLINE_DB_FALLBACK_BUSY_TIMEOUT_MS
        : attempt === 1
          ? OFFLINE_DB_FOREGROUND_WRITE_TIMEOUT_MS
          : OFFLINE_DB_RETRY_BUSY_TIMEOUT_MS;
      // Queue only the transaction on the published handle. Retry sleeps
      // must release the turn.
      const site = outboxOnly ? 'tick-outbox-only' : tableName;
      await runCoordinatedImmediateWrite(
        db,
        { site, priority: 'foreground', deadlineMs, timeoutMs, beforeOpen: assertCurrent },
        async (txn) => {
          assertCurrent();
          await task(txn);
          assertCurrent();
        },
      );
      if (__DEV__ && !outboxOnly) {
        const injectedFault = takeInjectedWriteFault('after-commit');
        if (injectedFault) throw injectedFault;
      }
    },
    {
      ...localWriteRetryOptions(tableName, operation),
      budgetMs: Math.max(0, deadlineMs - Date.now()),
    },
  );
}

// The database writer releases between attempts. Keep a toggle's place for
// the entire retry ladder so a newer opposite tap cannot commit ahead of it.
// Other items and ticks can still use the database during retry sleeps.
const toggleWaiters = new WeakMap<OfflineDatabase, Map<string, Array<() => void>>>();

async function runOrderedToggle(
  db: OfflineDatabase,
  table: 'user_favorites' | 'user_follows' | 'setter_follows' | 'user_playlist_pins',
  identifier: string,
  operation: 'create' | 'delete',
  task: (txn: SqlExecutor) => Promise<void>,
): Promise<void> {
  const writeWindow = captureLocalWriteWindow();
  // Unfollowing a setter also removes a linked user discovered inside the
  // transaction. Order all follows together so a retry cannot undo a later follow.
  const key = table === 'setter_follows' || table === 'user_follows' ? 'authors' : `${table}:${identifier}`;
  let active = toggleWaiters.get(db);
  if (!active) {
    active = new Map();
    toggleWaiters.set(db, active);
  }
  const waiting = active.get(key);
  const queue = waiting ?? [];
  if (!waiting) {
    active.set(key, queue);
  } else {
    await new Promise<void>((resolve, reject) => {
      const grant = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(
        () => {
          const index = queue.indexOf(grant);
          if (index < 0) return;
          queue.splice(index, 1);
          reject(new WriteQueueTimeoutError());
        },
        Math.max(0, writeWindow.deadlineMs - Date.now()),
      );
      queue.push(grant);
    });
  }
  try {
    // Timers may be late after resuming the app.
    if (Date.now() >= writeWindow.deadlineMs) throw new WriteQueueTimeoutError();
    await runLocalWrite(db, table, operation, task, { writeWindow });
  } finally {
    const next = queue.shift();
    if (next) next();
    else active.delete(key);
  }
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

export function favoriteAddKey(input: FavoriteInput): string {
  return `add:user_favorites:${input.boardName}:${input.climbUuid}:${input.angle}`;
}

export function favoriteRemoveKey(input: FavoriteInput): string {
  return `del:user_favorites:${input.boardName}:${input.climbUuid}:${input.angle}`;
}

/**
 * The server clears every angle when removing a heart. Order taps and cancel
 * opposite queued operations across the whole climb. Otherwise an add
 * queued at 40° survives a remove at 25° and, queued ahead of a later re-add,
 * nets the climb to un-hearted on the server.
 */
function favoriteTarget(input: FavoriteInput): string {
  return `${input.boardName}:${input.climbUuid}`;
}

function favoriteKeyPrefix(operation: 'add' | 'del', input: FavoriteInput): string {
  return `${operation}:user_favorites:${favoriteTarget(input)}:`;
}

// Matches every angle's key for one climb. `substr` rather than LIKE: a climb
// uuid could carry `_`, a LIKE wildcard, and the trailing `:` keeps one uuid
// from matching another that merely starts with it.
const CANCEL_OPPOSITE_FAVORITE_SQL = `DELETE FROM pending_mutations
  WHERE substr(idempotency_key, 1, ?) = ? AND status IN ('pending', 'dead_letter')`;

export async function addFavoriteLocal(db: OfflineDatabase, input: FavoriteInput): Promise<void> {
  const now = new Date().toISOString();
  // Captured inside the transaction, reported after it commits: the report
  // reaches Sentry/PostHog, and neither belongs on a held write lock. A holder
  // object rather than a `let` because TypeScript doesn't track assignments made
  // inside a callback.
  const enqueueOutcome = newEnqueueOutcome();

  await runOrderedToggle(db, 'user_favorites', favoriteTarget(input), 'create', async (txn) => {
    // Same owner stamp as writeTickLocal — user_favorites has a user_id column
    // the dual-write never filled.
    const ownerUserId = await getLocalUserId(txn);
    await txn.runAsync(
      `INSERT OR IGNORE INTO user_favorites (board_name, climb_uuid, angle, user_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [input.boardName, input.climbUuid, input.angle, ownerUserId, now, now],
    );

    // Clears a DEAD-LETTERED opposite key as well as a pending one (#4331): a
    // dead letter is by definition not in flight, and leaving it would keep the
    // "Sync issues" badge lit for a remove this add has just superseded — and
    // poison the key when the user toggles back.
    const removePrefix = favoriteKeyPrefix('del', input);
    await cancelMeasuredMutations(txn, CANCEL_OPPOSITE_FAVORITE_SQL, [removePrefix.length, removePrefix]);
    // A retry re-runs this and reassigns the holder — last attempt wins, which
    // is the outcome that matters. Re-running `enqueue` against a row a previous
    // attempt committed reports `pending`, and neither the revived nor the
    // suppressed report fires on `pending`, so a retry can never fake either.
    enqueueOutcome.result = await enqueue(txn, 'user_favorites', 'create', input, favoriteAddKey(input), {
      reviveDeadLetter: true,
    });
  });

  // With `reviveDeadLetter`, a dead-lettered add no longer owns this UNIQUE key
  // forever — the row is reset to pending carrying THIS add and drains normally.
  // A suppressed report from here is now an alarm for a case that should be
  // unreachable, not the expected outcome.
  reportEnqueueOutcome('user_favorites', 'create', enqueueOutcome);
  // Fires even when the enqueue was suppressed: the transaction also DELETEs a
  // pending remove, so the queued count moved either way.
  notifyOutboxChanged();
}

type EnqueueOutcome = { result: EnqueueResult | null };

function newEnqueueOutcome(): EnqueueOutcome {
  return { result: null };
}

/**
 * Report what the enqueue did, once the write's transaction has committed.
 *
 * Three outcomes, only two of which say anything: a fresh insert is the normal
 * case, a REVIVED dead letter is a recovery worth counting (#4331), and a
 * suppression that still happened is the alarm it always was.
 */
function reportEnqueueOutcome(tableName: string, operation: 'create' | 'delete', outcome: EnqueueOutcome): void {
  const { result } = outcome;
  if (result === null || result.inserted) return;
  if (result.revived) {
    reportEnqueueRevived(tableName, operation);
    return;
  }
  reportEnqueueSuppressed(tableName, operation, result.existingStatus);
}

export async function removeFavoriteLocal(db: OfflineDatabase, input: FavoriteInput): Promise<void> {
  const enqueueOutcome = newEnqueueOutcome();

  await runOrderedToggle(db, 'user_favorites', favoriteTarget(input), 'delete', async (txn) => {
    // Every angle, as the server's remove does (favorites/mutations.ts): the
    // Liked list ignores angle, so a heart left at another angle would keep the
    // climb listed until the next pull.
    await txn.runAsync(`DELETE FROM user_favorites WHERE board_name = ? AND climb_uuid = ?`, [
      input.boardName,
      input.climbUuid,
    ]);

    // Cancel a not-yet-drained add so an offline add->remove nets to no server
    // call — but ALWAYS enqueue the remove: the drainer doesn't mark rows
    // in-flight, so a cancel can "succeed" on a row whose mutation was already
    // sent (TOCTOU between peekPending and markCompleted). The server's
    // removeFavorite is an idempotent no-op when nothing exists, so the extra
    // remove is harmless in the truly-canceled case and corrective in the race.
    // A dead-lettered add is cleared too (#4331) — it is not in flight, and it
    // would otherwise outlive the favorite the user just removed.
    const addPrefix = favoriteKeyPrefix('add', input);
    await cancelMeasuredMutations(txn, CANCEL_OPPOSITE_FAVORITE_SQL, [addPrefix.length, addPrefix]);
    enqueueOutcome.result = await enqueue(txn, 'user_favorites', 'delete', input, favoriteRemoveKey(input), {
      reviveDeadLetter: true,
    });
  });

  reportEnqueueOutcome('user_favorites', 'delete', enqueueOutcome);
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
