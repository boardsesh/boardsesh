// Durable session export requests. The worker owns every remote activity creation.
import { randomUUID } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import type { IntegrationExportResult } from '@boardsesh/shared-schema';
import { reconcileBackgroundJobRun } from '@boardsesh/db/queries';
import { backgroundJobRuns, integrationCredentials, integrationExports } from '@boardsesh/db/schema';
import { db } from '../db/client';
import { getProvider, providerDbToEnum, SUPPORTED_PROVIDERS, type ProviderName } from './registry';
import { loadPersonalSessionExport } from './personal-session-export';
import { assertIntegrationAvailable, isIntegrationExportEnabled } from './availability';
import { requireJobQueue } from '../services/job-queue';
import { enabledBatchFamiliesOrNone } from '../services/batch-schedules';
import { enqueueBackgroundJobOn } from '../workers/jobs';
import { canAutomaticallyExportSession } from './export-consent';

export const EXPORT_SESSION_TYPE = 'party';
export type IntegrationExportRow = typeof integrationExports.$inferSelect;

/** Older pending/error rows cannot establish whether a remote create succeeded. */
export function exportState(row: Pick<IntegrationExportRow, 'status' | 'snapshot'>): IntegrationExportResult['state'] {
  switch (row.status) {
    case 'success':
      return 'SUCCEEDED';
    case 'queued':
      return 'QUEUED';
    case 'uploading':
      return 'UPLOADING';
    case 'cancelled':
      return 'CANCELLED';
    case 'error':
      return row.snapshot ? 'FAILED' : 'UNCERTAIN';
    default:
      return 'UNCERTAIN';
  }
}

export function mapExportRowToResult(row: IntegrationExportRow): IntegrationExportResult {
  const state = exportState(row);
  const provider = row.provider as ProviderName;
  const externalActivityId = row.externalActivityId ?? null;
  return {
    provider: providerDbToEnum(provider),
    sessionId: row.sessionId,
    state,
    externalActivityId,
    externalActivityUrl: externalActivityId ? (getProvider(provider)?.activityUrl(externalActivityId) ?? null) : null,
    // syncedAt used to double as a claim timestamp. Only a successful result is synced.
    syncedAt: state === 'SUCCEEDED' ? row.syncedAt.toISOString() : null,
    error:
      state === 'FAILED' || state === 'UNCERTAIN' || state === 'CANCELLED'
        ? (row.error ??
          (state === 'UNCERTAIN' ? 'Check Strava before retrying this export' : 'Export was not completed'))
        : null,
  };
}

export async function findExportRow(
  provider: ProviderName,
  userId: string,
  sessionId: string,
): Promise<IntegrationExportRow | null> {
  const [row] = await db
    .select()
    .from(integrationExports)
    .where(
      and(
        eq(integrationExports.provider, provider),
        eq(integrationExports.userId, userId),
        eq(integrationExports.sessionType, EXPORT_SESSION_TYPE),
        eq(integrationExports.sessionId, sessionId),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** Reconcile an exhausted job without ever interpreting a lost response as no activity. */
export async function getSessionIntegrationExport(
  userId: string,
  provider: ProviderName,
  sessionId: string,
): Promise<IntegrationExportResult | null> {
  let row = await findExportRow(provider, userId, sessionId);
  if (!row) {
    return null;
  }
  if ((row.status === 'queued' || row.status === 'uploading') && row.jobRunId) {
    await reconcileBackgroundJobRun(db, row.jobRunId);
    const [run] = await db.select().from(backgroundJobRuns).where(eq(backgroundJobRuns.id, row.jobRunId)).limit(1);
    const stopped = !run || ['failed', 'cancelled', 'succeeded'].includes(run.status);
    const interruptedCreate = row.status === 'uploading' && run?.status === 'retrying';
    if (stopped || interruptedCreate) {
      const status = row.dispatchedAt ? 'uncertain' : 'error';
      const [settled] = await db
        .update(integrationExports)
        .set({
          status,
          error: status === 'uncertain' ? 'The upload outcome could not be confirmed' : 'Export could not be completed',
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(integrationExports.id, row.id),
            eq(integrationExports.jobRunId, row.jobRunId),
            eq(integrationExports.status, row.status),
          ),
        )
        .returning();
      row = settled ?? (await findExportRow(provider, userId, sessionId)) ?? row;
    }
  }
  return mapExportRowToResult(row);
}

/** Queue one immutable personal activity; concurrent requests share its export row. */
export async function syncPartySessionForUser(
  provider: ProviderName,
  userId: string,
  sessionId: string,
  options: { automatic?: boolean } = {},
): Promise<IntegrationExportResult> {
  assertIntegrationAvailable(userId, provider);
  if (!isIntegrationExportEnabled(provider) || !enabledBatchFamiliesOrNone().has('integration-export')) {
    throw new Error('Integration exports are unavailable');
  }
  const existingResult = await getSessionIntegrationExport(userId, provider, sessionId);
  // Reopening a recap is not consent to retry a stopped export. Automatic 429
  // retries are bounded by the worker; all other retries require the share button.
  if (existingResult && (options.automatic || !['FAILED', 'CANCELLED'].includes(existingResult.state))) {
    return existingResult;
  }
  const snapshot = await loadPersonalSessionExport(sessionId, userId);
  const boss = requireJobQueue();
  const result = await db.transaction(async (transaction) => {
    // A credential lock serializes enqueue against disconnect/reconnect and opt-out.
    const [credential] = await transaction
      .select()
      .from(integrationCredentials)
      .where(and(eq(integrationCredentials.provider, provider), eq(integrationCredentials.userId, userId)))
      .limit(1)
      .for('update');
    if (!credential) {
      throw new Error('Integration not connected');
    }
    if (credential.status !== 'active') {
      throw new Error('Integration credential is not usable');
    }
    if (options.automatic && !(await canAutomaticallyExportSession(transaction, credential, sessionId))) {
      throw new Error('Automatic export is disabled for this session');
    }

    const runId = randomUUID();
    const now = new Date();
    const values = {
      provider,
      userId,
      sessionId,
      sessionType: EXPORT_SESSION_TYPE,
      status: 'queued',
      error: null,
      externalActivityId: null,
      credentialId: credential.id,
      connectionGeneration: credential.connectionGeneration,
      externalAccountId: credential.externalAccountId,
      snapshot,
      trigger: options.automatic ? 'automatic' : 'manual',
      jobRunId: runId,
      attemptCount: 0,
      dispatchedAt: null,
      updatedAt: now,
    };
    const [inserted] = await transaction.insert(integrationExports).values(values).onConflictDoNothing().returning();
    let claimed = inserted;
    if (!claimed) {
      const [existing] = await transaction
        .select()
        .from(integrationExports)
        .where(
          and(
            eq(integrationExports.provider, provider),
            eq(integrationExports.userId, userId),
            eq(integrationExports.sessionType, EXPORT_SESSION_TYPE),
            eq(integrationExports.sessionId, sessionId),
          ),
        )
        .limit(1)
        .for('update');
      if (!existing) {
        throw new Error('Export could not be queued');
      }
      // Only known pre-create failures/rejections may retry. Legacy rows are ambiguous.
      if (
        options.automatic ||
        (!existing.snapshot && existing.status !== 'cancelled') ||
        !['error', 'cancelled'].includes(existing.status) ||
        existing.dispatchedAt
      ) {
        return mapExportRowToResult(existing);
      }
      [claimed] = await transaction
        .update(integrationExports)
        // Disconnect erases the snapshot. A never-dispatched cancellation can
        // be explicitly shared again using newly authorized personal facts.
        .set({ ...values, snapshot: existing.snapshot ?? snapshot })
        .where(eq(integrationExports.id, existing.id))
        .returning();
    }
    if (!claimed) {
      throw new Error('Export could not be queued');
    }
    const queued = await enqueueBackgroundJobOn(transaction, boss, {
      family: 'integration-export',
      payload: { exportId: claimed.id.toString() },
      runId,
      // One export row only has one live run. The run ID avoids stately's completed
      // predecessor still occupying a retry slot during a deliberate safe retry.
      singletonKey: runId,
    });
    if (queued.runId !== runId) {
      throw new Error('Export job identity changed');
    }
    return mapExportRowToResult(claimed);
  });
  return result;
}

/** The phone calls this only after its own tick/workout outbox has settled. */
export async function autoSyncSessionForUser(sessionId: string, userId: string): Promise<void> {
  const credentials = await db
    .select()
    .from(integrationCredentials)
    .where(
      and(
        eq(integrationCredentials.userId, userId),
        inArray(integrationCredentials.provider, [...SUPPORTED_PROVIDERS]),
        eq(integrationCredentials.autoSyncEnabled, true),
        eq(integrationCredentials.status, 'active'),
      ),
    );
  // Unlike historical session-end fan-out, finalization propagates enqueue
  // failures so the phone can retry and never mistake dropped work for success.
  for (const credential of credentials) {
    if (!(await canAutomaticallyExportSession(db, credential, sessionId))) {
      continue;
    }
    await syncPartySessionForUser(credential.provider as ProviderName, userId, sessionId, { automatic: true });
  }
}
