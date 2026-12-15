import { randomUUID } from 'node:crypto';
import { and, eq, gt, gte, isNull } from 'drizzle-orm';
import type { PgBoss } from 'pg-boss';
import { YEAR_RECAP_PUSH_QUEUE } from '@boardsesh/db/job-queue-schema';
import { notificationDeliveries, notificationDevices, notifications, userYearRecapPushes } from '@boardsesh/db/schema';
import { db } from '../../db/client';
import { enqueueOn } from '../job-queue';
import { NOTIFICATION_PUSH_QUEUE, NOTIFICATION_PUSH_RETRIES } from '../notification-push-options';
import { logger } from '../../utils/logger';
import { isYearRecapPushEnabled } from './flag';
import { YEAR_RECAP_NOTIFICATION_TYPE } from './push';
import { YEAR_RECAP_PUSH_CRON, yearRecapPushMinSends, yearRecapPushYear } from './schedule';
import { checkYearRecapClimber, dueYearRecapClimbers, yearRecapClimbersToCheck } from './standing';

/**
 * "Your {year} on the wall is ready": one push per climber and recap year, to
 * climbers whose year holds at least `yearRecapPushMinSends()` sends, at the
 * UTC hour they usually log at (docs/product/year-recap-push.md). Built like
 * the logbook arrival sweep (services/logbook-import/arrival-sweep.ts): a
 * pg-boss sweep, the shared push delivery driver, and a once-only claim written
 * in the same transaction as the notification and its push jobs.
 *
 * A run does nothing outside December and January or while the
 * `year-recap-push` flag is off. Otherwise it does two things, inside
 * RUN_BUDGET_MS of wall time:
 *
 * 1. Send: climbers read over the bar whose hour is now (standing.ts), at most
 *    MAX_PUSHES_PER_RUN.
 * 2. Read: climbers with a live push token whose year was never read, or was
 *    read under the bar a day ago or more and whose logbook changed since. What
 *    the read finds is kept in `user_year_recap_pushes`, so nothing depends on
 *    which replica runs the job, and nobody is read every run.
 */

/** Wall time a run may take, well inside the queue's 240-second expiry. */
const RUN_BUDGET_MS = 150_000;
/** Climbers claimed per run: at six runs an hour, 900 an hour at most. */
const MAX_PUSHES_PER_RUN = 150;
/** Climbers read per candidate page. */
const CANDIDATE_PAGE_SIZE = 50;

export type YearRecapSweepResult = {
  /** Why the run read nothing, when it read nothing. */
  idle?: 'outside-window' | 'flag-off';
  /** Climbers whose year this run read. */
  checked: number;
  pushed: number;
  failures: number;
};

export type YearRecapSweepOptions = {
  minSends?: number;
  runBudgetMs?: number;
  maxPushes?: number;
  pageSize?: number;
};

/**
 * Claim the climber's year, then write the notification and one delivery per
 * live device and queue them, or nothing. The claim is a conditional update of
 * the climber's read row: still unclaimed and still over `minSends`. No live
 * device: nothing is claimed. Already claimed (another run got there first):
 * nothing is written. A failed enqueue rolls the claim back, so a later run
 * tries again.
 */
export async function enqueueYearRecapPush(
  boss: PgBoss,
  userId: string,
  year: number,
  now: Date,
  minSends: number = yearRecapPushMinSends(),
): Promise<boolean> {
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
      .update(userYearRecapPushes)
      .set({ claimedAt: now })
      .where(
        and(
          eq(userYearRecapPushes.userId, userId),
          eq(userYearRecapPushes.recapYear, year),
          isNull(userYearRecapPushes.claimedAt),
          gte(userYearRecapPushes.sends, minSends),
        ),
      )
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
      // Roll back the claim too, so a later run tries again.
      if (!jobId) {
        throw new Error('PUSH_ENQUEUE_FAILED');
      }
    }
    return true;
  });
}

function logFailure(message: string, error: unknown): void {
  logger.error(`[YearRecapPush] ${message}`, { errorName: error instanceof Error ? error.name : 'unknown' });
}

export async function runYearRecapPushSweep(
  boss: PgBoss,
  now: Date = new Date(),
  {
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
  if (!(await isYearRecapPushEnabled())) {
    return { ...result, idle: 'flag-off' };
  }
  const startedAt = performance.now();
  const overBudget = () => performance.now() - startedAt >= runBudgetMs;

  for (const userId of await dueYearRecapClimbers(year, now, minSends, maxPushes)) {
    if (overBudget()) {
      return result;
    }
    try {
      if (await enqueueYearRecapPush(boss, userId, year, now, minSends)) {
        result.pushed += 1;
      }
    } catch (error) {
      result.failures += 1;
      logFailure('Could not queue a year recap push', error);
    }
  }

  let afterUserId: string | null = null;
  for (;;) {
    const page = await yearRecapClimbersToCheck(year, now, minSends, afterUserId, pageSize);
    for (const candidate of page) {
      if (overBudget()) {
        return result;
      }
      result.checked += 1;
      try {
        await checkYearRecapClimber(candidate, year, now, minSends);
      } catch (error) {
        result.failures += 1;
        logFailure("Could not read a climber's year", error);
      }
      afterUserId = candidate.userId;
    }
    if (page.length < pageSize) {
      return result;
    }
  }
}

export async function startYearRecapPushSweep(boss: PgBoss): Promise<void> {
  await boss.schedule(YEAR_RECAP_PUSH_QUEUE, YEAR_RECAP_PUSH_CRON, null, { tz: 'UTC' });
  await boss.work(YEAR_RECAP_PUSH_QUEUE, async () => {
    const { idle, ...counts } = await runYearRecapPushSweep(boss, new Date());
    if (!idle && counts.checked + counts.pushed + counts.failures > 0) {
      logger.info('[YearRecapPush] Sweep', counts);
    }
  });
}
