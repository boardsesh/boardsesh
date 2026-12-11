// Real Postgres + pg-boss: the export record and durable job share one commit.
import { randomUUID } from 'node:crypto';
import { describe, it, expect, beforeEach, vi } from 'vite-plus/test';
import { eq } from 'drizzle-orm';
import { db } from '../db/client';
import { backgroundJobRuns, boardSessions, integrationCredentials, integrationExports } from '@boardsesh/db/schema';
import { requireJobQueue } from '../services/job-queue';
import { getSessionIntegrationExport, syncPartySessionForUser } from '../integrations/export-service';
import { IntegrationHttpError } from '../integrations/strava';
import { redactIntegrationExports } from '../integrations/redaction';
import { parseIntegrationExportAdminArguments, reconcileIntegrationExport } from '../scripts/integration-export-admin';
import {
  installIntegrationExportQueue,
  executeNextIntegrationExport,
  INTEGRATION_EXPORT_QUEUE,
} from './helpers/integration-export-queue';

const { upload, getToken, loadSnapshot } = vi.hoisted(() => ({
  upload: vi.fn(),
  getToken: vi.fn(),
  loadSnapshot: vi.fn(),
}));
vi.mock('../integrations/availability', () => ({
  assertIntegrationAvailable: vi.fn(),
  assertIntegrationWorkerAvailable: vi.fn(),
  isIntegrationExportEnabled: () => true,
}));
vi.mock('../integrations/credentials', () => ({ getFreshAccessToken: getToken }));
vi.mock('../integrations/personal-session-export', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../integrations/personal-session-export')>()),
  loadPersonalSessionExport: loadSnapshot,
  requirePersonalSessionExportAccess: vi.fn(async () => ({ timezone: null })),
}));
vi.mock('../integrations/registry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../integrations/registry')>()),
  getProvider: () => ({
    provider: 'strava',
    uploadSessionActivity: upload,
    activityUrl: (externalId: string) => `https://www.strava.com/activities/${externalId}`,
  }),
}));
installIntegrationExportQueue();

const USER_ID = 'user-123';
const SESSION_ID = 'durable-export-session';
const snapshot = {
  activity: {
    name: 'Kilter session — 2 sends',
    description: '2 sends',
    startDateLocal: '2026-12-05T10:00:00',
    elapsedSeconds: 3600,
  },
  summary: { sessionId: SESSION_ID },
};
async function row() {
  return (await db.select().from(integrationExports).where(eq(integrationExports.sessionId, SESSION_ID)))[0];
}
async function enqueue(automatic = false) {
  return syncPartySessionForUser('strava', USER_ID, SESSION_ID, { automatic });
}

async function revokeAndRedact() {
  await db.transaction(async (transaction) => {
    await transaction
      .update(integrationCredentials)
      .set({ status: 'revoked', externalAccountId: null, autoSyncEnabled: false, autoSyncEnabledAt: null })
      .where(eq(integrationCredentials.userId, USER_ID));
    await redactIntegrationExports(transaction, USER_ID, 'strava');
  });
}

beforeEach(async () => {
  vi.clearAllMocks();
  await db.delete(integrationExports).where(eq(integrationExports.userId, USER_ID));
  await db.delete(integrationCredentials).where(eq(integrationCredentials.userId, USER_ID));
  await db.insert(integrationCredentials).values({
    userId: USER_ID,
    provider: 'strava',
    externalAccountId: '123',
    connectionGeneration: randomUUID(),
    autoSyncEnabled: true,
    autoSyncEnabledAt: new Date('2026-01-01T00:00:00Z'),
  });
  await db
    .insert(boardSessions)
    .values({
      id: SESSION_ID,
      boardPath: 'kilter/1/1/1/40',
      createdByUserId: USER_ID,
      status: 'ended',
      endedAt: new Date('2026-12-05T11:00:00Z'),
    })
    .onConflictDoNothing();
  getToken.mockResolvedValue('access-token');
  loadSnapshot.mockResolvedValue(snapshot);
  upload.mockResolvedValue({ externalActivityId: 'activity-42', url: 'https://www.strava.com/activities/activity-42' });
});

describe('durable integration export', () => {
  it('requires an explicit reviewed outcome and matching athlete before applying reconciliation', async () => {
    expect(() => parseIntegrationExportAdminArguments(['--export-id', '1', '--absent', '--activity-id', '42'])).toThrow(
      'Choose exactly one',
    );
    expect(() => parseIntegrationExportAdminArguments(['--export-id', '1', '--absent', '--apply'])).toThrow(
      'verified --athlete-id',
    );
    expect(() => parseIntegrationExportAdminArguments(['--export-id', '1', '--activity-id', 'not-an-id'])).toThrow(
      'positive integer',
    );
    upload.mockRejectedValueOnce(new TypeError('lost response'));
    await enqueue();
    await executeNextIntegrationExport();
    await expect(
      reconcileIntegrationExport(db, {
        exportId: (await row()).id,
        outcome: { absent: true },
        athleteId: '999',
        apply: true,
      }),
    ).rejects.toThrow('does not match');
    expect((await row()).status).toBe('uncertain');
  });

  it('previews a verified remote activity without writing, then links it without creating another', async () => {
    upload.mockRejectedValueOnce(new TypeError('lost response'));
    await enqueue();
    await executeNextIntegrationExport();
    const command = parseIntegrationExportAdminArguments([
      '--export-id',
      (await row()).id.toString(),
      '--activity-id',
      '4242',
    ]);
    expect(await reconcileIntegrationExport(db, command)).toMatchObject({
      applied: false,
      stravaAthleteId: '123',
      after: 'SUCCEEDED',
      externalActivityId: '4242',
      enqueued: false,
    });
    expect((await row()).status).toBe('uncertain');
    await reconcileIntegrationExport(db, { ...command, athleteId: '123', apply: true });
    expect((await enqueue()).state).toBe('SUCCEEDED');
    expect((await row()).externalActivityId).toBe('4242');
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it.each(['reconnected', 'revoked'] as const)('refuses reconciliation after the athlete was %s', async (change) => {
    upload.mockRejectedValueOnce(new TypeError('lost response'));
    await enqueue();
    await executeNextIntegrationExport();
    await db
      .update(integrationCredentials)
      .set(change === 'reconnected' ? { connectionGeneration: randomUUID() } : { status: 'revoked' })
      .where(eq(integrationCredentials.userId, USER_ID));
    await expect(
      reconcileIntegrationExport(db, {
        exportId: (await row()).id,
        outcome: { activityId: '4242' },
        athleteId: '123',
        apply: true,
      }),
    ).rejects.toThrow('same active Strava connection');
    expect(await row()).toMatchObject({ status: 'uncertain', externalActivityId: null });
  });

  it('never restores provider metadata when a successful create finishes after revocation', async () => {
    await enqueue();
    upload.mockImplementationOnce(async () => {
      await revokeAndRedact();
      expect(await row()).toMatchObject({ status: 'uncertain', snapshot: null, externalAccountId: null });
      return { externalActivityId: '4242', url: 'https://www.strava.com/activities/4242' };
    });
    expect(await executeNextIntegrationExport()).toBe('succeeded');
    expect(await row()).toMatchObject({
      status: 'success',
      snapshot: null,
      externalAccountId: null,
      externalActivityId: null,
    });
    expect((await enqueue()).state).toBe('SUCCEEDED');
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it('does not store an old create response against a reconnected generation', async () => {
    await enqueue();
    upload.mockImplementationOnce(async () => {
      await db
        .update(integrationCredentials)
        .set({ connectionGeneration: randomUUID() })
        .where(eq(integrationCredentials.userId, USER_ID));
      return { externalActivityId: '4242', url: 'https://www.strava.com/activities/4242' };
    });
    await executeNextIntegrationExport();
    expect(await row()).toMatchObject({
      status: 'success',
      snapshot: null,
      externalAccountId: null,
      externalActivityId: null,
    });
  });

  it('cannot reconcile provider data back into a redacted ambiguous export', async () => {
    upload.mockRejectedValueOnce(new TypeError('lost response'));
    await enqueue();
    await executeNextIntegrationExport();
    await revokeAndRedact();
    await expect(
      reconcileIntegrationExport(db, {
        exportId: (await row()).id,
        outcome: { activityId: '4242' },
        athleteId: '123',
        apply: true,
      }),
    ).rejects.toThrow('no verifiable Strava destination');
    expect(await row()).toMatchObject({
      status: 'uncertain',
      snapshot: null,
      externalAccountId: null,
      externalActivityId: null,
    });
  });

  it('requires explicit sharing and fresh facts to retry a redacted never-dispatched cancellation', async () => {
    await enqueue();
    await revokeAndRedact();
    expect(await row()).toMatchObject({ status: 'cancelled', snapshot: null, dispatchedAt: null });
    await db
      .update(integrationCredentials)
      .set({
        status: 'active',
        externalAccountId: '123',
        connectionGeneration: randomUUID(),
        autoSyncEnabled: true,
        autoSyncEnabledAt: new Date('2026-01-01T00:00:00Z'),
      })
      .where(eq(integrationCredentials.userId, USER_ID));
    loadSnapshot.mockResolvedValue({ ...snapshot, activity: { ...snapshot.activity, name: 'Newly reviewed session' } });
    expect((await enqueue(true)).state).toBe('CANCELLED');
    expect((await enqueue()).state).toBe('QUEUED');
    // The old cancelled generation may still be queued; it cannot claim the new run.
    await executeNextIntegrationExport();
    await executeNextIntegrationExport();
    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload.mock.calls[0][1].name).toBe('Newly reviewed session');
    expect((await row()).status).toBe('success');
  });

  it('does not revive a revoked credential when a rejected create arrives late', async () => {
    await enqueue();
    upload.mockImplementationOnce(async () => {
      await revokeAndRedact();
      throw new IntegrationHttpError('token revoked', 401);
    });
    await executeNextIntegrationExport();
    const [credential] = await db
      .select()
      .from(integrationCredentials)
      .where(eq(integrationCredentials.userId, USER_ID));
    expect(credential.status).toBe('revoked');
    expect(await row()).toMatchObject({ status: 'uncertain', snapshot: null, externalActivityId: null });
  });

  it('only enables a manual retry after an operator confirms an ambiguous activity is absent', async () => {
    upload.mockRejectedValueOnce(new TypeError('lost response'));
    await enqueue();
    await executeNextIntegrationExport();
    const uncertain = await row();
    await reconcileIntegrationExport(db, {
      exportId: uncertain.id,
      outcome: { absent: true },
      athleteId: '123',
      apply: true,
    });
    expect(await row()).toMatchObject({ status: 'error', dispatchedAt: null });
    expect(await requireJobQueue().fetch(INTEGRATION_EXPORT_QUEUE)).toEqual([]);
    expect((await enqueue(true)).state).toBe('FAILED');
    expect((await enqueue()).state).toBe('QUEUED');
    expect((await row()).jobRunId).not.toBe(uncertain.jobRunId);
  });

  it('refuses operator reconciliation while either the ledger or queue can still dispatch', async () => {
    await enqueue();
    const queued = await row();
    await db.update(integrationExports).set({ status: 'uncertain' }).where(eq(integrationExports.id, queued.id));
    const command = { exportId: queued.id, outcome: { absent: true as const }, athleteId: '123', apply: true };
    await expect(reconcileIntegrationExport(db, command)).rejects.toThrow('must be terminal');
    await db.update(backgroundJobRuns).set({ status: 'failed' }).where(eq(backgroundJobRuns.id, queued.jobRunId!));
    await expect(reconcileIntegrationExport(db, command)).rejects.toThrow('pending or in flight');
    expect((await row()).status).toBe('uncertain');
  });

  it('queues exactly one export under concurrent requests and reports queued, not success', async () => {
    const results = await Promise.all([enqueue(), enqueue()]);
    expect(results.map((result) => result.state)).toEqual(['QUEUED', 'QUEUED']);
    expect(results.every((result) => result.syncedAt === null)).toBe(true);
    expect(await db.select().from(integrationExports)).toHaveLength(1);
    const jobs = await db.select().from(backgroundJobRuns);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].payload).toEqual({ exportId: (await row()).id.toString() });
    expect(upload).not.toHaveBeenCalled();
    expect(await executeNextIntegrationExport()).toBe('succeeded');
    expect(upload).toHaveBeenCalledExactlyOnceWith('access-token', snapshot.activity, expect.any(AbortSignal));
    expect(await getSessionIntegrationExport(USER_ID, 'strava', SESSION_ID)).toMatchObject({
      state: 'SUCCEEDED',
      externalActivityId: 'activity-42',
      externalActivityUrl: 'https://www.strava.com/activities/activity-42',
    });
    expect((await enqueue()).state).toBe('SUCCEEDED');
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it('rolls back the export and ledger when queue insertion fails', async () => {
    const failSend = vi.spyOn(requireJobQueue(), 'send').mockRejectedValueOnce(new Error('queue unavailable'));
    await expect(enqueue()).rejects.toThrow('queue unavailable');
    failSend.mockRestore();
    expect(await db.select().from(integrationExports)).toEqual([]);
    expect(await db.select().from(backgroundJobRuns)).toEqual([]);
  });

  it('resumes an interrupted create as uncertain without issuing another activity', async () => {
    await enqueue();
    await db
      .update(integrationExports)
      .set({ status: 'uploading', dispatchedAt: new Date() })
      .where(eq(integrationExports.sessionId, SESSION_ID));
    expect(await executeNextIntegrationExport()).toBe('succeeded');
    expect((await row()).status).toBe('uncertain');
    expect((await enqueue()).state).toBe('UNCERTAIN');
    expect(upload).not.toHaveBeenCalled();
  });

  it('never retries a lost response after the remote activity was created', async () => {
    upload.mockRejectedValueOnce(new TypeError('connection lost after creation'));
    await enqueue();
    await executeNextIntegrationExport();
    expect((await enqueue()).state).toBe('UNCERTAIN');
    expect(upload).toHaveBeenCalledTimes(1);
    expect(await requireJobQueue().fetch(INTEGRATION_EXPORT_QUEUE)).toEqual([]);
  });

  it('treats server errors after dispatch as uncertain', async () => {
    upload.mockRejectedValueOnce(new IntegrationHttpError('server failed', 503));
    await enqueue();
    await executeNextIntegrationExport();
    expect((await row()).status).toBe('uncertain');
  });

  it('honors Retry-After with a durable delayed follow-up', async () => {
    upload.mockRejectedValueOnce(Object.assign(new IntegrationHttpError('busy', 429), { retryAfterSeconds: 3600 }));
    await enqueue();
    const originalRunId = (await row()).jobRunId;
    expect(await executeNextIntegrationExport()).toBe('succeeded');
    const delayed = await row();
    expect(delayed).toMatchObject({ status: 'queued', dispatchedAt: null, attemptCount: 1 });
    expect(delayed.jobRunId).not.toBe(originalRunId);
    const job = await requireJobQueue().getJobById(INTEGRATION_EXPORT_QUEUE, delayed.jobRunId!);
    expect(new Date(job!.startAfter).getTime() - Date.now()).toBeGreaterThan(3590_000);
    expect(await requireJobQueue().fetch(INTEGRATION_EXPORT_QUEUE)).toEqual([]);
  });

  it('cancels queued work after reconnecting a different connection generation', async () => {
    await enqueue();
    await db
      .update(integrationCredentials)
      .set({ connectionGeneration: randomUUID() })
      .where(eq(integrationCredentials.userId, USER_ID));
    await executeNextIntegrationExport();
    expect((await row()).status).toBe('cancelled');
    expect(upload).not.toHaveBeenCalled();
  });

  it('checks automatic-sharing opt-out again before dispatch', async () => {
    await enqueue(true);
    await db
      .update(integrationCredentials)
      .set({ autoSyncEnabled: false })
      .where(eq(integrationCredentials.userId, USER_ID));
    await executeNextIntegrationExport();
    expect((await row()).status).toBe('cancelled');
    expect(upload).not.toHaveBeenCalled();
  });

  it('does not backfill sessions from before automatic-sharing consent', async () => {
    await db
      .update(integrationCredentials)
      .set({ autoSyncEnabledAt: new Date('2026-12-05T12:00:00Z') })
      .where(eq(integrationCredentials.userId, USER_ID));
    await expect(enqueue(true)).rejects.toThrow('Automatic export is disabled for this session');
    expect(await row()).toBeUndefined();
  });

  it('rechecks the consent cutoff after token refresh if the user opted out and back in', async () => {
    getToken.mockImplementationOnce(async () => {
      await db
        .update(integrationCredentials)
        .set({ autoSyncEnabledAt: new Date('2026-12-05T12:00:00Z') })
        .where(eq(integrationCredentials.userId, USER_ID));
      return 'access-token';
    });
    await enqueue(true);
    await executeNextIntegrationExport();
    expect((await row()).status).toBe('cancelled');
    expect(upload).not.toHaveBeenCalled();
  });

  it('fences a response from an attempt cancelled while Strava was creating the activity', async () => {
    await enqueue();
    const runId = (await row()).jobRunId!;
    upload.mockImplementationOnce(async () => {
      await requireJobQueue().cancel(INTEGRATION_EXPORT_QUEUE, runId);
      return { externalActivityId: '4242', url: 'https://www.strava.com/activities/4242' };
    });
    expect(await executeNextIntegrationExport()).toBe('stale');
    expect(await getSessionIntegrationExport(USER_ID, 'strava', SESSION_ID)).toMatchObject({ state: 'UNCERTAIN' });
    expect((await enqueue()).state).toBe('UNCERTAIN');
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it('does not upload if the account disconnects during token refresh', async () => {
    getToken.mockImplementationOnce(async () => {
      await db.delete(integrationCredentials).where(eq(integrationCredentials.userId, USER_ID));
      return 'stale-token';
    });
    await enqueue();
    await executeNextIntegrationExport();
    expect((await row()).status).toBe('cancelled');
    expect(upload).not.toHaveBeenCalled();
  });

  it('can safely retry a rejected activity while preserving the original snapshot', async () => {
    upload.mockRejectedValueOnce(new IntegrationHttpError('invalid', 400));
    await enqueue();
    await executeNextIntegrationExport();
    expect((await row()).status).toBe('error');
    loadSnapshot.mockResolvedValue({ ...snapshot, activity: { ...snapshot.activity, name: 'later edit' } });
    await enqueue();
    await executeNextIntegrationExport();
    expect(upload.mock.calls[1][1].name).toBe(snapshot.activity.name);
    expect((await row()).status).toBe('success');
  });

  it('reconciles exhausted queued jobs as failed so the button cannot spin forever', async () => {
    await enqueue();
    await requireJobQueue().cancel(INTEGRATION_EXPORT_QUEUE, (await row()).jobRunId!);
    expect(await getSessionIntegrationExport(USER_ID, 'strava', SESSION_ID)).toMatchObject({
      state: 'FAILED',
      syncedAt: null,
    });
  });

  it('does not reclaim stale legacy pending rows', async () => {
    await db.insert(integrationExports).values({
      provider: 'strava',
      userId: USER_ID,
      sessionType: 'party',
      sessionId: SESSION_ID,
      status: 'pending',
      syncedAt: new Date(Date.now() - 86400_000),
    });
    expect((await enqueue()).state).toBe('UNCERTAIN');
    expect(await db.select().from(backgroundJobRuns)).toEqual([]);
  });
});
