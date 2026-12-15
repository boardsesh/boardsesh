import { randomUUID } from 'node:crypto';
import { and, eq, gt } from 'drizzle-orm';
import type { PgBoss } from 'pg-boss';
import { YEAR_RECAP_PUSH_QUEUE } from '@boardsesh/db/job-queue-schema';
import { notificationDeliveries, notificationDevices, notifications, userYearRecapPushes } from '@boardsesh/db/schema';
import { db } from '../../db/client';
import { enqueueOn } from '../job-queue';
import { NOTIFICATION_PUSH_QUEUE, NOTIFICATION_PUSH_RETRIES } from '../notification-push-options';
import { logger } from '../../utils/logger';
import { yearClearsMinSends, yearRecapCandidatePage } from './activity';
import { isYearRecapPushEnabled } from './flag';
import { YEAR_RECAP_NOTIFICATION_TYPE } from './push';
import { YEAR_RECAP_PUSH_CRON, withinYearRecapSendHours, yearRecapPushMinSends, yearRecapPushYear } from './schedule';

/**
 * "Your {year} on the wall is ready": one push per climber and recap year, to
 * climbers whose year holds at least `yearRecapPushMinSends()` sends
 * (docs/product/year-recap-push.md). Built like the logbook arrival sweep
 * (services/logbook-import/arrival-sweep.ts): a pg-boss sweep, the shared push
 * delivery driver, and a once-only mark written in the same transaction as the
 * notification and its push jobs.
 *
 * A run does nothing outside December and January, outside the send hours, or
 * while the `year-recap-push` flag is off. Otherwise it walks climbers with a
 * live push token by user id (activity.ts), at most MAX_PUSHES_PER_RUN pushes
 * and RUN_BUDGET_MS of wall time, so the sends spread over the evening instead
 * of leaving in one burst. Where it stopped is kept for the next run on this
 * process; once the walk reaches the end, that process rests until the next
 * UTC day, when a climber who has since crossed the bar can be found. A
 * restart, or another replica, starts a fresh walk, which only rereads climbers
 * not claimed yet.
 */

/** Wall time a run may take, well inside the queue's 240-second expiry. */
const RUN_BUDGET_MS = 150_000;
/** Climbers claimed per run: at six runs an hour, 900 an hour at most. */
const MAX_PUSHES_PER_RUN = 150;
/** Climbers read per candidate page. */
const CANDIDATE_PAGE_SIZE = 50;

/** One walk over the climbers with a push token, for one recap year and one UTC day. */
export type YearRecapSweepPass = {
  year: number;
  /** `YYYY-MM-DD` in UTC: the next day starts a new walk. */
  day: string;
  /** The last climber this walk finished, in user id order. */
  afterUserId: string | null;
  complete: boolean;
};

export type YearRecapSweepResult = {
  /** Why the run read nothing, when it read nothing. */
  idle?: 'outside-window' | 'outside-hours' | 'flag-off' | 'pass-complete';
  /** Climbers this run looked at. */
  checked: number;
  pushed: number;
  failures: number;
  /** The walk as this run left it, for the next run. */
  pass?: YearRecapSweepPass;
};

export type YearRecapSweepOptions = {
  pass?: YearRecapSweepPass;
  minSends?: number;
  runBudgetMs?: number;
  maxPushes?: number;
  pageSize?: number;
};

/**
 * Claim the climber's year, then write the notification and one delivery per
 * live device and queue them, or nothing. No live device: nothing is claimed.
 * Already claimed (another run got there first): nothing is written. A failed
 * enqueue rolls the claim back, so a later walk tries again.
 */
export async function enqueueYearRecapPush(boss: PgBoss, userId: string, year: number, now: Date): Promise<boolean> {
  return db.transaction(async (transaction) => {
    const devices = await transaction
      .select()
      .from(notificationDevices)
      .where(
        and(
          eq(notificationDevices.userId, userId),
          eq(notificationDevices.active, true),
          gt(notificationDevices.expiresAt, now),
        ),
      );
    if (devices.length === 0) {
      return false;
    }
    const claimed = await transaction
      .insert(userYearRecapPushes)
      .values({ userId, recapYear: year, claimedAt: now })
      .onConflictDoNothing()
      .returning({ userId: userYearRecapPushes.userId });
    if (claimed.length === 0) {
      return false;
    }
    const notificationUuid = randomUUID();
    await transaction.insert(notifications).values({
      uuid: notificationUuid,
      recipientId: userId,
      type: YEAR_RECAP_NOTIFICATION_TYPE,
      entityId: String(year),
      createdAt: now,
    });
    for (const device of devices) {
      const deliveryId = randomUUID();
      await transaction.insert(notificationDeliveries).values({
        id: deliveryId,
        notificationUuid,
        installationId: device.installationId,
        recipientId: userId,
        token: device.token,
        locale: device.locale,
      });
      const jobId = await boss.send(
        NOTIFICATION_PUSH_QUEUE,
        { deliveryId },
        { ...NOTIFICATION_PUSH_RETRIES, db: enqueueOn(transaction) },
      );
      // Roll back the claim too, so a later walk tries again.
      if (!jobId) {
        throw new Error('PUSH_ENQUEUE_FAILED');
      }
    }
    return true;
  });
}

function passFor(year: number, day: string, previous: YearRecapSweepPass | undefined): YearRecapSweepPass {
  return previous && previous.year === year && previous.day === day
    ? { ...previous }
    : { year, day, afterUserId: null, complete: false };
}

export async function runYearRecapPushSweep(
  boss: PgBoss,
  now: Date = new Date(),
  {
    pass: previousPass,
    minSends = yearRecapPushMinSends(),
    runBudgetMs = RUN_BUDGET_MS,
    maxPushes = MAX_PUSHES_PER_RUN,
    pageSize = CANDIDATE_PAGE_SIZE,
  }: YearRecapSweepOptions = {},
): Promise<YearRecapSweepResult> {
  const result: YearRecapSweepResult = { checked: 0, pushed: 0, failures: 0 };
  const year = yearRecapPushYear(now);
  if (year === null) {
    return { ...result, idle: 'outside-window' };
  }
  if (!withinYearRecapSendHours(now)) {
    return { ...result, idle: 'outside-hours', pass: previousPass };
  }
  if (!(await isYearRecapPushEnabled())) {
    return { ...result, idle: 'flag-off', pass: previousPass };
  }
  const pass = passFor(year, now.toISOString().slice(0, 10), previousPass);
  if (pass.complete) {
    return { ...result, idle: 'pass-complete', pass };
  }
  const startedAt = performance.now();
  for (;;) {
    const page = await yearRecapCandidatePage(year, now, pass.afterUserId, pageSize);
    for (const userId of page) {
      if (result.pushed >= maxPushes || performance.now() - startedAt >= runBudgetMs) {
        return { ...result, pass };
      }
      result.checked += 1;
      try {
        if (
          (await yearClearsMinSends(userId, year, minSends)) &&
          (await enqueueYearRecapPush(boss, userId, year, now))
        ) {
          result.pushed += 1;
        }
      } catch (error) {
        result.failures += 1;
        logger.error('[YearRecapPush] Could not queue a year recap push', {
          errorName: error instanceof Error ? error.name : 'unknown',
        });
      }
      pass.afterUserId = userId;
    }
    if (page.length < pageSize) {
      return { ...result, pass: { ...pass, complete: true } };
    }
  }
}

export async function startYearRecapPushSweep(boss: PgBoss): Promise<void> {
  await boss.schedule(YEAR_RECAP_PUSH_QUEUE, YEAR_RECAP_PUSH_CRON, null, { tz: 'UTC' });
  // This process's walk. The queue runs one job at a time across replicas.
  let pass: YearRecapSweepPass | undefined;
  await boss.work(YEAR_RECAP_PUSH_QUEUE, async () => {
    const { pass: leftAt, idle, ...counts } = await runYearRecapPushSweep(boss, new Date(), { pass });
    pass = leftAt;
    if (!idle) {
      logger.info('[YearRecapPush] Sweep', { ...counts, walkComplete: leftAt?.complete === true });
    }
  });
}
