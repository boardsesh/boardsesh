process.env.AURORA_CREDENTIALS_SECRET = process.env.AURORA_CREDENTIALS_SECRET ?? 'test-aurora-secret';

import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { PgBoss } from 'pg-boss';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runRefreshClimbGrades, runRefreshClimbNeighbors, type JobDatabase } from '@boardsesh/db/jobs';
import {
  CLIMB_POPULARITY_REFRESH_QUEUE,
  PARTNER_OAUTH_SWEEP_QUEUE,
  PLAYLIST_GRADE_SUMMARY_REFRESH_QUEUE,
  CRON_JOB_DELETE_AFTER_SECONDS,
  initializeJobQueueSchema,
  parseWorkerLogin,
  POPULAR_BOARD_CONFIGS_REFRESH_QUEUE,
} from '@boardsesh/db/job-queue-schema';
import { BACKGROUND_JOB_QUEUES, BACKGROUND_JOB_RECONCILE_QUEUE } from '@boardsesh/db/background-jobs';
import { createDb, type DbInstance } from '@boardsesh/db/client';
import { auroraCredentials, backgroundJobRuns, providerSyncControls } from '@boardsesh/db/schema';
import { retrySprayDetectionAttempt } from '@boardsesh/db/queries';
import * as dbSchema from '@boardsesh/db/schema';
import { SPRAY_DETECTION_QUEUE, SPRAY_DETECTION_RECONCILE_QUEUE } from '@boardsesh/shared-schema';
import { assertWorkerPrivileges } from '../job-queue-client';
import {
  enqueueBackgroundJob,
  executeBackgroundJob,
  handlerForRole,
  type BackgroundJobPayload,
} from '../../workers/jobs';
import {
  FIXTURE_BOARD,
  ensureBackgroundJobSchema,
  fullSyncPage,
  insertLinkedKilterAccount,
  insertLinkedTensionAccount,
  removeFixtures,
  stubAuroraApi,
  stubKilterPowerSync,
} from '../../workers/families/__tests__/provider-sync-fixtures';
import type { BackgroundJobContext } from '../../workers/families';
import { refreshClimbGradesFamily } from '../../workers/families/refresh-climb-grades';
import { refreshClimbNeighborsFamily } from '../../workers/families/refresh-climb-neighbors';
import { refreshHoldFeaturesFamily } from '../../workers/families/refresh-hold-features';
import { refreshMoonboardAngleEstimatesFamily } from '../../workers/families/refresh-moonboard-angle-estimates';
import { refreshMoonboardWideAngleEstimatesFamily } from '../../workers/families/refresh-moonboard-wide-angle-estimates';
import { sprayWallHealthFamily } from '../../workers/families/spray-wall-health';
import { communityMonthlyStatsFamily } from '../../workers/families/community-monthly-stats';
import { computeCommunityMonthlyStats } from '../community-monthly-stats';
import { refreshRecommendationsFamily } from '../../workers/families/refresh-recommendations';
import {
  FIXTURE_PREFIX,
  KILTER_CLIMBS,
  MOONBOARD_CLIMB,
  MOONBOARD_STALE_WIDE_CLIMB,
  MOONBOARD_WIDE_LADDER_ANGLES,
  NEIGHBOR_BOARD,
  NEIGHBOR_LARGE_CLIMBS,
  NEIGHBOR_LARGE_LAYOUT,
  clearBatchJobFixture,
  insertNeighborClimb,
  posthogSendRows,
  seedBatchJobFixture,
  seedClimbNeighborFixture,
  seedWideAngleShapeFixture,
} from '../../__tests__/helpers/batch-job-fixture';

// The Tension benchmark holdout gates need 100+ hashed-out benchmark rows; the
// fixture has none. Pass them so the grade publish runs under the batch login.
vi.mock('../../../../db/src/queries/grade-model/index.ts', async (importOriginal) => {
  // Untyped on purpose: a typed `import()` of a path outside this package's
  // rootDir would pull the file into the backend's tsc program.
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    evaluateTensionBenchmarkHoldout: () =>
      ['deherded_tension_benchmark', 'deherded_tension_calibration', 'deherded_segment_no_regression'].map((gate) => ({
        gate,
        passed: true,
        detail: 'stubbed for the fixture',
        metrics: {},
      })),
  };
});

// Keycloak is the one Kilter call the grant proof cannot run for real: the
// refresh grant and the JWKS signature check. Everything behind them (the
// stored-token lock, the PowerSync apply, the stats recompute) runs as the
// restricted role.
vi.mock('../../../../kilter-sync/src/api/keycloak.ts', async (importOriginal) => {
  // Untyped on purpose: a typed `import()` of a path outside this package's
  // rootDir would pull the file into the backend's tsc program.
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    refreshAccessToken: async () => ({ access_token: 'kilter-access', expires_in: 300, token_type: 'Bearer' }),
    // The sub the PowerSync fixture's rows belong to (KILTER_SUB).
    verifyKeycloakToken: async () => ({ sub: 'psync-kilter-sub', preferredUsername: 'kilter-climber' }),
  };
});

describe('owner-only queue initialization', () => {
  it('allows runtime scheduling and worker DML without schema CREATE', async () => {
    const role = `detector_test_${randomUUID().replaceAll('-', '')}`;
    const owner = postgres(process.env.DATABASE_URL!, { max: 1 });
    const workerUrl = new URL(process.env.DATABASE_URL!);
    workerUrl.searchParams.set('options', `-c role=${role}`);
    const restricted = postgres(workerUrl.toString(), { max: 1 });
    const runtime = new PgBoss({
      connectionString: workerUrl.toString(),
      max: 1,
      migrate: false,
      supervise: false,
      schedule: true,
    });
    runtime.on('error', () => {});
    const [originalTypeAcl] = await owner`
      SELECT EXISTS (
        SELECT 1 FROM pg_type
        CROSS JOIN LATERAL aclexplode(COALESCE(typacl, acldefault('T', typowner))) AS privilege
        WHERE oid = 'public.spray_detection_status'::regtype
          AND privilege.grantee = 0 AND privilege.privilege_type = 'USAGE'
      ) AS public_usage`;
    try {
      await owner.unsafe(`CREATE ROLE "${role}" NOLOGIN`);
      // Production's ACL reconciler removes the default PUBLIC type grant.
      await owner`REVOKE ALL ON TYPE public.spray_detection_status FROM PUBLIC`;
      await initializeJobQueueSchema(drizzle(owner), undefined, role);
      const cronQueues = ['__pgboss__send-it', SPRAY_DETECTION_RECONCILE_QUEUE, BACKGROUND_JOB_RECONCILE_QUEUE];
      const retention = await owner<{ name: string; deletion_seconds: number }[]>`
        SELECT name, deletion_seconds FROM pgboss.queue WHERE name = ANY(${cronQueues}) ORDER BY name`;
      expect(retention).toHaveLength(cronQueues.length);
      for (const queue of retention) {
        expect(queue.deletion_seconds).toBe(CRON_JOB_DELETE_AFTER_SECONDS);
      }
      const [typeGrant] =
        await restricted`SELECT has_type_privilege(current_user, 'public.spray_detection_status', 'USAGE') AS permitted`;
      expect(typeGrant.permitted).toBe(true);
      await expect(restricted`CREATE TABLE public.detector_forbidden (id int)`).rejects.toThrow('permission denied');
      await expect(restricted`CREATE TABLE pgboss.detector_forbidden (id int)`).rejects.toThrow('permission denied');
      await runtime.start();
      // Jobs a previous run of this file left queued (it failed half-way, or a
      // retry reuses the worker database) would make the `exclusive` sends
      // below come back null.
      for (const queue of [
        POPULAR_BOARD_CONFIGS_REFRESH_QUEUE,
        CLIMB_POPULARITY_REFRESH_QUEUE,
        PLAYLIST_GRADE_SUMMARY_REFRESH_QUEUE,
        PARTNER_OAUTH_SWEEP_QUEUE,
        SPRAY_DETECTION_QUEUE,
      ]) {
        await runtime.deleteAllJobs(queue);
      }
      await runtime.schedule(SPRAY_DETECTION_RECONCILE_QUEUE, '* * * * *');
      // The popular-configs refresh: created by the owner, scheduled and
      // requested by the runtime role.
      await runtime.schedule(POPULAR_BOARD_CONFIGS_REFRESH_QUEUE, '17 4 * * *', null, { tz: 'UTC' });
      const refreshId = await runtime.send(POPULAR_BOARD_CONFIGS_REFRESH_QUEUE, {});
      expect(refreshId).toBeTruthy();
      // `exclusive`: a second request while one is queued is dropped.
      expect(await runtime.send(POPULAR_BOARD_CONFIGS_REFRESH_QUEUE, {})).toBeNull();
      // The climb-popularity refresh: the same contract, hourly.
      await runtime.schedule(CLIMB_POPULARITY_REFRESH_QUEUE, '23 * * * *', null, { tz: 'UTC' });
      expect(await runtime.send(CLIMB_POPULARITY_REFRESH_QUEUE, {})).toBeTruthy();
      expect(await runtime.send(CLIMB_POPULARITY_REFRESH_QUEUE, {})).toBeNull();
      // The playlist grade summary refresh: the same contract, daily.
      await runtime.schedule(PLAYLIST_GRADE_SUMMARY_REFRESH_QUEUE, '41 7 * * *', null, { tz: 'UTC' });
      expect(await runtime.send(PLAYLIST_GRADE_SUMMARY_REFRESH_QUEUE, {})).toBeTruthy();
      expect(await runtime.send(PLAYLIST_GRADE_SUMMARY_REFRESH_QUEUE, {})).toBeNull();
      // The partner OAuth sweep: the same contract, hourly.
      await runtime.schedule(PARTNER_OAUTH_SWEEP_QUEUE, '34 * * * *', null, { tz: 'UTC' });
      expect(await runtime.send(PARTNER_OAUTH_SWEEP_QUEUE, {})).toBeTruthy();
      expect(await runtime.send(PARTNER_OAUTH_SWEEP_QUEUE, {})).toBeNull();
      const id = await runtime.send(SPRAY_DETECTION_QUEUE, { detectionId: randomUUID() });
      expect(id).toBeTruthy();
      const jobs = await runtime.fetch(SPRAY_DETECTION_QUEUE);
      expect(jobs).toHaveLength(1);
      await runtime.complete(SPRAY_DETECTION_QUEUE, jobs[0].id);
      expect((await runtime.getJobById(SPRAY_DETECTION_QUEUE, jobs[0].id))?.state).toBe('completed');
      const permitted = await restricted`SELECT id FROM spray_wall_detections LIMIT 1`;
      expect(Array.isArray(permitted)).toBe(true);
      // Exercise the worker UPDATE query's table permissions without changing a row.
      await retrySprayDetectionAttempt(drizzle(restricted), randomUUID(), randomUUID());
    } finally {
      if (originalTypeAcl.public_usage) {
        await owner`GRANT USAGE ON TYPE public.spray_detection_status TO PUBLIC`;
      }
      await runtime.stop({ graceful: true, close: true });
      await restricted.end();
      // This random NOLOGIN test role owns no objects, only grants in this
      // isolated worker database. Revoke them before removing the test role.
      await owner.unsafe(`DROP OWNED BY "${role}"`);
      await owner.unsafe(`DROP ROLE "${role}"`);
      await owner.end();
    }
  }, 30_000);
});

describe('worker login entries', () => {
  it('maps a role-prefixed entry to that role and keeps bare logins ledger-only', () => {
    expect(parseWorkerLogin('batch=boardsesh_worker_batch')).toEqual({
      login: 'boardsesh_worker_batch',
      role: 'batch',
    });
    expect(parseWorkerLogin('boardsesh_worker_batch')).toEqual({ login: 'boardsesh_worker_batch' });
    expect(() => parseWorkerLogin('warehouse=boardsesh_worker_batch')).toThrow('Invalid worker role');
    expect(() => parseWorkerLogin('batch=robert"; DROP')).toThrow('Invalid job queue role');
  });
});

const COMMUNITY_RECAP_USER_ID = `${FIXTURE_PREFIX}recap-climber`;
const COMMUNITY_RECAP_GYM_NAME = 'Recap Fixture Gym';
const COMMUNITY_RECAP_CLIMBER_NAME = 'Recap Fixture Climber';

/** One public gym board, one lit climb and one native send, this month, by a public climber with a display name. */
async function seedCommunityRecap(ownerDatabase: JobDatabase): Promise<void> {
  const now = new Date().toISOString();
  await ownerDatabase.insert(dbSchema.users).values({
    id: COMMUNITY_RECAP_USER_ID,
    email: `${COMMUNITY_RECAP_USER_ID}@example.invalid`,
    name: 'Recap Account Name',
  });
  await ownerDatabase
    .insert(dbSchema.userProfiles)
    .values({ userId: COMMUNITY_RECAP_USER_ID, displayName: COMMUNITY_RECAP_CLIMBER_NAME });
  const [gym] = await ownerDatabase
    .insert(dbSchema.gyms)
    .values({
      uuid: randomUUID(),
      name: COMMUNITY_RECAP_GYM_NAME,
      slug: 'recap-fixture-gym',
      ownerId: COMMUNITY_RECAP_USER_ID,
    })
    .returning({ id: dbSchema.gyms.id });
  const [board] = await ownerDatabase
    .insert(dbSchema.userBoards)
    .values({
      uuid: randomUUID(),
      slug: `${COMMUNITY_RECAP_USER_ID}-board`,
      ownerId: COMMUNITY_RECAP_USER_ID,
      boardType: 'kilter',
      layoutId: 8,
      sizeId: 17,
      setIds: '1',
      name: 'Recap fixture wall',
      gymId: gym.id,
    })
    .returning({ id: dbSchema.userBoards.id });
  await ownerDatabase.insert(dbSchema.boardClimbEvents).values({
    boardId: board.id,
    boardType: 'kilter',
    climbUuid: KILTER_CLIMBS[0],
    angle: 40,
    userId: COMMUNITY_RECAP_USER_ID,
    seq: 1,
    confirmedAt: now,
  });
  await ownerDatabase.insert(dbSchema.boardseshTicks).values({
    uuid: randomUUID(),
    userId: COMMUNITY_RECAP_USER_ID,
    boardType: 'kilter',
    climbUuid: KILTER_CLIMBS[0],
    angle: 40,
    status: 'send',
    climbedAt: now,
    boardId: board.id,
  });
}

/** The recap fixture's user owns its gym and board (their lighting cascades); its tick has no foreign key here. */
async function clearCommunityRecap(ownerDatabase: JobDatabase): Promise<void> {
  await ownerDatabase
    .delete(dbSchema.boardseshTicks)
    .where(eq(dbSchema.boardseshTicks.userId, COMMUNITY_RECAP_USER_ID));
  await ownerDatabase.delete(dbSchema.users).where(eq(dbSchema.users.id, COMMUNITY_RECAP_USER_ID));
}

/**
 * The batch login's grant list, proven: every batch family runs under a role
 * that holds only what `WORKER_ROLE_DATA_GRANTS.batch` grants. A missing grant
 * fails here with "permission denied", including the ones only a trigger or a
 * second night's replace path needs.
 */
describe('batch worker grants', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('runs every batch family under the batch login and nothing more', async () => {
    const role = `batch_test_${randomUUID().replaceAll('-', '')}`;
    const owner = postgres(process.env.DATABASE_URL!, { max: 1 });
    const ownerDatabase: JobDatabase = drizzle(owner);
    const workerUrl = new URL(process.env.DATABASE_URL!);
    workerUrl.searchParams.set('options', `-c role=${role}`);
    // The worker's budget: two connections.
    const restricted = postgres(workerUrl.toString(), { max: 2 });
    // Families only use the database as a drizzle handle; the backend's
    // DbInstance is a singleton bound to the owner URL.
    const database = drizzle(restricted, { schema: dbSchema }) as unknown as DbInstance;
    const context = (family: BackgroundJobContext['family']): BackgroundJobContext => ({
      runId: randomUUID(),
      family,
      signal: new AbortController().signal,
      expiresAt: Date.now() + 60 * 60 * 1000,
      enqueue: async () => {
        throw new Error('enqueue not expected');
      },
      database,
      transaction: (callback) => database.transaction(callback),
    });
    try {
      // Test-worker databases are built from schema-sql.ts, which has no ledger.
      const [ledger] = await owner`SELECT to_regclass('public.background_job_runs') AS present`;
      if (!ledger.present) {
        for (const migration of ['0241_background_job_runs.sql', '0243_background_job_families.sql']) {
          await owner.unsafe(readFileSync(new URL(`../../../../db/drizzle/${migration}`, import.meta.url), 'utf8'));
        }
      }
      await owner.unsafe(`CREATE ROLE "${role}" NOLOGIN`);
      // Rebuilding a login's grants must never touch the backend's own login.
      await expect(initializeJobQueueSchema(drizzle(owner), role, undefined, [`batch=${role}`])).rejects.toThrow(
        'must not be the runtime or detector role',
      );
      await initializeJobQueueSchema(drizzle(owner), undefined, undefined, [`batch=${role}`]);
      await clearBatchJobFixture(ownerDatabase);
      await seedBatchJobFixture(ownerDatabase);
      await seedClimbNeighborFixture(ownerDatabase);
      vi.stubGlobal('fetch', async () => Response.json({ results: posthogSendRows() }));
      vi.stubEnv('POSTHOG_PERSONAL_API_KEY', 'test-personal-key');

      // One fixture climb is a benchmark on the first night; between the
      // nights it leaves the list and another joins, so the benchmark diff
      // inserts, then inserts and updates board_benchmark_marks as the batch
      // login.
      const setBenchmark = (climbUuid: string, benchmarkDifficulty: number) =>
        ownerDatabase
          .update(dbSchema.boardClimbStats)
          .set({ benchmarkDifficulty })
          .where(eq(dbSchema.boardClimbStats.climbUuid, climbUuid));
      await setBenchmark(KILTER_CLIMBS[0], 20);

      // Twice: the second night takes the replace path, whose playlist_climbs
      // delete fires the sync_deletions trigger.
      await refreshRecommendationsFamily.execute(context('refresh-recommendations'), {});
      await setBenchmark(KILTER_CLIMBS[0], Number.NaN);
      await setBenchmark(KILTER_CLIMBS[1], 20);
      await refreshRecommendationsFamily.execute(context('refresh-recommendations'), {});
      const benchmarkMarks = await ownerDatabase
        .select({
          climbUuid: dbSchema.boardBenchmarkMarks.climbUuid,
          isBaseline: dbSchema.boardBenchmarkMarks.isBaseline,
          cleared: isNotNull(dbSchema.boardBenchmarkMarks.clearedAt),
        })
        .from(dbSchema.boardBenchmarkMarks)
        .where(inArray(dbSchema.boardBenchmarkMarks.climbUuid, KILTER_CLIMBS))
        .orderBy(dbSchema.boardBenchmarkMarks.climbUuid);
      expect(benchmarkMarks).toEqual([
        { climbUuid: KILTER_CLIMBS[0], isBaseline: true, cleared: true },
        { climbUuid: KILTER_CLIMBS[1], isBaseline: false, cleared: false },
      ]);
      // Each rewritten cohort playlist's grade band is recomputed with its
      // climbs. The job only warns when that fails, so a missing grant on
      // playlist_grade_summaries shows up here as a missing band.
      const cohortPlaylists = await ownerDatabase
        .select({ id: dbSchema.playlists.id, summary: dbSchema.playlistGradeSummaries.playlistId })
        .from(dbSchema.playlists)
        .leftJoin(
          dbSchema.playlistGradeSummaries,
          eq(dbSchema.playlistGradeSummaries.playlistId, dbSchema.playlists.id),
        )
        .where(isNotNull(dbSchema.playlists.generatedRecommendation));
      expect(cohortPlaylists).not.toHaveLength(0);
      expect(cohortPlaylists.filter((playlist) => playlist.summary === null)).toEqual([]);
      await refreshHoldFeaturesFamily.execute(
        context('refresh-hold-features'),
        refreshHoldFeaturesFamily.payload.parse({}),
      );
      expect(
        await ownerDatabase
          .select()
          .from(dbSchema.userHoldClassifications)
          .where(inArray(dbSchema.userHoldClassifications.userId, ['system-hold-classifier'])),
      ).not.toHaveLength(0);
      // Every read of a real run, ending at the blocking backtest.
      await expect(refreshClimbGradesFamily.execute(context('refresh-climb-grades'), {})).rejects.toMatchObject({
        code: 'GATES_FAILED',
      });
      // The publish path, with the backtest skipped as on a dev database.
      const published = await runRefreshClimbGrades({
        db: database,
        signal: new AbortController().signal,
        transact: (callback) => database.transaction((transaction) => callback(transaction)),
        log: { info: () => {}, warn: () => {} },
        refit: true,
        dryRun: false,
        validateOnly: false,
        allowEmptyBacktest: true,
        publishCrossAngleEstimates: false,
      });
      expect(published.mode).toBe('published');
      expect(
        await ownerDatabase
          .select()
          .from(dbSchema.boardClimbGrades)
          .where(inArray(dbSchema.boardClimbGrades.climbUuid, KILTER_CLIMBS)),
      ).toHaveLength(KILTER_CLIMBS.length);

      // The neighbours job, every write path: a full build (build state, chunks,
      // finished groups, the sweep and watermark), an incremental night with
      // the gap scan (the work-set delete), and a build cut off and resumed.
      await refreshClimbNeighborsFamily.execute(context('refresh-climb-neighbors'), { board: NEIGHBOR_BOARD });
      await insertNeighborClimb(ownerDatabase, {
        uuid: `${FIXTURE_PREFIX}nb-late`,
        layoutId: NEIGHBOR_LARGE_LAYOUT,
        holds: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 40],
      });
      await refreshClimbNeighborsFamily.execute(context('refresh-climb-neighbors'), {
        board: NEIGHBOR_BOARD,
        refillGaps: true,
      });
      expect(
        await ownerDatabase
          .select()
          .from(dbSchema.boardClimbNeighbors)
          .where(eq(dbSchema.boardClimbNeighbors.climbUuid, NEIGHBOR_LARGE_CLIMBS[0])),
      ).toHaveLength(NEIGHBOR_LARGE_CLIMBS.length);
      const stopped = new AbortController();
      await expect(
        runRefreshClimbNeighbors({
          db: database,
          signal: stopped.signal,
          transact: (callback) => database.transaction((transaction) => callback(transaction)),
          log: {
            info: (line) => {
              if (line.includes('processed')) {
                stopped.abort();
              }
            },
            warn: () => {},
          },
          boards: [NEIGHBOR_BOARD],
          full: true,
          dryRun: false,
          refillGaps: false,
        }),
      ).rejects.toMatchObject({ name: 'ClimbNeighborsInterruptedError' });
      await refreshClimbNeighborsFamily.execute(context('refresh-climb-neighbors'), {
        board: NEIGHBOR_BOARD,
        refillGaps: false,
      });
      const [neighborRun] = await ownerDatabase
        .select()
        .from(dbSchema.boardClimbNeighborRuns)
        .where(eq(dbSchema.boardClimbNeighborRuns.boardType, NEIGHBOR_BOARD));
      expect(neighborRun.fullBuildStartedAt).toBeNull();
      // The two MoonBoard estimate families need no grants beyond the grade
      // job's own list above (board_climb_stats/board_climbs SELECT,
      // board_climb_grades and board_grade_coefficients DML, including the
      // SELECT both jobs make on board_climb_grades), proven by running both
      // for real under the same restricted role.
      await refreshMoonboardAngleEstimatesFamily.execute(context('refresh-moonboard-angle-estimates'), {
        publish: true,
      });
      expect(
        await ownerDatabase
          .select()
          .from(dbSchema.boardClimbGrades)
          .where(eq(dbSchema.boardClimbGrades.confidence, 'moonboard_angle_estimate')),
      ).toMatchObject([{ boardType: 'moonboard', climbUuid: MOONBOARD_CLIMB, angle: 25 }]);
      // The wide-angle job needs a shape board: the owner seeds a Tension angle
      // surface and one stale wide estimate, then the family publishes (chunked
      // upserts, then the reap's DELETE) under the restricted role.
      await seedWideAngleShapeFixture(ownerDatabase);
      await refreshMoonboardWideAngleEstimatesFamily.execute(context('refresh-moonboard-wide-angle-estimates'), {
        publish: true,
      });
      const wide = await ownerDatabase
        .select()
        .from(dbSchema.boardClimbGrades)
        .where(eq(dbSchema.boardClimbGrades.confidence, 'moonboard_wide_angle_estimate'));
      const ladder = wide
        .filter((row) => row.climbUuid === MOONBOARD_CLIMB)
        .map((row) => row.angle)
        .sort((left, right) => left - right);
      expect(ladder).toEqual([...MOONBOARD_WIDE_LADDER_ANGLES]);
      expect(wide.some((row) => row.climbUuid === MOONBOARD_STALE_WIDE_CLIMB)).toBe(false);

      // The weekly spray-wall health roll-up, run for real: read-only, so an
      // empty fleet is its legitimate no-cohort path and the run still
      // executes every table its roster/ticks/lit/climbs/versions/reports
      // queries touch under the restricted login.
      await sprayWallHealthFamily.execute(context('spray-wall-health'), { dryRun: false });

      // The monthly community recap over one seeded month: a named climber's
      // native send and a lit climb on a public gym's board. Every scan runs
      // as the restricted login, including the tick privacy rule (account,
      // item audience, the climb's listing and its spray-wall half) and the
      // naming join, and the read-back proves those paths returned rows.
      await seedCommunityRecap(ownerDatabase);
      await communityMonthlyStatsFamily.execute(context('community-monthly-stats'), {
        months: 13,
        retireMonths: 1,
        dryRun: false,
      });
      const [recapMonth] = (await computeCommunityMonthlyStats({ database, now: new Date(), months: 1 })).months;
      expect(recapMonth?.topGyms).toContainEqual(
        expect.objectContaining({ gymName: COMMUNITY_RECAP_GYM_NAME, climbers: 1, climbsLit: 1, boards: 1 }),
      );
      expect(recapMonth?.topClimbers).toContainEqual(
        expect.objectContaining({ climberName: COMMUNITY_RECAP_CLIMBER_NAME, sends: 1, sendDays: 1 }),
      );
      expect(recapMonth?.summary.newAccounts).toBeGreaterThanOrEqual(1);

      // Nothing beyond the list: no user data it does not need, no catalog writes.
      await expect(restricted`SELECT email FROM users LIMIT 1`).rejects.toThrow('permission denied');
      await expect(restricted`SELECT avatar_url FROM user_profiles LIMIT 1`).rejects.toThrow('permission denied');
      await expect(restricted`SELECT image FROM users LIMIT 1`).rejects.toThrow('permission denied');
      // The recap reads a gym's public name and slug, never how to reach it.
      await expect(restricted`SELECT contact_email FROM gyms LIMIT 1`).rejects.toThrow('permission denied');
      await expect(restricted`SELECT owner_id FROM gyms LIMIT 1`).rejects.toThrow('permission denied');
      await expect(restricted`SELECT follower_id FROM user_follows LIMIT 1`).rejects.toThrow('permission denied');
      // The recap names a climber by display name only, and its signed-out
      // spray-wall check reads whether a wall is public, nothing about who may
      // see it otherwise.
      await expect(restricted`SELECT name FROM users LIMIT 1`).rejects.toThrow('permission denied');
      await expect(restricted`SELECT user_id FROM gym_members LIMIT 1`).rejects.toThrow('permission denied');
      await expect(restricted`SELECT user_id FROM resource_grants LIMIT 1`).rejects.toThrow('permission denied');
      await expect(restricted`SELECT inherit_followers FROM resource_privacy LIMIT 1`).rejects.toThrow(
        'permission denied',
      );
      await expect(restricted`SELECT comment FROM boardsesh_ticks LIMIT 1`).rejects.toThrow('permission denied');
      await expect(restricted`SELECT session_id FROM boardsesh_ticks LIMIT 1`).rejects.toThrow('permission denied');
      await expect(restricted`SELECT name FROM user_boards LIMIT 1`).rejects.toThrow('permission denied');
      // The spray grants are column-level: the photo, the owner's reset note
      // and the reporter's identity stay out of reach.
      await expect(restricted`SELECT public_photo_key FROM spray_walls LIMIT 1`).rejects.toThrow('permission denied');
      await expect(restricted`SELECT notes FROM spray_wall_versions LIMIT 1`).rejects.toThrow('permission denied');
      await expect(restricted`SELECT reporter_id FROM spray_wall_reports LIMIT 1`).rejects.toThrow('permission denied');
      await expect(restricted`SELECT id FROM aurora_credentials LIMIT 1`).rejects.toThrow('permission denied');
      await expect(restricted`DELETE FROM board_climbs WHERE uuid = 'none'`).rejects.toThrow('permission denied');
      await expect(restricted`UPDATE board_climbs SET name = name WHERE false`).rejects.toThrow('permission denied');
      await expect(restricted`DELETE FROM background_job_runs WHERE false`).rejects.toThrow('permission denied');

      // The list is authoritative: re-running with a bare login strips it.
      await initializeJobQueueSchema(drizzle(owner), undefined, undefined, [role]);
      await expect(restricted`SELECT uuid FROM board_climbs LIMIT 1`).rejects.toThrow('permission denied');
      // Column-level grants too: a table-level REVOKE alone would leave these.
      await expect(restricted`SELECT climb_uuid FROM boardsesh_ticks LIMIT 1`).rejects.toThrow('permission denied');
      await expect(restricted`SELECT gym_id FROM user_boards LIMIT 1`).rejects.toThrow('permission denied');
      await expect(restricted`SELECT id FROM users LIMIT 1`).rejects.toThrow('permission denied');
      const [leftover] = await owner`
        SELECT count(*)::int AS columns
        FROM pg_attribute attribute
        CROSS JOIN LATERAL aclexplode(attribute.attacl) AS privilege
        WHERE attribute.attacl IS NOT NULL AND privilege.grantee = to_regrole(${role})`;
      expect(leftover.columns).toBe(0);
      expect(await restricted`SELECT id FROM background_job_runs LIMIT 1`).toBeDefined();
    } finally {
      await restricted.end();
      await clearBatchJobFixture(ownerDatabase);
      await clearCommunityRecap(ownerDatabase);
      await owner.unsafe(`DROP OWNED BY "${role}"`);
      await owner.unsafe(`DROP ROLE "${role}"`);
      await owner.end();
    }
  }, 60_000);
});

describe('provider sync worker grants', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  /**
   * The proof that PROVIDER_SYNC_TABLE_GRANTS is enough: one real Aurora user
   * sync, every applier branch, executed entirely as an interactive-import
   * login that holds nothing but what the migrator granted it.
   */
  it('lets an interactive-import login run a whole Aurora and Kilter user sync and nothing more', async () => {
    const role = `psync_worker_${randomUUID().replaceAll('-', '')}`;
    const userId = 'psync-grant-user';
    const climbUuid = 'psync-climb-grant';
    const kilterUserId = 'psync-grant-kilter-user';
    const kilterClimbUuid = 'psync-kclimb-grant';
    const queue = BACKGROUND_JOB_QUEUES['interactive-import'];
    const owner = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
    const database = createDb();
    const ownerBoss = new PgBoss({
      connectionString: process.env.DATABASE_URL!,
      max: 1,
      migrate: false,
      supervise: false,
      schedule: false,
    });
    ownerBoss.on('error', () => {});
    const workerUrl = new URL(process.env.DATABASE_URL!);
    workerUrl.searchParams.set('options', `-c role=${role}`);
    const restrictedClient = postgres(workerUrl.toString(), { max: 2, onnotice: () => {} });
    const restrictedDatabase = drizzle(restrictedClient) as unknown as DbInstance;
    const restrictedBoss = new PgBoss({
      connectionString: workerUrl.toString(),
      max: 1,
      migrate: false,
      supervise: false,
      schedule: false,
    });
    restrictedBoss.on('error', () => {});
    try {
      await owner.unsafe(`CREATE ROLE "${role}" NOLOGIN`);
      await ensureBackgroundJobSchema(owner, [`interactive-import=${role}`]);
      await ownerBoss.start();
      await restrictedBoss.start();
      await ownerBoss.deleteAllJobs(queue);
      await database.delete(backgroundJobRuns);
      await removeFixtures(database, [userId, kilterUserId], [climbUuid, kilterClimbUuid]);
      const { linkGeneration } = await insertLinkedTensionAccount(database, userId, climbUuid);
      stubAuroraApi({ pages: [fullSyncPage(climbUuid)] });
      // The backend enqueues; only the worker side runs restricted.
      const { runId } = await enqueueBackgroundJob(database, ownerBoss, {
        family: 'aurora-user-sync',
        payload: { userId, boardType: FIXTURE_BOARD, linkGeneration, requestedBy: 'link' },
      });

      await assertWorkerPrivileges(restrictedBoss.getDb());
      const [job] = await restrictedBoss.fetch<BackgroundJobPayload>(queue, { includeMetadata: true, batchSize: 1 });
      const result = await executeBackgroundJob(
        restrictedDatabase,
        restrictedBoss,
        job,
        handlerForRole('interactive-import'),
        new AbortController().signal,
      );

      const [run] = await database.select().from(backgroundJobRuns).where(eq(backgroundJobRuns.id, runId));
      const [credential] = await database
        .select()
        .from(auroraCredentials)
        .where(and(eq(auroraCredentials.userId, userId), eq(auroraCredentials.boardType, FIXTURE_BOARD)));
      // On a missing grant, last_sync_error names the table the worker was refused.
      expect({ result, errorCode: run.errorCode, lastSyncError: credential.lastSyncError }).toEqual({
        result: 'succeeded',
        errorCode: null,
        lastSyncError: null,
      });
      expect(credential.syncStatus).toBe('active');
      const ticks = await database.execute<{ count: number }>(
        sql`SELECT count(*)::int AS count FROM boardsesh_ticks WHERE user_id = ${userId}`,
      );
      expect(ticks[0].count).toBe(2);
      const [control] = await database
        .select()
        .from(providerSyncControls)
        .where(eq(providerSyncControls.userId, userId));
      expect(control.activeRunId).toBeNull();

      // Kilter, as the same login: the token refresh's FOR UPDATE, the log,
      // rating and circuit appliers and the stats recompute behind them.
      vi.stubEnv('KILTER_OAUTH_CLIENT_ID', 'grant-test-client');
      stubKilterPowerSync(kilterClimbUuid);
      const kilterLink = await insertLinkedKilterAccount(database, kilterUserId, kilterClimbUuid);
      const { runId: kilterRunId } = await enqueueBackgroundJob(database, ownerBoss, {
        family: 'kilter-user-sync',
        payload: {
          userId: kilterUserId,
          boardType: 'kilter',
          linkGeneration: kilterLink.linkGeneration,
          requestedBy: 'link',
        },
      });
      const [kilterJob] = await restrictedBoss.fetch<BackgroundJobPayload>(queue, {
        includeMetadata: true,
        batchSize: 1,
      });
      const kilterResult = await executeBackgroundJob(
        restrictedDatabase,
        restrictedBoss,
        kilterJob,
        handlerForRole('interactive-import'),
        new AbortController().signal,
      );
      const [kilterRun] = await database.select().from(backgroundJobRuns).where(eq(backgroundJobRuns.id, kilterRunId));
      const [kilterCredential] = await database
        .select()
        .from(auroraCredentials)
        .where(and(eq(auroraCredentials.userId, kilterUserId), eq(auroraCredentials.boardType, 'kilter')));
      expect({
        result: kilterResult,
        errorCode: kilterRun.errorCode,
        lastSyncError: kilterCredential.lastSyncError,
      }).toEqual({ result: 'succeeded', errorCode: null, lastSyncError: null });
      const kilterRows = await database.execute<{ ticks: number; ratings: number; playlists: number }>(sql`
        SELECT
          (SELECT count(*)::int FROM boardsesh_ticks WHERE user_id = ${kilterUserId}) AS ticks,
          (SELECT count(*)::int FROM board_climb_ratings WHERE user_id = ${kilterUserId}) AS ratings,
          (SELECT count(*)::int FROM playlist_ownership WHERE user_id = ${kilterUserId}) AS playlists
      `);
      expect(kilterRows[0]).toEqual({ ticks: 1, ratings: 1, playlists: 1 });

      // And the grant stops at the sync tables: no ledger DELETE, nothing unrelated.
      const restricted = restrictedBoss.getDb();
      await expect(restricted.executeSql('SELECT email FROM public.users LIMIT 1')).rejects.toThrow(
        'permission denied',
      );
      await expect(restricted.executeSql('DELETE FROM public.background_job_runs WHERE false')).rejects.toThrow(
        'permission denied',
      );
      await expect(restricted.executeSql('SELECT 1 FROM public.user_favorites LIMIT 1')).rejects.toThrow(
        'permission denied',
      );
      await expect(restricted.executeSql('DELETE FROM public.aurora_credentials WHERE false')).rejects.toThrow(
        'permission denied',
      );
    } finally {
      await restrictedBoss.stop({ graceful: true, close: true });
      await ownerBoss.stop({ graceful: true, close: true });
      await restrictedClient.end();
      await removeFixtures(database, [userId, kilterUserId], [climbUuid, kilterClimbUuid]);
      await owner.unsafe(`DROP OWNED BY "${role}"`);
      await owner.unsafe(`DROP ROLE "${role}"`);
      await owner.end();
    }
  }, 60_000);
});
