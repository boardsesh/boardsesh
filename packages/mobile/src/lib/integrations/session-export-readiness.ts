import { getLocalUserId } from '@boardsesh/offline-sync';
import { getAuthToken, captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../auth-store';
import { userIdFromJwt } from '../jwt-user-id';
import { getDatabaseHandle } from '../../db';
import { getConnectivitySnapshot } from '../connectivity/connectivity-store';
import { readIntegrationFinalizationIntents } from './session-finalization-store';

export class SessionExportNotReadyError extends Error {
  constructor() {
    super('Session has unsaved changes');
    this.name = 'SessionExportNotReadyError';
  }
}

/** Read at the action boundary; a stale summary must not export missing ticks. */
export async function assertSessionExportReady(sessionId: string): Promise<void> {
  if (getConnectivitySnapshot().effectiveOffline) {
    throw new SessionExportNotReadyError();
  }
  const pending = await readSessionExportPendingWrites(sessionId);
  if (pending.ticks > 0 || pending.workouts > 0) {
    throw new SessionExportNotReadyError();
  }
}

/**
 * Export needs a stronger guarantee than the recap's pending-create counter:
 * failed writes and edits/deletes also make the server's copy incomplete.
 * Legacy edits/deletes may contain only a tick UUID. Resolve their session from
 * SQLite; if that row is gone, block conservatively until the write is resolved.
 */
export async function readSessionExportPendingWrites(sessionId: string) {
  const { database, userId, generation } = await getSessionExportOwner();
  // Read the preparation marker first: its successful write happens only after
  // enqueueing, so the subsequent outbox read cannot miss that new mutation.
  const intents = await readIntegrationFinalizationIntents(userId);
  // Malformed JSON and failed SQLite reads reject, never imply an empty outbox.
  const pending = await database.getFirstAsync<{ ticks: number | null; workouts: number | null }>(
    `SELECT
       SUM(CASE WHEN mutation.table_name = 'boardsesh_ticks' THEN 1 ELSE 0 END) AS ticks,
       SUM(CASE WHEN mutation.table_name = 'session_workouts' THEN 1 ELSE 0 END) AS workouts
     FROM pending_mutations AS mutation
     LEFT JOIN boardsesh_ticks AS tick ON mutation.table_name = 'boardsesh_ticks'
       AND tick.uuid = COALESCE(json_extract(mutation.payload, '$.uuid'), mutation.idempotency_key)
     WHERE mutation.status IN ('pending', 'dead_letter')
       AND mutation.table_name IN ('boardsesh_ticks', 'session_workouts')
       AND (
         json_extract(mutation.payload, '$.sessionId') = ? OR tick.session_id = ?
         OR (
           json_extract(mutation.payload, '$.sessionId') IS NULL
           AND ((mutation.table_name = 'boardsesh_ticks' AND mutation.operation IN ('update', 'delete') AND tick.uuid IS NULL)
             OR mutation.table_name = 'session_workouts')
         )
       )`,
    [sessionId, sessionId],
  );
  if (!isAuthCredentialGenerationCurrent(generation)) {
    throw new SessionExportNotReadyError();
  }
  // A captured workout whose preparation failed has no outbox row yet. Keep
  // manual uploads and photo previews blocked until that snapshot is queued.
  const intent = intents.find((entry) => entry.sessionId === sessionId);
  const unpreparedWorkout = Boolean(intent?.workout && !intent.workoutPrepared);
  return {
    finalizing: Boolean(intent),
    ticks: pending?.ticks ?? 0,
    workouts: (pending?.workouts ?? 0) + Number(unpreparedWorkout),
  };
}

/** Never prepare or inspect another account’s local write queue. */
export async function getSessionExportOwnedDatabase() {
  return (await getSessionExportOwner()).database;
}

async function getSessionExportOwner() {
  const database = getDatabaseHandle();
  if (!database) {
    throw new SessionExportNotReadyError();
  }
  const generation = captureAuthCredentialGeneration();
  const token = await getAuthToken();
  const userId = token ? userIdFromJwt(token) : null;
  if (!userId || (await getLocalUserId(database)) !== userId || !isAuthCredentialGenerationCurrent(generation)) {
    throw new SessionExportNotReadyError();
  }
  return { database, userId, generation };
}
