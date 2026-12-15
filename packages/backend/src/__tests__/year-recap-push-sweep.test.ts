import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vite-plus/test';
import { eq } from 'drizzle-orm';
import { notificationDeliveries, notifications } from '@boardsesh/db/schema';
import { db } from '../db/client';
import { notificationPrivacyCondition } from '../graphql/resolvers/shared/activity-privacy';
import { NOTIFICATION_PUSH_QUEUE } from '../services/notification-push-options';
import { deliverSprayNotification } from '../services/spray-detection-notifications';
import { __resetYearRecapPushFlagForTests } from '../services/year-recap-push/flag';
import { recordYearRecapCheck } from '../services/year-recap-push/standing';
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
  yearRecapStanding,
} from './year-recap-push-fixtures';

/**
 * The year recap push sweep (docs/product/year-recap-push.md): a run sends to
 * climbers due this hour, then reads climbers not read yet. Once per climber
 * and recap year, only past the sends bar, only with the flag on, only in
 * December and January, at the climber's usual UTC hour (18 for these
 * fixtures) or, without one, in the 19:00 to 22:00 UTC fallback.
 */

const PREFIX = 'yrp-sweep-';
const climber = (name: string) => `${PREFIX}${name}`;
/** 18:00 UTC in December, the fixtures' usual hour: the 2026 recap. */
const DECEMBER = new Date('2026-12-20T18:00:00.000Z');
/** 18:00 UTC in January: still the 2026 recap. */
const JANUARY = new Date('2027-01-10T18:00:00.000Z');
const later = (from: Date, minutes: number) => new Date(from.getTime() + minutes * 60_000);
const nextDay = (from: Date, days = 1) => new Date(from.getTime() + days * DAY_MS);

const flagOn = () => vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'year-recap-push');

/** Two runs ten minutes apart: the first reads climbers, the second sends to the ones due. */
async function readThenSend(boss = fakeBoss().boss, now = DECEMBER) {
  const read = await runYearRecapPushSweep(boss, now);
  const sent = await runYearRecapPushSweep(boss, later(now, 10));
  return { read, sent };
}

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

    const { read, sent } = await readThenSend(boss);

    expect(read).toEqual({ checked: 2, pushed: 0, failures: 0 });
    expect(sent).toEqual({ checked: 0, pushed: 1, failures: 0 });
    expect(await yearRecapStanding(fortyNine)).toMatchObject({ sends: 49, sendHourUtc: 18 });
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

  it('counts a climb sent twice once, and remembers a climber under the tick probe without a count', async () => {
    flagOn();
    // 60 send ticks over 30 climbs: 30 sends, under the bar of 50.
    const repeats = await climberWithYear(climber('repeats'), DECEMBER, { sends: 30 });
    await insertTicks(
      repeats,
      Array.from({ length: 30 }, (_, index) => ({
        climbUuid: climbUuid(index),
        climbedAt: new Date(Date.UTC(2026, 8, 1 + index, 18)),
        updatedAt: new Date(Date.UTC(2026, 8, 1)),
      })),
    );
    const few = await climberWithYear(climber('few'), DECEMBER, { sends: 12 });

    expect(await readThenSend()).toMatchObject({ read: { checked: 2 }, sent: { pushed: 0 } });
    expect(await yearRecapStanding(repeats)).toMatchObject({ sends: 30 });
    expect(await yearRecapStanding(few)).toMatchObject({ sends: null, sendHourUtc: null });
    expect(await yearRecapClaims(repeats)).toEqual([]);
  });

  it('pushes a climber once a year, however many runs and days pass', async () => {
    flagOn();
    const userId = await climberWithYear(climber('once'), DECEMBER, { sends: 60 });
    const { boss, send } = fakeBoss();

    expect((await readThenSend(boss)).sent).toMatchObject({ pushed: 1 });
    expect(await readThenSend(boss, nextDay(DECEMBER))).toMatchObject({ read: { checked: 0 }, sent: { pushed: 0 } });
    // January names the same recap year.
    expect(await readThenSend(boss, JANUARY)).toMatchObject({ read: { checked: 0 }, sent: { pushed: 0 } });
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
    const both = (now: Date) =>
      Promise.all([runYearRecapPushSweep(first.boss, now), runYearRecapPushSweep(second.boss, now)]);

    await both(DECEMBER);
    const results = await both(later(DECEMBER, 10));

    expect(results[0].pushed + results[1].pushed).toBe(3);
    expect(results[0].failures + results[1].failures).toBe(0);
    expect(first.send.mock.calls.length + second.send.mock.calls.length).toBe(3);
    for (const userId of climbers) {
      expect(await yearRecapClaims(userId)).toEqual([{ recapYear: 2026 }]);
      expect(await yearRecapNotices(userId)).toHaveLength(1);
    }
  });

  it('lets one of two racing claims for the same climber through, and none under the bar', async () => {
    const userId = await climberWithYear(climber('race-one'), DECEMBER, { sends: 55 });
    await recordYearRecapCheck(userId, 2026, DECEMBER, { sends: 55, sendHourUtc: 18 });
    const { boss, send } = fakeBoss();
    expect(await enqueueYearRecapPush(boss, userId, 2026, DECEMBER, 60)).toBe(false);
    const outcomes = await Promise.all([
      enqueueYearRecapPush(boss, userId, 2026, DECEMBER, 50),
      enqueueYearRecapPush(boss, userId, 2026, DECEMBER, 50),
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
    expect(await yearRecapStanding(userId)).toBeNull();
  });

  it('sends and reads nothing outside December and January', async () => {
    flagOn();
    const userId = await climberWithYear(climber('window'), DECEMBER, { sends: 60 });
    const { boss, send } = fakeBoss();

    for (const now of ['2026-11-30T23:50:00Z', '2027-02-01T00:00:00Z', '2026-07-15T18:00:00Z']) {
      expect(await runYearRecapPushSweep(boss, new Date(now))).toMatchObject({ checked: 0, idle: 'outside-window' });
    }
    expect(send).not.toHaveBeenCalled();
    expect(await yearRecapStanding(userId)).toBeNull();
  });

  it("sends only in the climber's hour and the next, and picks a missed day up the next day", async () => {
    flagOn();
    const userId = await climberWithYear(climber('hour'), DECEMBER, { sends: 60 });
    const { boss, send } = fakeBoss();
    const evening = new Date('2026-12-20T16:00:00Z');

    expect(await runYearRecapPushSweep(boss, evening)).toMatchObject({ checked: 1, pushed: 0 });
    expect(await yearRecapStanding(userId)).toMatchObject({ sends: 60, sendHourUtc: 18 });
    // 17:xx is before the hour, 20:xx after the window: nothing that day.
    for (const now of ['2026-12-20T17:50:00Z', '2026-12-20T20:00:00Z', '2026-12-20T23:00:00Z']) {
      expect(await runYearRecapPushSweep(boss, new Date(now))).toMatchObject({ pushed: 0 });
    }
    // The next day's 19:xx is still inside the window.
    expect(await runYearRecapPushSweep(boss, new Date('2026-12-21T19:40:00Z'))).toMatchObject({ pushed: 1 });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('carries 23:00 UTC over midnight, and New Year keeps the year', async () => {
    flagOn();
    const userId = await climberWithYear(climber('late'), DECEMBER, { sends: 60, hourUtc: 23 });
    const { boss } = fakeBoss();

    expect(await runYearRecapPushSweep(boss, new Date('2026-12-31T22:00:00Z'))).toMatchObject({ checked: 1 });
    expect(await yearRecapStanding(userId)).toMatchObject({ sendHourUtc: 23 });
    expect(await runYearRecapPushSweep(boss, new Date('2026-12-31T22:50:00Z'))).toMatchObject({ pushed: 0 });
    expect(await runYearRecapPushSweep(boss, new Date('2027-01-01T00:30:00Z'))).toMatchObject({ pushed: 1 });
    expect(await yearRecapNotices(userId)).toEqual([expect.objectContaining({ entityId: '2026' })]);
  });

  it('sends a climber with no usual hour in the 19:00 to 22:00 UTC fallback', async () => {
    flagOn();
    // Imported ticks only: no time of day to trust.
    const userId = await climberWithYear(climber('imported'), DECEMBER, { sends: 60, origin: 'aurora_pull' });
    const { boss } = fakeBoss();

    expect(await readThenSend(boss)).toMatchObject({ read: { checked: 1 }, sent: { pushed: 0 } });
    expect(await yearRecapStanding(userId)).toMatchObject({ sends: 60, sendHourUtc: null });
    expect(await runYearRecapPushSweep(boss, new Date('2026-12-20T22:00:00Z'))).toMatchObject({ pushed: 0 });
    expect(await runYearRecapPushSweep(boss, new Date('2026-12-21T19:00:00Z'))).toMatchObject({ pushed: 1 });
  });

  it('names the year that just ended in January, and counts only that year', async () => {
    flagOn();
    const lastYear = await climberWithYear(climber('jan-2026'), JANUARY, { sends: 50 });
    const thisYear = await climberWithYear(climber('jan-2027'), JANUARY, { sends: 50, year: 2027 });

    expect((await readThenSend(fakeBoss().boss, JANUARY)).sent).toMatchObject({ pushed: 1 });
    expect(await yearRecapClaims(lastYear)).toEqual([{ recapYear: 2026 }]);
    expect(await yearRecapNotices(lastYear)).toEqual([expect.objectContaining({ entityId: '2026' })]);
    expect(await yearRecapClaims(thisYear)).toEqual([]);
  });

  it('reads no climber without a live phone, and reaches one whose phone comes back', async () => {
    flagOn();
    const skipped = await Promise.all(
      (['none', 'expired', 'inactive'] as const).map((phone) =>
        climberWithYear(climber(`phone-${phone}`), DECEMBER, { sends: 60, phone }),
      ),
    );
    const { boss, send } = fakeBoss();

    expect(await readThenSend(boss)).toMatchObject({ read: { checked: 0 }, sent: { pushed: 0 } });
    expect(send).not.toHaveBeenCalled();
    for (const userId of skipped) {
      expect(await yearRecapStanding(userId)).toBeNull();
    }
    await insertDevice(skipped[0], nextDay(DECEMBER, 30));
    expect((await readThenSend(boss, nextDay(DECEMBER))).sent).toMatchObject({ pushed: 1 });
  });

  it('rolls the claim back when the push cannot be queued, and the next run tries again', async () => {
    flagOn();
    const userId = await climberWithYear(climber('enqueue-fails'), DECEMBER, { sends: 60 });
    await runYearRecapPushSweep(fakeBoss().boss, DECEMBER);

    const failed = await runYearRecapPushSweep(fakeBoss(null).boss, later(DECEMBER, 10));
    expect(failed).toMatchObject({ pushed: 0, failures: 1 });
    expect(await yearRecapClaims(userId)).toEqual([]);
    expect(await yearRecapNotices(userId)).toEqual([]);
    expect(await runYearRecapPushSweep(fakeBoss().boss, later(DECEMBER, 20))).toMatchObject({ pushed: 1 });
  });

  it('caps a run, leaving the rest to the next run', async () => {
    flagOn();
    for (const name of ['s1', 's2', 's3']) {
      await climberWithYear(climber(`spread-${name}`), DECEMBER, { sends: 55 });
    }
    const { boss, send } = fakeBoss();
    await runYearRecapPushSweep(boss, DECEMBER, { pageSize: 2 });

    expect(await runYearRecapPushSweep(boss, later(DECEMBER, 10), { maxPushes: 2 })).toMatchObject({ pushed: 2 });
    expect(await runYearRecapPushSweep(boss, later(DECEMBER, 20), { maxPushes: 2 })).toMatchObject({ pushed: 1 });
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('reads a climber under the bar again only a day later, and recounts only after their logbook changed', async () => {
    flagOn();
    // 45 sends and 10 attempts: past the tick probe, so the year is counted.
    const userId = await climberWithYear(climber('grows'), DECEMBER, { sends: 45, attempts: 10 });
    const { boss } = fakeBoss();
    const sends = (from: number, updatedAt: Date) =>
      Array.from({ length: 5 }, (_, index) => ({
        climbUuid: climbUuid(from + index),
        climbedAt: new Date(Date.UTC(2026, 10, 1 + index, 18)),
        updatedAt,
      }));

    expect(await readThenSend(boss)).toMatchObject({ read: { checked: 1 }, sent: { checked: 0 } });
    expect(await yearRecapStanding(userId)).toMatchObject({ sends: 45 });
    // Written long before that read: not a change, so the next day only moves the read time.
    await insertTicks(userId, sends(45, new Date('2026-11-30T00:00:00Z')));
    expect(await runYearRecapPushSweep(boss, nextDay(DECEMBER))).toMatchObject({ checked: 1, pushed: 0 });
    expect(await yearRecapStanding(userId)).toMatchObject({ sends: 45, checkedAt: nextDay(DECEMBER) });
    // Written after it: the day after, the year is counted again and clears the bar.
    await insertTicks(userId, sends(50, later(nextDay(DECEMBER), 30)));
    expect(await runYearRecapPushSweep(boss, later(nextDay(DECEMBER), 60))).toMatchObject({ checked: 0 });
    expect(await runYearRecapPushSweep(boss, nextDay(DECEMBER, 2))).toMatchObject({ checked: 1 });
    expect(await yearRecapStanding(userId)).toMatchObject({ sends: 55, sendHourUtc: 18 });
    expect(await runYearRecapPushSweep(boss, later(nextDay(DECEMBER, 2), 10))).toMatchObject({ pushed: 1 });
  });

  it('keeps the push out of the notification feed', async () => {
    flagOn();
    const userId = await climberWithYear(climber('feed'), DECEMBER, { sends: 60 });
    await readThenSend();
    const listed = await db
      .select({ type: notifications.type, visible: notificationPrivacyCondition(userId) })
      .from(notifications)
      .where(eq(notifications.recipientId, userId));
    expect(listed).toEqual([{ type: 'year_recap_ready', visible: false }]);
  });
});

describe('the delivery of a queued push', () => {
  const deliveryStatus = async (id: string) =>
    (await db.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, id)))[0]?.status;

  it('waits out a flag outage, then sends the counts on the follow carrier', async () => {
    flagOn();
    const userId = await climberWithYear(climber('deliver'), DECEMBER, { sends: 60 });
    const { boss } = fakeBoss();
    await readThenSend(boss);
    const [notice] = await yearRecapNotices(userId);
    const [delivery] = await db
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.notificationUuid, notice.uuid));
    vi.useFakeTimers({ toFake: ['Date'], now: later(DECEMBER, 11) });
    try {
      // PostHog unreachable: the job fails for pg-boss to retry; the delivery stays pending.
      vi.stubEnv('FEATURE_FLAG_OVERRIDES', '');
      vi.stubEnv('POSTHOG_PROJECT_KEY', 'phc_test');
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          throw new Error('unreachable');
        }),
      );
      __resetYearRecapPushFlagForTests();
      await expect(deliverSprayNotification(boss, delivery.id)).rejects.toThrow('YEAR_RECAP_PUSH_FLAG_UNANSWERED');
      expect(await deliveryStatus(delivery.id)).toBe('pending');

      flagOn();
      const sentBodies: string[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn(async (_url: string, init: { body: string }) => {
          sentBodies.push(init.body);
          return new Response(JSON.stringify({ data: { status: 'ok', id: 'ticket-1' } }), { status: 200 });
        }),
      );
      await deliverSprayNotification(boss, delivery.id);
      expect(sentBodies).toHaveLength(1);
      expect(JSON.parse(sentBodies[0])).toMatchObject({
        title: 'Your 2026 on the wall is ready',
        body: '60 sends over 60 days, month by month.',
        data: { type: 'follow', userId: '', notificationType: 'year_recap_ready', recapYear: '2026' },
      });
      expect(await deliveryStatus(delivery.id)).toBe('receipt');
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});
