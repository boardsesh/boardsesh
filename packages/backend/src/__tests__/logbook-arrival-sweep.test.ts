import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vite-plus/test';
import { and, eq, isNotNull } from 'drizzle-orm';
import type { PgBoss } from 'pg-boss';
import { notificationDeliveries, notifications, userLogbookImports } from '@boardsesh/db/schema';
import { db } from '../db/client';
import { notificationPrivacyCondition } from '../graphql/resolvers/shared/activity-privacy';
import { NOTIFICATION_PUSH_QUEUE } from '../services/notification-push-options';
import { logbookArrivalPushCopy, runLogbookArrivalSweep } from '../services/logbook-import/arrival-sweep';
import { logbookImportOnboardingFlag } from '../services/logbook-import/brands';
import {
  DAY_MS,
  ensureLogbookImportTables,
  insertClimb,
  insertClimber,
  insertCredential,
  insertDevice,
  insertMoonBoardJob,
  insertTicks,
  removeLogbookFixtures,
} from './logbook-import-fixtures';

/**
 * The once-per-brand arrival push. The sweep runs at an instant years after
 * the other suites' rows, so only this file's climbers fall inside its windows.
 */

const PREFIX = 'lbi-sweep-';
const SWEEP_NOW = new Date('2031-06-01T12:00:00.000Z');
const before = (days: number) => new Date(SWEEP_NOW.getTime() - days * DAY_MS);
const KILTER_CLIMB = `${PREFIX}kilter-climb`;
const MOON_CLIMB = `${PREFIX}moon-climb`;
const TENSION_CLIMB = `${PREFIX}tension-climb`;
const climber = (name: string) => `${PREFIX}${name}`;

function fakeBoss(jobId: string | null = 'job-1') {
  const send = vi.fn(async () => jobId);
  return { boss: { send } as unknown as PgBoss, send };
}

async function arrivalNotices(userId: string) {
  return db
    .select({ uuid: notifications.uuid, type: notifications.type, entityId: notifications.entityId })
    .from(notifications)
    .where(eq(notifications.recipientId, userId));
}

async function arrivalMarks(userId: string) {
  return db
    .select({ boardType: userLogbookImports.boardType, notifiedAt: userLogbookImports.arrivalNotifiedAt })
    .from(userLogbookImports)
    .where(and(eq(userLogbookImports.userId, userId), isNotNull(userLogbookImports.arrivalNotifiedAt)));
}

/** A Kilter link made `linkedDaysAgo`, its copy finished, and imported ticks stored `importedDaysAgo`. */
async function linkedKilterClimber(
  name: string,
  options: { linkedDaysAgo?: number; importedDaysAgo?: number; sends?: number; attempts?: number; device?: boolean },
): Promise<string> {
  const userId = climber(name);
  await insertClimber(userId, before(400));
  await insertCredential(userId, 'kilter', { createdAt: before(options.linkedDaysAgo ?? 1), lastSyncAt: before(0.5) });
  const storedAt = before(options.importedDaysAgo ?? 0.9);
  const ticks = [
    ...Array.from({ length: options.sends ?? 2 }, () => ({ status: 'send' as const })),
    ...Array.from({ length: options.attempts ?? 0 }, () => ({ status: 'attempt' as const })),
  ].map(({ status }, index) => ({
    climbUuid: KILTER_CLIMB,
    origin: 'kilter_pull' as const,
    status,
    climbedAt: before(200 + index),
    createdAt: storedAt,
  }));
  await insertTicks(userId, ticks);
  if (options.device !== false) {
    await insertDevice(userId, before(-30));
  }
  return userId;
}

beforeAll(async () => {
  await ensureLogbookImportTables();
  await removeLogbookFixtures(PREFIX);
  await insertClimb(KILTER_CLIMB, 'kilter');
  await insertClimb(MOON_CLIMB, 'moonboard');
  await insertClimb(TENSION_CLIMB, 'tension');
});

afterEach(async () => {
  vi.unstubAllEnvs();
  logbookImportOnboardingFlag.resetForTests();
  await removeLogbookFixtures(PREFIX);
  await insertClimb(KILTER_CLIMB, 'kilter');
  await insertClimb(MOON_CLIMB, 'moonboard');
  await insertClimb(TENSION_CLIMB, 'tension');
});

afterAll(async () => {
  await removeLogbookFixtures(PREFIX);
});

describe('runLogbookArrivalSweep', () => {
  it('pushes once when a fresh Kilter copy lands, never again', async () => {
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'logbook-import-onboarding');
    const userId = await linkedKilterClimber('fresh', { sends: 3 });
    const { boss, send } = fakeBoss();

    expect(await runLogbookArrivalSweep(boss, SWEEP_NOW)).toEqual({
      candidates: 1,
      pushed: 1,
      failures: 0,
      deferred: 0,
    });
    expect(await runLogbookArrivalSweep(boss, new Date(SWEEP_NOW.getTime() + 5 * 60 * 1000))).toEqual({
      candidates: 0,
      pushed: 0,
      failures: 0,
      deferred: 0,
    });

    const notices = await arrivalNotices(userId);
    expect(notices).toEqual([{ uuid: expect.any(String), type: 'logbook_import_arrived', entityId: 'kilter' }]);
    const deliveries = await db
      .select({ id: notificationDeliveries.id, locale: notificationDeliveries.locale })
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.notificationUuid, notices[0].uuid));
    expect(deliveries).toEqual([{ id: expect.any(String), locale: 'en-US' }]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]).toEqual([
      NOTIFICATION_PUSH_QUEUE,
      { deliveryId: deliveries[0].id },
      expect.objectContaining({ db: expect.anything() }),
    ]);
    expect(await arrivalMarks(userId)).toEqual([{ boardType: 'kilter', notifiedAt: SWEEP_NOW }]);
  });

  it('pushes a fresh Tension copy whose ticks carry their upstream log dates', async () => {
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'logbook-import-onboarding');
    const userId = climber('tension');
    await insertClimber(userId, before(400));
    await insertCredential(userId, 'tension', { createdAt: before(1), lastSyncAt: before(0.5) });
    // An Aurora pull copies the upstream created_at; aurora_synced_at is when it landed.
    await insertTicks(userId, [
      {
        climbUuid: TENSION_CLIMB,
        boardType: 'tension',
        origin: 'aurora_pull',
        climbedAt: before(900),
        createdAt: before(900),
        auroraSyncedAt: before(0.9),
      },
    ]);
    const { boss } = fakeBoss();

    expect(await runLogbookArrivalSweep(boss, SWEEP_NOW)).toEqual({
      candidates: 1,
      pushed: 1,
      failures: 0,
      deferred: 0,
    });
    expect(await arrivalMarks(userId)).toEqual([{ boardType: 'tension', notifiedAt: SWEEP_NOW }]);
  });

  it('pushes a fresh MoonBoard import, marking it even with no phone to reach', async () => {
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'logbook-import-onboarding');
    const userId = climber('moon');
    await insertClimber(userId, before(400));
    await insertMoonBoardJob(userId, { status: 'complete', completedAt: before(1) });
    await insertTicks(userId, [
      {
        climbUuid: MOON_CLIMB,
        boardType: 'moonboard',
        origin: 'moonboard_import',
        climbedAt: before(90),
        createdAt: before(1),
      },
    ]);
    const { boss, send } = fakeBoss();

    expect(await runLogbookArrivalSweep(boss, SWEEP_NOW)).toMatchObject({ pushed: 1 });
    expect(send).not.toHaveBeenCalled();
    expect(await arrivalNotices(userId)).toEqual([
      { uuid: expect.any(String), type: 'logbook_import_arrived', entityId: 'moonboard' },
    ]);
    expect(await runLogbookArrivalSweep(boss, SWEEP_NOW)).toMatchObject({ candidates: 0, pushed: 0 });
  });

  it('skips a copy with no sends, a re-link of an old logbook and a stale MoonBoard import', async () => {
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'logbook-import-onboarding');
    const attemptsOnly = await linkedKilterClimber('attempts-only', { sends: 0, attempts: 4 });
    const relinked = await linkedKilterClimber('relinked', { importedDaysAgo: 30 });
    const oldLink = await linkedKilterClimber('old-link', { linkedDaysAgo: 8 });
    const staleMoon = climber('stale-moon');
    await insertClimber(staleMoon, before(400));
    await insertMoonBoardJob(staleMoon, { status: 'complete', completedAt: before(3) });
    await insertTicks(staleMoon, [
      {
        climbUuid: MOON_CLIMB,
        boardType: 'moonboard',
        origin: 'moonboard_import',
        climbedAt: before(90),
        createdAt: before(3),
      },
    ]);
    const { boss, send } = fakeBoss();

    expect(await runLogbookArrivalSweep(boss, SWEEP_NOW)).toEqual({
      candidates: 2,
      pushed: 0,
      failures: 0,
      deferred: 0,
    });
    expect(send).not.toHaveBeenCalled();
    for (const userId of [attemptsOnly, relinked, oldLink, staleMoon]) {
      expect(await arrivalNotices(userId)).toEqual([]);
      expect(await arrivalMarks(userId)).toEqual([]);
    }
  });

  it('asks the flag only for a push that is otherwise due', async () => {
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'logbook-import-onboarding');
    await linkedKilterClimber('due', {});
    await linkedKilterClimber('no-sends', { sends: 0, attempts: 2 });
    const asked = vi.spyOn(logbookImportOnboardingFlag, 'isEnabledFor');

    expect(await runLogbookArrivalSweep(fakeBoss().boss, SWEEP_NOW)).toMatchObject({ candidates: 2, pushed: 1 });
    expect(asked.mock.calls).toEqual([[climber('due')]]);
    asked.mockRestore();
  });

  it('leaves due pushes for the next run once the flag-check budget is spent', async () => {
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'logbook-import-onboarding');
    const userId = await linkedKilterClimber('over-budget', {});

    expect(await runLogbookArrivalSweep(fakeBoss().boss, SWEEP_NOW, { flagCheckBudgetMs: 0 })).toEqual({
      candidates: 1,
      pushed: 0,
      failures: 0,
      deferred: 1,
    });
    expect(await arrivalMarks(userId)).toEqual([]);
    expect(await runLogbookArrivalSweep(fakeBoss().boss, SWEEP_NOW)).toMatchObject({ pushed: 1, deferred: 0 });
  });

  it('pushes nothing while the flag is off for the climber', async () => {
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'logbook-import-onboarding=false');
    const userId = await linkedKilterClimber('flag-off', {});
    const { boss, send } = fakeBoss();

    expect(await runLogbookArrivalSweep(boss, SWEEP_NOW)).toEqual({
      candidates: 1,
      pushed: 0,
      failures: 0,
      deferred: 0,
    });
    expect(send).not.toHaveBeenCalled();
    expect(await arrivalMarks(userId)).toEqual([]);
  });

  it('rolls the mark back when the push cannot be queued, then retries', async () => {
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'logbook-import-onboarding');
    const userId = await linkedKilterClimber('retry', {});

    expect(await runLogbookArrivalSweep(fakeBoss(null).boss, SWEEP_NOW)).toEqual({
      candidates: 1,
      pushed: 0,
      failures: 1,
      deferred: 0,
    });
    expect(await arrivalMarks(userId)).toEqual([]);
    expect(await arrivalNotices(userId)).toEqual([]);

    expect(await runLogbookArrivalSweep(fakeBoss().boss, SWEEP_NOW)).toMatchObject({ pushed: 1 });
    expect(await arrivalNotices(userId)).toHaveLength(1);
  });

  it('keeps arrival pushes out of the notification feed', async () => {
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'logbook-import-onboarding');
    const userId = await linkedKilterClimber('feed', {});
    await runLogbookArrivalSweep(fakeBoss().boss, SWEEP_NOW);
    const listed = await db
      .select({ type: notifications.type, visible: notificationPrivacyCondition(userId) })
      .from(notifications)
      .where(eq(notifications.recipientId, userId));
    expect(listed).toEqual([{ type: 'logbook_import_arrived', visible: false }]);
  });
});

describe('logbookArrivalPushCopy', () => {
  it('names the brand and counts the sends', () => {
    expect(logbookArrivalPushCopy('en-US', 'kilter', 1)).toEqual({
      title: 'Your Kilter logbook is in',
      body: '1 send landed.',
    });
    expect(logbookArrivalPushCopy('de', 'moonboard', 12).body).toContain('12');
  });
});
