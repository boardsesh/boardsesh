/**
 * The per-link fences behind the provider sync families
 * (docs/backend/background-workers.md, "Provider sync families").
 *
 * ## Lock order
 *
 * Every fenced sync batch takes its locks in this order, and every other
 * writer of these rows must never take them in the reverse order:
 *
 *   1. the ledger run row (`background_job_runs … FOR UPDATE`, taken by
 *      `withBackgroundJobAttempt` before the batch callback runs);
 *   2. the user tick advisory lock (`acquireUserTickMutationLock`), which both
 *      logbook appliers and updateTick/deleteTick already share;
 *   3. this module's control row (`FOR SHARE` to check the generation, then the
 *      lease UPDATE);
 *   4. credential and tick rows (`aurora_credentials`, `boardsesh_ticks`, …).
 *
 * The link producers (saveAuroraCredential & co.) and the "Sync now" mutation
 * never take the tick lock, and they lock the control row BEFORE they touch
 * `aurora_credentials`. That keeps them a prefix of the order above, so a relink
 * waits for an in-flight batch to commit instead of deadlocking with it.
 *
 * `FOR SHARE` followed by the lease `UPDATE` in one transaction is safe only
 * because step 2 serializes every fenced batch for a user: two batches never
 * hold the share lock at once and race to upgrade it.
 */
import { and, desc, eq, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import type { BackgroundJobStatus } from '../../background-jobs';
import { backgroundJobRuns } from '../../schema/app/background-job-runs';
import { providerSyncControls } from '../../schema/app/provider-sync-controls';
import { auroraCredentials } from '../../schema/auth/mappings';
import { BackgroundJobAttemptLostError } from '../background-jobs';
import { rowsOf } from '../util/rows';

/** Any Drizzle Postgres database or transaction. */
export type ProviderSyncDb = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

/**
 * Runs one write batch in one transaction, behind whatever fences its owner
 * applies. The sync runners take one of these instead of calling
 * `db.transaction` so a background job can put its attempt fence, the link
 * generation check and the credential lease around every batch.
 */
export type SyncBatchRunner = <Result>(callback: (transaction: ProviderSyncDb) => Promise<Result>) => Promise<Result>;

export type ProviderSyncKey = { userId: string; boardType: string };

/** Record only the last eligible routine result, alongside the credential write in its fenced transaction. */
export type RoutineSyncRecorder = (transaction: ProviderSyncDb, outcome: 'succeeded' | 'failed') => Promise<void>;

export function routineSyncRecorder(
  fence: ProviderSyncKey & { linkGeneration: string; runId: string },
): RoutineSyncRecorder {
  return async (transaction, outcome) => {
    // Worker images may arrive before the production migration. Probe the
    // catalog without referencing a missing column and aborting the sync.
    const columns = await transaction.execute(sql`
      SELECT attname FROM pg_catalog.pg_attribute
      WHERE attrelid = to_regclass('provider_sync_controls')
        AND attname IN ('last_routine_outcome', 'last_routine_outcome_at')
        AND NOT attisdropped AND has_column_privilege(attrelid, attnum, 'UPDATE')
    `);
    if (rowsOf(columns).length !== 2) {
      return;
    }
    await transaction
      .update(providerSyncControls)
      .set({ lastRoutineOutcome: outcome, lastRoutineOutcomeAt: sql`clock_timestamp()` })
      .where(
        and(
          keyMatches(fence),
          eq(providerSyncControls.linkGeneration, fence.linkGeneration),
          eq(providerSyncControls.activeRunId, fence.runId),
        ),
      );
  };
}

/** The link this job was queued for has been relinked or unlinked since. Never retry. */
export class StaleLinkGenerationError extends Error {
  constructor() {
    super('The board link changed since this sync was queued');
    this.name = 'StaleLinkGenerationError';
  }
}

/** Another run holds a live lease on this credential. */
export class CredentialLeaseLostError extends Error {
  constructor() {
    super('Another sync holds this credential');
    this.name = 'CredentialLeaseLostError';
  }
}

/**
 * An error that means "stop writing", not "this credential failed": a fence
 * refused the batch. Runners rethrow these untouched instead of recording them
 * as a sync failure on the credential. An abort is recognised separately, by
 * the caller's own signal being aborted: matching on the error name would also
 * catch a daemon's unrelated timeout and skip its failure bookkeeping.
 */
export function isSyncFenceError(error: unknown): boolean {
  return (
    error instanceof StaleLinkGenerationError ||
    error instanceof CredentialLeaseLostError ||
    error instanceof BackgroundJobAttemptLostError
  );
}

const keyMatches = ({ userId, boardType }: ProviderSyncKey) =>
  and(eq(providerSyncControls.userId, userId), eq(providerSyncControls.boardType, boardType));

/**
 * Start a new link generation: every job queued before this call now fails its
 * first fenced batch. Clears the pending run and the lease with it, because both
 * belonged to the old generation. Upserts, so it is also how a row is created.
 */
export async function rotateLinkGeneration(
  transaction: ProviderSyncDb,
  input: ProviderSyncKey & { linked: boolean },
): Promise<{ linkGeneration: string }> {
  const [row] = await transaction
    .insert(providerSyncControls)
    .values({ userId: input.userId, boardType: input.boardType, linked: input.linked })
    .onConflictDoUpdate({
      target: [providerSyncControls.userId, providerSyncControls.boardType],
      set: {
        linkGeneration: sql`gen_random_uuid()`,
        linked: input.linked,
        pendingRunId: null,
        notifyRequester: false,
        activeRunId: null,
        activeLeaseUntil: null,
        lastRoutineOutcome: null,
        lastRoutineOutcomeAt: null,
        updatedAt: sql`now()`,
      },
    })
    .returning({ linkGeneration: providerSyncControls.linkGeneration });
  if (input.linked) {
    // A relink is a fresh start: a Retry-After hold earned by the old link
    // must not keep the new one out of the routine claim for up to 6 h. After
    // the control row, as the lock order above requires.
    await transaction
      .update(auroraCredentials)
      .set({ providerRetryAfterUntil: null })
      .where(and(eq(auroraCredentials.userId, input.userId), eq(auroraCredentials.boardType, input.boardType)));
  }
  return { linkGeneration: row.linkGeneration };
}

/**
 * Create the control row for a credential linked before rows existed, without
 * starting a new generation: two concurrent callers both land on one row, and
 * no queued job is fenced off by it.
 */
export async function ensureProviderSyncControl(transaction: ProviderSyncDb, key: ProviderSyncKey): Promise<void> {
  // Drizzle's insert names even defaulted columns. A worker that deploys
  // before the migrator must still be able to adopt a legacy link.
  await transaction.execute(sql`
    INSERT INTO ${providerSyncControls} (user_id, board_type, linked)
    VALUES (${key.userId}, ${key.boardType}, true)
    ON CONFLICT DO NOTHING
  `);
}

/**
 * Read the control row without locking it: the generation a routine sync
 * fences its batches with. The fence re-checks it under `FOR SHARE` in every
 * batch, so a relink between this read and the first batch is caught there.
 */
export async function readProviderSyncControl(
  database: ProviderSyncDb,
  key: ProviderSyncKey,
): Promise<{ linkGeneration: string; linked: boolean } | undefined> {
  const [row] = await database
    .select({ linkGeneration: providerSyncControls.linkGeneration, linked: providerSyncControls.linked })
    .from(providerSyncControls)
    .where(keyMatches(key));
  return row;
}

/** Lock the control row for a read-modify-write (the "Sync now" path). */
export async function lockProviderSyncControl(transaction: ProviderSyncDb, key: ProviderSyncKey) {
  const [row] = await transaction.select().from(providerSyncControls).where(keyMatches(key)).for('update');
  return row;
}

/**
 * The link-generation fence. Holds the row `FOR SHARE` until the batch commits,
 * so a relink (which updates the row) waits for the batch and every later batch
 * sees the new generation.
 */
export async function assertLinkGenerationCurrent(
  transaction: ProviderSyncDb,
  input: ProviderSyncKey & { linkGeneration: string },
): Promise<void> {
  const [row] = await transaction
    .select({ linkGeneration: providerSyncControls.linkGeneration, linked: providerSyncControls.linked })
    .from(providerSyncControls)
    .where(keyMatches(input))
    .for('share');
  if (!row || !row.linked || row.linkGeneration !== input.linkGeneration) {
    throw new StaleLinkGenerationError();
  }
}

/**
 * Take or renew the credential lease for `runId`. Succeeds when the lease is
 * free, already this run's, or past its time; false means another run holds a
 * live lease. Uses the database clock on both sides so app skew cannot matter.
 */
export async function acquireCredentialSyncLease(
  transaction: ProviderSyncDb,
  input: ProviderSyncKey & { runId: string; ttlMs: number },
): Promise<boolean> {
  if (!Number.isInteger(input.ttlMs) || input.ttlMs <= 0) {
    throw new Error('Invalid lease TTL');
  }
  const acquired = await transaction
    .update(providerSyncControls)
    .set({
      activeRunId: input.runId,
      activeLeaseUntil: sql`clock_timestamp() + make_interval(secs => ${input.ttlMs / 1000}::double precision)`,
      updatedAt: sql`now()`,
    })
    .where(
      and(
        keyMatches(input),
        or(
          sql`${providerSyncControls.activeRunId} IS NULL`,
          eq(providerSyncControls.activeRunId, input.runId),
          sql`${providerSyncControls.activeLeaseUntil} IS NULL`,
          sql`${providerSyncControls.activeLeaseUntil} <= clock_timestamp()`,
        ),
      ),
    )
    .returning({ userId: providerSyncControls.userId });
  return acquired.length > 0;
}

/** Drop the lease if `runId` still holds it. A lease another run took over is left alone. */
export async function releaseCredentialSyncLease(
  transaction: ProviderSyncDb,
  input: ProviderSyncKey & { runId: string },
): Promise<void> {
  await transaction
    .update(providerSyncControls)
    .set({ activeRunId: null, activeLeaseUntil: null, updatedAt: sql`now()` })
    .where(and(keyMatches(input), eq(providerSyncControls.activeRunId, input.runId)));
}

/** Point the control row at the interactive run a later "Sync now" should coalesce onto. */
export async function setPendingProviderSyncRun(
  transaction: ProviderSyncDb,
  input: ProviderSyncKey & { runId: string },
): Promise<void> {
  await transaction
    .update(providerSyncControls)
    .set({ pendingRunId: input.runId, updatedAt: sql`now()` })
    .where(keyMatches(input));
}

/** Clear the pending run if it is still `runId`. */
export async function clearPendingProviderSyncRun(
  transaction: ProviderSyncDb,
  input: ProviderSyncKey & { runId: string },
): Promise<void> {
  await transaction
    .update(providerSyncControls)
    .set({ pendingRunId: null, updatedAt: sql`now()` })
    .where(and(keyMatches(input), eq(providerSyncControls.pendingRunId, input.runId)));
}

/**
 * A climber asked for a sync while another run held the lease; tell them when
 * it lands. Written only: the completion notification that reads it is #5618.
 */
export async function markProviderSyncRequesterWaiting(
  transaction: ProviderSyncDb,
  input: ProviderSyncKey,
): Promise<void> {
  await transaction
    .update(providerSyncControls)
    .set({ notifyRequester: true, updatedAt: sql`now()` })
    .where(keyMatches(input));
}

const NON_TERMINAL_RUN_STATUSES: BackgroundJobStatus[] = ['queued', 'running', 'retrying'];

// These are job/infrastructure failures, not rejected board credentials. The
// runner cannot record them after losing its attempt fence; reconciliation is
// the remaining owner that can explain why the import stopped (#8001).
const INCOMPLETE_IMPORT_ERRORS = new Set([
  'RETRIES_EXHAUSTED',
  'QUEUE_EXPIRED',
  'JOB_MISSING',
  'RESULT_MISSING',
  'ATTEMPT_FAILED',
]);
const INCOMPLETE_IMPORT_MESSAGE = 'Your board import did not finish. Try Sync now again.';

/**
 * The interactive run a new request should join instead of queueing its own:
 * the control row's pending run while it is still queued, running or retrying.
 * Null when there is none, or it already finished (the reconciler clears those).
 *
 * The family queue is `stately` with one retry slot per key, so coalescing has
 * to happen here, before an enqueue, never by leaning on pg-boss to hold two
 * queued runs for one credential.
 */
export async function coalesceInteractiveRun(
  transaction: ProviderSyncDb,
  key: ProviderSyncKey,
): Promise<{ runId: string; status: BackgroundJobStatus } | null> {
  const [row] = await transaction
    .select({ runId: backgroundJobRuns.id, status: backgroundJobRuns.status })
    .from(providerSyncControls)
    .innerJoin(backgroundJobRuns, eq(backgroundJobRuns.id, providerSyncControls.pendingRunId))
    .where(and(keyMatches(key), inArray(backgroundJobRuns.status, NON_TERMINAL_RUN_STATUSES)));
  return row ?? null;
}

/**
 * One bounded reconciler pass: clear `active_run_id`/`pending_run_id` that point
 * at a run which finished or no longer exists. A worker that dies mid-run leaves
 * both behind; without this a "Sync now" would coalesce onto a dead run forever
 * and the lease would block every other run until its TTL. A run the ledger
 * still shows as queued, running or retrying keeps both. Surface an exhausted
 * interactive import on its unchanged link before dropping its last pointer.
 */
export async function clearFinishedProviderSyncRuns(database: ProviderSyncDb, limit = 100): Promise<number> {
  const runIsFinished = (column: typeof providerSyncControls.pendingRunId | typeof providerSyncControls.activeRunId) =>
    sql`NOT EXISTS (
      SELECT 1 FROM ${backgroundJobRuns}
      WHERE ${backgroundJobRuns.id} = ${column}
        AND ${backgroundJobRuns.status} IN ('queued', 'running', 'retrying')
    )`;
  const candidates = await database
    .select({
      userId: providerSyncControls.userId,
      boardType: providerSyncControls.boardType,
      pendingRunId: providerSyncControls.pendingRunId,
      activeRunId: providerSyncControls.activeRunId,
      linkGeneration: providerSyncControls.linkGeneration,
    })
    .from(providerSyncControls)
    .where(
      or(
        and(isNotNull(providerSyncControls.pendingRunId), runIsFinished(providerSyncControls.pendingRunId)),
        and(isNotNull(providerSyncControls.activeRunId), runIsFinished(providerSyncControls.activeRunId)),
      ),
    )
    .limit(limit);
  let cleared = 0;
  for (const candidate of candidates) {
    const updated = await database.transaction(async (transaction) => {
      // Control before credential, like link and Sync now. Compare the whole
      // observed generation/run state after taking the lock: a new link or
      // replacement run must not inherit the old run's failure.
      const [current] = await transaction
        .select()
        .from(providerSyncControls)
        .where(
          and(
            keyMatches(candidate),
            eq(providerSyncControls.linkGeneration, candidate.linkGeneration),
            sql`${providerSyncControls.pendingRunId} IS NOT DISTINCT FROM ${candidate.pendingRunId}::uuid`,
            sql`${providerSyncControls.activeRunId} IS NOT DISTINCT FROM ${candidate.activeRunId}::uuid`,
          ),
        )
        .for('update');
      if (!current) {
        return false;
      }

      const runIds = [current.pendingRunId, current.activeRunId].filter((runId): runId is string => runId !== null);
      // Do not lock the ledger after the control row: workers lock those in
      // the opposite order. Terminal runs never return to a live state; a
      // replay creates a new run. A live read can safely wait until next pass.
      const runs = await transaction
        .select()
        .from(backgroundJobRuns)
        .where(inArray(backgroundJobRuns.id, runIds))
        .orderBy(desc(backgroundJobRuns.createdAt));
      const liveRunIds = new Set(
        runs.filter((run) => NON_TERMINAL_RUN_STATUSES.includes(run.status)).map((run) => run.id),
      );
      const failedImport = runs.find(
        (run) =>
          run.status === 'failed' &&
          (run.family === 'aurora-user-sync' || run.family === 'kilter-user-sync') &&
          INCOMPLETE_IMPORT_ERRORS.has(run.errorCode ?? '') &&
          run.payload.userId === current.userId &&
          run.payload.boardType === current.boardType &&
          run.payload.linkGeneration === current.linkGeneration,
      );
      if (current.linked && liveRunIds.size === 0 && failedImport) {
        await transaction
          .update(auroraCredentials)
          .set({
            syncStatus: 'error',
            syncError: INCOMPLETE_IMPORT_MESSAGE,
            lastSyncError: sql`COALESCE(${auroraCredentials.lastSyncError}, ${INCOMPLETE_IMPORT_MESSAGE})`,
            updatedAt: sql`now()`,
          })
          .where(
            and(
              eq(auroraCredentials.userId, current.userId),
              eq(auroraCredentials.boardType, current.boardType),
              inArray(auroraCredentials.syncStatus, ['pending', 'active', 'error']),
              isNull(auroraCredentials.syncError),
              // A worker can finish its import before losing the final job
              // settlement. Do not replace that success (or a later run's).
              or(isNull(auroraCredentials.lastSyncAt), lt(auroraCredentials.lastSyncAt, failedImport.createdAt)),
            ),
          );
      }

      const pendingFinished = current.pendingRunId !== null && !liveRunIds.has(current.pendingRunId);
      const activeFinished = current.activeRunId !== null && !liveRunIds.has(current.activeRunId);
      if (!pendingFinished && !activeFinished) {
        return false;
      }
      await transaction
        .update(providerSyncControls)
        .set({
          pendingRunId: pendingFinished ? null : current.pendingRunId,
          activeRunId: activeFinished ? null : current.activeRunId,
          activeLeaseUntil: activeFinished ? null : current.activeLeaseUntil,
          updatedAt: sql`now()`,
        })
        .where(keyMatches(candidate));
      return true;
    });
    if (updated) {
      cleared++;
    }
  }
  return cleared;
}
