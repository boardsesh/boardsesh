import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vite-plus/test';
import { eq } from 'drizzle-orm';
import { notificationDeliveries, notifications } from '@boardsesh/db/schema';
import { db } from '../db/client';
import { notificationPrivacyCondition } from '../graphql/resolvers/shared/activity-privacy';
import { NOTIFICATION_PUSH_QUEUE } from '../services/notification-push-options';
import { __resetYearRecapPushFlagForTests } from '../services/year-recap-push/flag';
import { enqueueYearRecapPush, runYearRecapPushSweep } from '../services/year-recap-push/sweep';
import {
  DAY_MS,
  ensureLogbookImportTables,
  insertDevice,
  insertTicks,
  removeLogbookFixtures,
} from './logbook-import-fixtures';
import {
  CLIMB_PREFIX,
  climbUuid,
  climberWithYear,
  fakeBoss,
  insertClimbPool,
  yearRecapClaims,
  yearRecapNotices,
} from './year-recap-push-fixtures';

/**
 * The year recap push sweep (docs/product/year-recap-push.md): once per
 * climber and recap year, only past the sends bar, only with the flag on,
 * only in December and January inside the send hours.
 */

const PREFIX = 'yrp-sweep-';
const climber = (name: string) => `${PREFIX}${name}`;
/** A December evening in UTC: the 2026 recap. */
const DECEMBER = new Date('2026-12-20T20:00:00.000Z');
/** A January evening in UTC: still the 2026 recap. */
const JANUARY = new Date('2027-01-10T20:00:00.000Z');
const later = (from: Date, days: number) => new Date(from.getTime() + days * DAY_MS);

const flagOn = () => vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'year-recap-push');

beforeAll(async () => {
  await ensureLogbookImportTables();
  await removeLogbookFixtures(PREFIX);
  await insertClimbPool();
});

afterEach(async () => {
  vi.unstubAllEnvs();
  __resetYearRecapPushFlagForTests();
  await removeLogbookFixtures(PREFIX);
});

afterAll(async () => {
  await removeLogbookFixtures(PREFIX);
  await removeLogbookFixtures(CLIMB_PREFIX);
});

describe('runYearRecapPushSweep', () => {
  it('pushes at 50 sends and not at 49, even with attempts making up the ticks', async () => {
    flagOn();
    const fortyNine = await climberWithYear(climber('a-49'), DECEMBER, { sends: 49, attempts: 8 });
    const fifty = await climberWithYear(climber('b-50'), DECEMBER, { sends: 50 });
    const { boss, send } = fakeBoss();

    const result = await runYearRecapPushSweep(boss, DECEMBER);

    expect(result).toMatchObject({ checked: 2, pushed: 1, failures: 0 });
    expect(await yearRecapClaims(fortyNine)).toEqual([]);
    expect(await yearRecapNotices(fortyNine)).toEqual([]);
    expect(await yearRecapClaims(fifty)).toEqual([{ recapYear: 2026 }]);
    const notices = await yearRecapNotices(fifty);
    expect(notices).toEqual([{ uuid: expect.any(String), type: 'year_recap_ready', entityId: '2026' }]);
    const deliveries = await db
      .select({ id: notificationDeliveries.id, locale: notificationDeliveries.locale })
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.notificationUuid, notices[0].uuid));
    expect(deliveries).toEqual([{ id: expect.any(String), locale: 'en-US' }]);
    expect(send.mock.calls).toEqual([
      [NOTIFICATION_PUSH_QUEUE, { deliveryId: deliveries[0].id }, expect.objectContaining({ db: expect.anything() })],
    ]);
  });

  it('counts a climb sent twice once', async () => {
    flagOn();
    // 60 send ticks over 30 climbs: 30 sends, under the bar of 50.
    const userId = await climberWithYear(climber('repeats'), DECEMBER, { sends: 30 });
    await insertTicks(
      userId,
      Array.from({ length: 30 }, (_, index) => ({
        climbUuid: climbUuid(index),
        climbedAt: new Date(Date.UTC(2026, 8, 1 + index, 18)),
      })),
    );
    expect(await runYearRecapPushSweep(fakeBoss().boss, DECEMBER)).toMatchObject({ checked: 1, pushed: 0 });
    expect(await yearRecapClaims(userId)).toEqual([]);
  });

  it('pushes a climber once a year, however many walks and days pass', async () => {
    flagOn();
    const userId = await climberWithYear(climber('once'), DECEMBER, { sends: 60 });
    const { boss, send } = fakeBoss();

    expect(await runYearRecapPushSweep(boss, DECEMBER)).toMatchObject({ pushed: 1 });
    expect(await runYearRecapPushSweep(boss, later(DECEMBER, 1))).toMatchObject({ checked: 0, pushed: 0 });
    // January names the same recap year.
    expect(await runYearRecapPushSweep(boss, JANUARY)).toMatchObject({ checked: 0, pushed: 0 });
    expect(await yearRecapNotices(userId)).toHaveLength(1);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('claims each climber once when two sweeps run at the same time', async () => {
    flagOn();
    const climbers = await Promise.all(
      ['p', 'q', 'r'].map((name) => climberWithYear(climber(`race-${name}`), DECEMBER, { sends: 55 })),
    );
    const first = fakeBoss();
    const second = fakeBoss();

    const results = await Promise.all([
      runYearRecapPushSweep(first.boss, DECEMBER),
      runYearRecapPushSweep(second.boss, DECEMBER),
    ]);

    expect(results[0].pushed + results[1].pushed).toBe(3);
    expect(results[0].failures + results[1].failures).toBe(0);
    expect(first.send.mock.calls.length + second.send.mock.calls.length).toBe(3);
    for (const userId of climbers) {
      expect(await yearRecapClaims(userId)).toEqual([{ recapYear: 2026 }]);
      expect(await yearRecapNotices(userId)).toHaveLength(1);
    }
  });

  it('lets one of two racing claims for the same climber through', async () => {
    const userId = await climberWithYear(climber('race-one'), DECEMBER, { sends: 55 });
    const { boss, send } = fakeBoss();
    const outcomes = await Promise.all([
      enqueueYearRecapPush(boss, userId, 2026, DECEMBER),
      enqueueYearRecapPush(boss, userId, 2026, DECEMBER),
    ]);
    expect(outcomes.filter(Boolean)).toHaveLength(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(await yearRecapNotices(userId)).toHaveLength(1);
  });

  it('sends nothing with the flag off, and reads no climber', async () => {
    vi.stubEnv('POSTHOG_PROJECT_KEY', '');
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', '');
    const userId = await climberWithYear(climber('flag-off'), DECEMBER, { sends: 60 });
    const { boss, send } = fakeBoss();

    expect(await runYearRecapPushSweep(boss, DECEMBER)).toEqual({
      checked: 0,
      pushed: 0,
      failures: 0,
      idle: 'flag-off',
    });
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'year-recap-push=false');
    __resetYearRecapPushFlagForTests();
    expect(await runYearRecapPushSweep(boss, DECEMBER)).toMatchObject({ checked: 0, idle: 'flag-off' });
    expect(send).not.toHaveBeenCalled();
    expect(await yearRecapClaims(userId)).toEqual([]);
  });

  it('sends nothing outside December and January, or outside the send hours', async () => {
    flagOn();
    const userId = await climberWithYear(climber('window'), DECEMBER, { sends: 60 });
    const { boss, send } = fakeBoss();

    for (const now of ['2026-11-30T20:00:00Z', '2027-02-01T20:00:00Z', '2026-07-15T20:00:00Z']) {
      expect(await runYearRecapPushSweep(boss, new Date(now))).toMatchObject({ checked: 0, idle: 'outside-window' });
    }
    for (const now of ['2026-12-20T18:59:00Z', '2026-12-20T22:00:00Z', '2026-12-20T09:00:00Z']) {
      expect(await runYearRecapPushSweep(boss, new Date(now))).toMatchObject({ checked: 0, idle: 'outside-hours' });
    }
    expect(send).not.toHaveBeenCalled();
    expect(await yearRecapClaims(userId)).toEqual([]);
  });

  it('names the year that just ended in January, and counts only that year', async () => {
    flagOn();
    const lastYear = await climberWithYear(climber('jan-2026'), JANUARY, { sends: 50 });
    const thisYear = await climberWithYear(climber('jan-2027'), JANUARY, { sends: 50, year: 2027 });
    const { boss } = fakeBoss();

    expect(await runYearRecapPushSweep(boss, JANUARY)).toMatchObject({ pushed: 1 });
    expect(await yearRecapClaims(lastYear)).toEqual([{ recapYear: 2026 }]);
    expect(await yearRecapNotices(lastYear)).toEqual([expect.objectContaining({ entityId: '2026' })]);
    expect(await yearRecapClaims(thisYear)).toEqual([]);
  });

  it('skips a climber with no phone, an expired one or a switched-off one, and claims nothing', async () => {
    flagOn();
    const skipped = await Promise.all(
      (['none', 'expired', 'inactive'] as const).map((phone) =>
        climberWithYear(climber(`phone-${phone}`), DECEMBER, { sends: 60, phone }),
      ),
    );
    const { boss, send } = fakeBoss();

    expect(await runYearRecapPushSweep(boss, DECEMBER)).toMatchObject({ checked: 0, pushed: 0 });
    expect(send).not.toHaveBeenCalled();
    for (const userId of skipped) {
      expect(await yearRecapClaims(userId)).toEqual([]);
    }
    // A phone registered later still gets it on a later walk.
    const userId = skipped[0];
    await insertDevice(userId, later(DECEMBER, 30));
    expect(await runYearRecapPushSweep(boss, later(DECEMBER, 1))).toMatchObject({ pushed: 1 });
  });

  it('rolls the claim back when the push cannot be queued, and a later walk tries again', async () => {
    flagOn();
    const userId = await climberWithYear(climber('enqueue-fails'), DECEMBER, { sends: 60 });

    const failed = await runYearRecapPushSweep(fakeBoss(null).boss, DECEMBER);
    expect(failed).toMatchObject({ checked: 1, pushed: 0, failures: 1 });
    expect(await yearRecapClaims(userId)).toEqual([]);
    expect(await yearRecapNotices(userId)).toEqual([]);

    // The walk moved past the climber; the next day's walk finds them again.
    expect(await runYearRecapPushSweep(fakeBoss().boss, DECEMBER, { pass: failed.pass })).toMatchObject({
      idle: 'pass-complete',
    });
    expect(await runYearRecapPushSweep(fakeBoss().boss, later(DECEMBER, 1), { pass: failed.pass })).toMatchObject({
      pushed: 1,
    });
  });

  it('spreads the pushes: a capped run leaves the rest to the next run on the same walk', async () => {
    flagOn();
    for (const name of ['s1', 's2', 's3']) {
      await climberWithYear(climber(`spread-${name}`), DECEMBER, { sends: 55 });
    }
    const { boss, send } = fakeBoss();

    const first = await runYearRecapPushSweep(boss, DECEMBER, { maxPushes: 2, pageSize: 2 });
    expect(first).toMatchObject({ pushed: 2, pass: { year: 2026, day: '2026-12-20', complete: false } });
    const second = await runYearRecapPushSweep(boss, DECEMBER, { pass: first.pass, maxPushes: 2, pageSize: 2 });
    expect(second).toMatchObject({ pushed: 1, pass: { complete: true } });
    expect(await runYearRecapPushSweep(boss, DECEMBER, { pass: second.pass })).toMatchObject({ idle: 'pass-complete' });
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('keeps the push out of the notification feed', async () => {
    flagOn();
    const userId = await climberWithYear(climber('feed'), DECEMBER, { sends: 60 });
    await runYearRecapPushSweep(fakeBoss().boss, DECEMBER);
    const listed = await db
      .select({ type: notifications.type, visible: notificationPrivacyCondition(userId) })
      .from(notifications)
      .where(eq(notifications.recipientId, userId));
    expect(listed).toEqual([{ type: 'year_recap_ready', visible: false }]);
  });
});
