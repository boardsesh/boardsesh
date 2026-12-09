import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { integrationCredentials, integrationExports } from '@boardsesh/db/schema';
import { BackgroundJobError, type BackgroundJobContext } from '../workers/families/types';
import { enabledBatchFamiliesOrNone } from '../services/batch-schedules';
import { assertIntegrationWorkerAvailable, isIntegrationExportEnabled } from './availability';
import { getFreshAccessToken } from './credentials';
import { canAutomaticallyExportSession } from './export-consent';
import { getProvider, type ProviderName } from './registry';
import { IntegrationHttpError } from './strava';
import { PersonalSessionExportError, requirePersonalSessionExportAccess } from './personal-session-export';
import type { IntegrationExportRow } from './export-service';

const activitySchema = z.object({
  name: z.string().min(1),
  description: z.string(),
  startDateLocal: z.string().min(1),
  elapsedSeconds: z.number().int().positive(),
});

const MAX_CREATE_ATTEMPTS = 5;
const MAX_RETRY_AFTER_SECONDS = 24 * 60 * 60;

/** Remote creates have no public idempotency key: only a definite rejection is safe to retry. */
export function classifyCreateFailure(error: unknown): 'rate_limited' | 'rejected' | 'uncertain' {
  if (!(error instanceof IntegrationHttpError)) {
    return 'uncertain';
  }
  if (error.statusCode === 429) {
    return 'rate_limited';
  }
  if (error.statusCode >= 400 && error.statusCode < 500 && error.statusCode !== 408) {
    return 'rejected';
  }
  return 'uncertain';
}

async function settle(
  context: BackgroundJobContext,
  row: IntegrationExportRow,
  status: 'error' | 'uncertain' | 'cancelled',
  error: string,
): Promise<void> {
  const transaction = context.transactionAfterAbort?.bind(context) ?? context.transaction.bind(context);
  await transaction(async (database) => {
    await database
      .update(integrationExports)
      .set({
        status,
        error,
        updatedAt: new Date(),
        // A known rejection or cancellation happened without a remote activity.
        ...(status === 'uncertain' ? {} : { dispatchedAt: null }),
      })
      .where(
        and(
          eq(integrationExports.id, row.id),
          eq(integrationExports.jobRunId, context.runId),
          // Another request may have reconciled an expired upload as uncertain.
          // Never downgrade a success or override a newer enqueue.
          eq(integrationExports.status, row.status),
        ),
      );
  });
}

/** Execute under the job framework's attempt fence; HTTP never holds a transaction open. */
export async function executeIntegrationExport(context: BackgroundJobContext, exportId: bigint): Promise<void> {
  const [row] = await context.database
    .select()
    .from(integrationExports)
    .where(eq(integrationExports.id, exportId))
    .limit(1);
  if (!row || row.jobRunId !== context.runId || !['queued', 'uploading'].includes(row.status)) {
    return;
  }
  if (row.status === 'uploading' || row.dispatchedAt) {
    // This is a resumed job whose predecessor might have created the activity.
    await settle(context, row, 'uncertain', 'The previous upload outcome could not be confirmed');
    return;
  }
  const providerName = row.provider as ProviderName;
  const provider = getProvider(providerName);
  const parsedActivity = activitySchema.safeParse(row.snapshot?.activity);
  if (!provider || !parsedActivity.success || !row.credentialId || !row.connectionGeneration) {
    await settle(context, row, 'error', 'Export configuration is incomplete');
    return;
  }

  try {
    assertIntegrationWorkerAvailable(row.userId, providerName);
    if (!isIntegrationExportEnabled(providerName) || !enabledBatchFamiliesOrNone().has('integration-export')) {
      await settle(context, row, 'cancelled', 'Integration exports are paused');
      return;
    }
  } catch {
    await settle(context, row, 'cancelled', 'Export is no longer available');
    return;
  }
  try {
    // Reauthorize current session access, while preserving the accepted snapshot.
    await requirePersonalSessionExportAccess(row.sessionId, row.userId, context.database);
  } catch (error) {
    if (!(error instanceof PersonalSessionExportError)) {
      throw new BackgroundJobError('INTEGRATION_ACCESS_UNAVAILABLE');
    }
    await settle(context, row, 'cancelled', 'Export is no longer available');
    return;
  }

  const [credential] = await context.database
    .select()
    .from(integrationCredentials)
    .where(eq(integrationCredentials.id, row.credentialId))
    .limit(1);
  if (
    !credential ||
    credential.connectionGeneration !== row.connectionGeneration ||
    credential.externalAccountId !== row.externalAccountId ||
    credential.status !== 'active' ||
    (row.trigger === 'automatic' && !(await canAutomaticallyExportSession(context.database, credential, row.sessionId)))
  ) {
    await settle(context, row, 'cancelled', 'The linked account or automatic sharing preference changed');
    return;
  }

  let accessToken: string;
  try {
    accessToken = await getFreshAccessToken(credential, context);
  } catch (error) {
    // Token acquisition has not created an activity; bounded job retries are safe.
    if (error instanceof IntegrationHttpError && [400, 401, 403].includes(error.statusCode)) {
      await settle(context, row, 'error', 'Reconnect your account before exporting');
      return;
    }
    throw new BackgroundJobError('INTEGRATION_TOKEN_UNAVAILABLE');
  }

  const uploading = await context.transaction(async (database) => {
    // Match enqueue/disconnect's lock order: credential first, export second.
    const [currentCredential] = await database
      .select()
      .from(integrationCredentials)
      .where(eq(integrationCredentials.id, row.credentialId!))
      .limit(1)
      .for('update');
    if (
      !currentCredential ||
      currentCredential.connectionGeneration !== row.connectionGeneration ||
      currentCredential.externalAccountId !== row.externalAccountId ||
      currentCredential.status !== 'active' ||
      (row.trigger === 'automatic' &&
        !(await canAutomaticallyExportSession(database, currentCredential, row.sessionId)))
    ) {
      return null;
    }
    const [claimed] = await database
      .update(integrationExports)
      .set({
        status: 'uploading',
        dispatchedAt: new Date(),
        updatedAt: new Date(),
        attemptCount: row.attemptCount + 1,
        error: null,
      })
      .where(
        and(
          eq(integrationExports.id, row.id),
          eq(integrationExports.jobRunId, context.runId),
          eq(integrationExports.status, 'queued'),
        ),
      )
      .returning();
    return claimed ?? null;
  });
  if (!uploading) {
    await settle(context, row, 'cancelled', 'The linked account or automatic sharing preference changed');
    return;
  }

  let uploaded: { externalActivityId: string; url: string };
  try {
    context.signal.throwIfAborted();
    uploaded = await provider.uploadSessionActivity(accessToken, parsedActivity.data, context.signal);
  } catch (error) {
    const failure = classifyCreateFailure(error);
    if (failure === 'rate_limited') {
      const requestedDelay = error instanceof IntegrationHttpError ? error.retryAfterSeconds : undefined;
      const delay = Math.max(30, Math.ceil(requestedDelay ?? 900));
      if (uploading.attemptCount >= MAX_CREATE_ATTEMPTS || delay > MAX_RETRY_AFTER_SECONDS) {
        await settle(context, uploading, 'error', 'Strava is busy. Try exporting again later');
        return;
      }
      await context.transaction(async (database) => {
        // A 429 is a definite rejection. Queue its follow-up in the same commit
        // that releases the dispatched marker; no sleeping worker or blind retry.
        const [current] = await database
          .select()
          .from(integrationExports)
          .where(
            and(
              eq(integrationExports.id, row.id),
              eq(integrationExports.jobRunId, context.runId),
              eq(integrationExports.status, 'uploading'),
            ),
          )
          .limit(1)
          .for('update');
        if (!current) {
          return;
        }
        const followUp = await context.enqueue(database, {
          family: 'integration-export',
          payload: { exportId: row.id.toString() },
          singletonKey: `${row.id}:${uploading.attemptCount}`,
          startAfterSeconds: delay,
        });
        await database
          .update(integrationExports)
          .set({
            jobRunId: followUp.runId,
            status: 'queued',
            dispatchedAt: null,
            error: null,
            updatedAt: new Date(),
          })
          .where(eq(integrationExports.id, row.id));
      });
      return;
    }
    if (failure === 'rejected') {
      await settle(
        context,
        uploading,
        'error',
        error instanceof IntegrationHttpError && [401, 403].includes(error.statusCode)
          ? 'Reconnect your account before exporting'
          : 'Strava rejected this activity',
      );
      if (error instanceof IntegrationHttpError && [401, 403].includes(error.statusCode)) {
        await context.transaction(async (database) => {
          await database
            .update(integrationCredentials)
            .set({
              status: 'expired',
              lastError: 'Reconnect your account before exporting',
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(integrationCredentials.id, credential.id),
                eq(integrationCredentials.connectionGeneration, row.connectionGeneration!),
                eq(integrationCredentials.status, 'active'),
              ),
            );
        });
      }
      return;
    }
    await settle(context, uploading, 'uncertain', 'Strava may have received this activity. Check before retrying');
    return;
  }

  // A failure here leaves uploading+dispatchedAt: recovery will expose UNCERTAIN.
  // It must never fall into the provider-error path and enable another create.
  await context.transaction(async (database) => {
    // Disconnect/revoke takes the same locks before erasing provider data. A
    // response that arrives afterwards may preserve dedupe, never restore it.
    const [currentCredential] = await database
      .select()
      .from(integrationCredentials)
      .where(eq(integrationCredentials.id, credential.id))
      .for('update');
    const [currentExport] = await database
      .select()
      .from(integrationExports)
      .where(eq(integrationExports.id, row.id))
      .for('update');
    if (
      !currentExport ||
      currentExport.jobRunId !== context.runId ||
      !['uploading', 'uncertain'].includes(currentExport.status)
    ) {
      throw new BackgroundJobError('INTEGRATION_ATTEMPT_LOST', { retryable: false });
    }
    const stillAuthorized =
      currentCredential?.status === 'active' &&
      currentCredential.connectionGeneration === row.connectionGeneration &&
      currentCredential.externalAccountId === row.externalAccountId &&
      currentExport.connectionGeneration === row.connectionGeneration &&
      currentExport.externalAccountId === row.externalAccountId &&
      !!currentExport.snapshot;
    const [saved] = await database
      .update(integrationExports)
      .set({
        status: 'success',
        externalActivityId: stillAuthorized ? uploaded.externalActivityId : null,
        ...(stillAuthorized ? {} : { snapshot: null, externalAccountId: null }),
        error: null,
        syncedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(integrationExports.id, row.id),
          eq(integrationExports.jobRunId, context.runId),
          eq(integrationExports.status, currentExport.status),
        ),
      )
      .returning({ id: integrationExports.id });
    if (!saved) {
      throw new BackgroundJobError('INTEGRATION_ATTEMPT_LOST', { retryable: false });
    }
    if (!stillAuthorized) {
      return;
    }
    await database
      .update(integrationCredentials)
      .set({ lastSyncAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(integrationCredentials.id, credential.id),
          eq(integrationCredentials.connectionGeneration, row.connectionGeneration!),
        ),
      );
  });
}
