import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { PgBoss } from 'pg-boss';
import { and, eq, inArray } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { decryptStravaCredential, encryptStravaCredential } from '@boardsesh/crypto';
import { BACKGROUND_JOB_QUEUES } from '@boardsesh/db/background-jobs';
import type { DbInstance } from '@boardsesh/db/client';
import * as schema from '@boardsesh/db/schema';
import { db } from '../../db/client';
import { assertWorkerPrivileges } from '../job-queue-client';
import { getResourcePrivacy } from '../privacy';
import {
  enqueueBackgroundJob,
  executeBackgroundJob,
  handlerForRole,
  type BackgroundJobPayload,
} from '../../workers/jobs';
import { ensureBackgroundJobSchema } from '../../workers/families/__tests__/provider-sync-fixtures';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** Only Strava's HTTP is stubbed: queue, attempt fences, privacy and refresh all use real PostgreSQL. */
describe('integration jobs under the maintenance-delivery login', () => {
  it('delivers, retries and redacts revoked exports without granting unrelated account or session writes', async () => {
    const role = `integration_worker_${randomUUID().replaceAll('-', '')}`;
    const owner = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
    const ownerDatabase = drizzle(owner, { schema }) as unknown as DbInstance;
    const workerUrl = new URL(process.env.DATABASE_URL!);
    workerUrl.searchParams.set('options', `-c role=${role}`);
    const restricted = postgres(workerUrl.toString(), { max: 2, onnotice: () => {} });
    const workerDatabase = drizzle(restricted, { schema }) as unknown as DbInstance;
    const bossOptions = { max: 1, migrate: false, supervise: false, schedule: false } as const;
    const ownerBoss = new PgBoss({ ...bossOptions, connectionString: process.env.DATABASE_URL! });
    const workerBoss = new PgBoss({ ...bossOptions, connectionString: workerUrl.toString() });
    ownerBoss.on('error', () => {});
    workerBoss.on('error', () => {});
    const queue = BACKGROUND_JOB_QUEUES['maintenance-delivery'];
    const ownerId = randomUUID();
    const climberId = randomUUID();
    const sessionIds: string[] = [];
    const runIds: string[] = [];
    const connectionGeneration = randomUUID();
    let activityStatus = 200;
    let refreshRejected = false;
    let uploadedActivities = 0;
    let refreshedTokens = 0;
    let checkedAthletes = 0;
    const remote = vi.fn(async (input: string | URL | Request) => {
      const url = input instanceof Request ? input.url : input.toString();
      if (url === 'https://www.strava.com/oauth/token') {
        refreshedTokens++;
        return refreshRejected
          ? Response.json({ error: 'invalid_grant' }, { status: 400 })
          : Response.json({
              access_token: 'refreshed-access',
              refresh_token: 'refreshed-refresh',
              expires_at: Math.floor(Date.now() / 1000) + 3600,
            });
      }
      if (url === 'https://www.strava.com/api/v3/activities') {
        uploadedActivities++;
        return Response.json({ id: 12345 }, { status: activityStatus, headers: { 'retry-after': '30' } });
      }
      if (url === 'https://www.strava.com/api/v3/athlete') {
        checkedAthletes++;
        return Response.json({ id: 101 });
      }
      throw new Error(`Unexpected provider request: ${url}`);
    });
    vi.stubGlobal('fetch', remote);
    for (const [key, setting] of Object.entries({
      // The worker holds only Strava settings: no Aurora key, no OAuth
      // state signing secret, no public callback origin.
      AURORA_CREDENTIALS_SECRET: '',
      NEXTAUTH_SECRET: '',
      BACKEND_PUBLIC_URL: '',
      STRAVA_CREDENTIALS_SECRET: 'integration-grants-test-strava-secret',
      STRAVA_CLIENT_ID: 'test',
      STRAVA_CLIENT_SECRET: 'test',
      STRAVA_INTEGRATION_ENABLED: 'true',
      STRAVA_EXPORTS_ENABLED: 'true',
      STRAVA_ALLOWED_USER_IDS: climberId,
      BATCH_FAMILIES_DISABLED: '',
    })) {
      vi.stubEnv(key, setting);
    }

    const runNext = async (expectedRunId: string) => {
      const [job] = await workerBoss.fetch<BackgroundJobPayload>(queue, { includeMetadata: true, batchSize: 1 });
      expect(job?.id).toBe(expectedRunId);
      // A singleton-db fallback would silently run as the test owner and hide
      // missing grants. Production helpers must use the supplied worker handle.
      const forbiddenFallback = vi.spyOn(db, 'select').mockImplementation(() => {
        throw new Error('Worker authorization escaped its database context');
      });
      let result: string;
      try {
        result = await executeBackgroundJob(
          workerDatabase,
          workerBoss,
          job,
          handlerForRole('maintenance-delivery'),
          new AbortController().signal,
        );
      } finally {
        forbiddenFallback.mockRestore();
      }
      const [run] = await ownerDatabase
        .select()
        .from(schema.backgroundJobRuns)
        .where(eq(schema.backgroundJobRuns.id, expectedRunId));
      expect({ result, errorCode: run.errorCode }).toEqual({ result: 'succeeded', errorCode: null });
    };

    try {
      await owner.unsafe(`CREATE ROLE "${role}" NOLOGIN`);
      await ensureBackgroundJobSchema(owner, [`maintenance-delivery=${role}`]);
      await ownerBoss.start();
      await workerBoss.start();
      await ownerBoss.deleteAllJobs(queue);
      await assertWorkerPrivileges(workerBoss.getDb());
      await ownerDatabase
        .insert(schema.users)
        .values([ownerId, climberId].map((id) => ({ id, email: `${id}@example.test` })));
      await ownerDatabase.insert(schema.userFollows).values({ followerId: climberId, followingId: ownerId });
      const [credential] = await ownerDatabase
        .insert(schema.integrationCredentials)
        .values({
          userId: climberId,
          provider: 'strava',
          externalAccountId: '101',
          externalAccountName: 'Climber',
          encryptedAccessToken: encryptStravaCredential('old-access'),
          encryptedRefreshToken: encryptStravaCredential('old-refresh'),
          tokenExpiresAt: new Date(0),
          connectionGeneration,
          status: 'active',
          scopes: 'read,activity:write',
          autoSyncEnabled: true,
          autoSyncEnabledAt: new Date('2026-01-01T00:00:00Z'),
        })
        .returning();

      const enqueueExport = async (options: { automatic?: boolean; followers?: boolean; revoked?: boolean } = {}) => {
        const sessionId = randomUUID();
        sessionIds.push(sessionId);
        await ownerDatabase.insert(schema.boardSessions).values({
          id: sessionId,
          boardPath: '/kilter/1/10/1,20/40',
          createdByUserId: ownerId,
          status: 'ended',
          origin: 'explicit',
          isPublic: false,
          endedAt: new Date('2026-12-05T11:00:00Z'),
          timezone: 'Australia/Melbourne',
          name: 'Private session name',
          notes: 'Private session notes',
          latitude: 10,
          longitude: 20,
        });
        await ownerDatabase.insert(schema.boardseshTicks).values({
          uuid: randomUUID(),
          userId: climberId,
          sessionId,
          boardType: 'kilter',
          climbUuid: 'grant-test-climb',
          angle: 40,
          status: 'send',
          climbedAt: '2026-12-05 10:30:00',
        });
        await ownerDatabase.insert(schema.boardSessionParticipants).values({ sessionId, userId: climberId });
        if (options.followers || options.revoked) {
          await ownerDatabase.insert(schema.resourcePrivacy).values({
            kind: 'session',
            resourceId: sessionId,
            ownerId,
            audience: 'followers',
            inheritFollowers: true,
            listedToFollowers: true,
          });
        }
        if (options.revoked) {
          await ownerDatabase
            .insert(schema.resourceGrants)
            .values({ kind: 'session', resourceId: sessionId, userId: climberId, status: 'revoked' });
        }
        const [exportRow] = await ownerDatabase
          .insert(schema.integrationExports)
          .values({
            userId: climberId,
            provider: 'strava',
            sessionType: 'party',
            sessionId,
            status: 'queued',
            credentialId: credential.id,
            externalAccountId: '101',
            connectionGeneration,
            trigger: options.automatic ? 'automatic' : 'manual',
            snapshot: {
              activity: {
                name: 'Kilter session — 1 send',
                description: '1 send',
                startDateLocal: '2026-12-05T21:00:00',
                elapsedSeconds: 3600,
              },
              summary: { sessionId },
            },
          })
          .returning();
        const { runId } = await enqueueBackgroundJob(ownerDatabase, ownerBoss, {
          family: 'integration-export',
          payload: { exportId: exportRow.id.toString() },
        });
        runIds.push(runId);
        await ownerDatabase
          .update(schema.integrationExports)
          .set({ jobRunId: runId })
          .where(eq(schema.integrationExports.id, exportRow.id));
        return { exportId: exportRow.id, runId };
      };
      const exportRow = async (exportId: bigint) =>
        (
          await ownerDatabase.select().from(schema.integrationExports).where(eq(schema.integrationExports.id, exportId))
        )[0];
      const credentialRow = async () =>
        (
          await ownerDatabase
            .select()
            .from(schema.integrationCredentials)
            .where(eq(schema.integrationCredentials.id, credential.id))
        )[0];

      // Current follower authorization, explicit auto consent, token refresh,
      // credential FOR UPDATE, upload settlement and last-sync bookkeeping.
      const success = await enqueueExport({ automatic: true, followers: true });
      // The narrowed policy projection must preserve main's explicit listing
      // preference, including when read through the restricted worker handle.
      expect(
        await getResourcePrivacy('session', (await exportRow(success.exportId)).sessionId, workerDatabase),
      ).toMatchObject({
        listedToFollowers: true,
      });
      await runNext(success.runId);
      expect(await exportRow(success.exportId)).toMatchObject({
        status: 'success',
        externalActivityId: '12345',
        attemptCount: 1,
      });
      expect(decryptStravaCredential((await credentialRow()).encryptedAccessToken!)).toBe('refreshed-access');
      expect((await credentialRow()).lastSyncAt).toBeInstanceOf(Date);
      expect({ uploadedActivities, refreshedTokens }).toEqual({ uploadedActivities: 1, refreshedTokens: 1 });

      // Legacy participation takes the other privacy branch. A definite 429
      // creates its delayed child job and updates the export in one fence.
      activityStatus = 429;
      const limited = await enqueueExport();
      await runNext(limited.runId);
      const delayed = await exportRow(limited.exportId);
      expect(delayed).toMatchObject({ status: 'queued', dispatchedAt: null, attemptCount: 1 });
      expect(delayed.jobRunId).not.toBe(limited.runId);
      expect(delayed.jobRunId).toBeTruthy();
      runIds.push(delayed.jobRunId!);
      expect(await workerBoss.getJobById(queue, delayed.jobRunId!)).toMatchObject({ state: 'created' });

      // A revoked grant wins over a previous follow and cancels before HTTP.
      const revoked = await enqueueExport({ revoked: true });
      const callsBeforeRevocation = remote.mock.calls.length;
      await runNext(revoked.runId);
      expect(await exportRow(revoked.exportId)).toMatchObject({ status: 'cancelled', dispatchedAt: null });
      expect(remote).toHaveBeenCalledTimes(callsBeforeRevocation);

      activityStatus = 401;
      const rejected = await enqueueExport();
      await runNext(rejected.runId);
      expect(await exportRow(rejected.exportId)).toMatchObject({ status: 'error', dispatchedAt: null });
      expect((await credentialRow()).status).toBe('expired');

      // An unsigned revocation first refreshes and checks the provider. A
      // still-valid grant stays linked; an explicit refresh rejection clears it.
      const checkRevocation = async () => {
        const { runId } = await enqueueBackgroundJob(ownerDatabase, ownerBoss, {
          family: 'strava-revocation',
          payload: { credentialId: credential.id.toString(), connectionGeneration },
        });
        runIds.push(runId);
        await runNext(runId);
      };
      await checkRevocation();
      expect((await credentialRow()).status).toBe('active');
      expect(checkedAthletes).toBe(1);
      refreshRejected = true;
      await checkRevocation();
      expect(await credentialRow()).toMatchObject({
        status: 'revoked',
        encryptedAccessToken: null,
        encryptedRefreshToken: null,
        tokenExpiresAt: null,
        externalAccountName: null,
        scopes: null,
        autoSyncEnabled: false,
        autoSyncEnabledAt: null,
      });
      expect((await credentialRow()).connectionGeneration).not.toBe(connectionGeneration);
      for (const exported of [success, limited, revoked, rejected]) {
        expect(await exportRow(exported.exportId)).toMatchObject({
          snapshot: null,
          externalActivityId: null,
          externalAccountId: null,
          error: null,
        });
      }

      // Data reads stay narrow and the worker cannot change who owns a link
      // or export. Its snapshot UPDATE is required only for revocation erasure.
      await expect(restricted`SELECT name, notes, latitude FROM board_sessions LIMIT 1`).rejects.toThrow(
        'permission denied',
      );
      await expect(restricted`SELECT invited_by FROM resource_grants LIMIT 1`).rejects.toThrow('permission denied');
      await expect(restricted`SELECT owner_id FROM resource_privacy LIMIT 1`).rejects.toThrow('permission denied');
      await expect(restricted`SELECT encrypted_password FROM aurora_credentials LIMIT 1`).rejects.toThrow(
        'permission denied',
      );
      await expect(restricted`UPDATE integration_exports SET session_id = session_id WHERE false`).rejects.toThrow(
        'permission denied',
      );
      await expect(restricted`UPDATE integration_exports SET user_id = user_id WHERE false`).rejects.toThrow(
        'permission denied',
      );
      await expect(restricted`UPDATE integration_credentials SET user_id = user_id WHERE false`).rejects.toThrow(
        'permission denied',
      );
      await expect(
        restricted`INSERT INTO integration_credentials (user_id, provider) VALUES (${climberId}, 'other')`,
      ).rejects.toThrow('permission denied');
      await expect(restricted`DELETE FROM integration_exports WHERE false`).rejects.toThrow('permission denied');
      await expect(restricted`DELETE FROM integration_credentials WHERE false`).rejects.toThrow('permission denied');
      await expect(restricted`UPDATE board_sessions SET status = status WHERE false`).rejects.toThrow(
        'permission denied',
      );
      await expect(restricted`DELETE FROM background_job_runs WHERE false`).rejects.toThrow('permission denied');
    } finally {
      await workerBoss.stop({ graceful: true, close: true });
      await ownerBoss.stop({ graceful: true, close: true });
      await restricted.end();
      if (runIds.length) {
        await ownerDatabase.delete(schema.backgroundJobRuns).where(inArray(schema.backgroundJobRuns.id, runIds));
      }
      if (sessionIds.length) {
        await ownerDatabase
          .delete(schema.resourcePrivacy)
          .where(
            and(eq(schema.resourcePrivacy.kind, 'session'), inArray(schema.resourcePrivacy.resourceId, sessionIds)),
          );
        await ownerDatabase.delete(schema.boardSessions).where(inArray(schema.boardSessions.id, sessionIds));
      }
      await ownerDatabase.delete(schema.users).where(inArray(schema.users.id, [ownerId, climberId]));
      await owner.unsafe(`DROP OWNED BY "${role}"`);
      await owner.unsafe(`DROP ROLE "${role}"`);
      await owner.end();
    }
  }, 60_000);
});
