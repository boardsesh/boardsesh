import { randomUUID } from 'node:crypto';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import type { PgBoss } from 'pg-boss';
import { formatBoardDisplayName } from '@boardsesh/board-config';
import { recordFirstImportedTick } from '@boardsesh/db/queries';
import { LOGBOOK_ARRIVAL_SWEEP_QUEUE } from '@boardsesh/db/job-queue-schema';
import { notificationDeliveries, notificationDevices, notifications, userLogbookImports } from '@boardsesh/db/schema';
import english from '@boardsesh/i18n/locales/en-US/notifications.json';
import spanish from '@boardsesh/i18n/locales/es/notifications.json';
import french from '@boardsesh/i18n/locales/fr/notifications.json';
import german from '@boardsesh/i18n/locales/de/notifications.json';
import italian from '@boardsesh/i18n/locales/it/notifications.json';
import chinese from '@boardsesh/i18n/locales/zh-CN/notifications.json';
import { db } from '../../db/client';
import { enqueueOn } from '../job-queue';
import { NOTIFICATION_PUSH_QUEUE, NOTIFICATION_PUSH_RETRIES } from '../notification-push-options';
import { logger } from '../../utils/logger';
import {
  LINK_WINDOW_MS,
  arrivalCandidates,
  countArrivalCandidatesAfter,
  type ArrivalCandidate,
  type ArrivalSweepCursor,
} from './arrival-candidates';
import { isImportableBoardType, logbookImportOnboardingFlag } from './brands';
import { readImportedTickTotals } from './status';

/**
 * "Your {Brand} logbook is in": one push per climber and board brand, the first
 * time an import of that brand finishes with ticks in it
 * (docs/product/logbook-import-onboarding.md).
 *
 * A sweep rather than a hook in each import, because the MoonBoard import
 * finishes outside this service. Every five minutes it walks what finished
 * recently (arrival-candidates.ts). A brand qualifies when its first imported
 * tick landed inside LINK_WINDOW (so a relink of a logbook imported months ago
 * stays quiet) and the climber has the app's `logbook-import-onboarding` flag.
 * A logbook with no sends (attempts only) gets no push: the copy counts sends.
 * File imports are left out: the climber watched those finish in the app.
 *
 * The push rides the shared notification delivery driver. The notification
 * row exists for the delivery table's foreign key; the feed never lists it.
 * `user_logbook_imports.arrival_notified_at` is the once-only mark, written in
 * the same transaction as the notification, so a replayed run sends nothing.
 */

export const LOGBOOK_ARRIVAL_SWEEP_CRON = '*/5 * * * *';
/**
 * Time a run may spend waiting on PostHog. A flag answer is cached for 60 s
 * and a miss can take 1.5 s, so a long run of misses could outlast the queue's
 * 240-second expiry. Once the budget is spent the run stops, and the next one
 * resumes after the last candidate this one finished.
 */
const FLAG_CHECK_BUDGET_MS = 60_000;
/**
 * Wall time a run may take in all, flag checks included: well inside the
 * queue's 240-second expiry, with room for the last candidate in flight.
 */
const RUN_BUDGET_MS = 150_000;
export const LOGBOOK_ARRIVED_NOTIFICATION_TYPE = 'logbook_import_arrived' as const;

/** Write the once-only mark, the notification and one delivery per device, or nothing. */
async function enqueueArrivalPush(boss: PgBoss, candidate: ArrivalCandidate, now: Date): Promise<boolean> {
  return db.transaction(async (transaction) => {
    const marked = await transaction
      .insert(userLogbookImports)
      .values({ userId: candidate.userId, boardType: candidate.boardType, arrivalNotifiedAt: now })
      .onConflictDoUpdate({
        target: [userLogbookImports.userId, userLogbookImports.boardType],
        set: { arrivalNotifiedAt: now, updatedAt: sql`now()` },
        setWhere: isNull(userLogbookImports.arrivalNotifiedAt),
      })
      .returning({ userId: userLogbookImports.userId });
    if (marked.length === 0) {
      return false;
    }
    const notificationUuid = randomUUID();
    await transaction.insert(notifications).values({
      uuid: notificationUuid,
      recipientId: candidate.userId,
      type: LOGBOOK_ARRIVED_NOTIFICATION_TYPE,
      entityId: candidate.boardType,
      createdAt: now,
    });
    const devices = await transaction
      .select()
      .from(notificationDevices)
      .where(
        and(
          eq(notificationDevices.userId, candidate.userId),
          eq(notificationDevices.active, true),
          gt(notificationDevices.expiresAt, now),
        ),
      );
    for (const device of devices) {
      const deliveryId = randomUUID();
      await transaction.insert(notificationDeliveries).values({
        id: deliveryId,
        notificationUuid,
        installationId: device.installationId,
        recipientId: candidate.userId,
        token: device.token,
        locale: device.locale,
      });
      const jobId = await boss.send(
        NOTIFICATION_PUSH_QUEUE,
        { deliveryId },
        { ...NOTIFICATION_PUSH_RETRIES, db: enqueueOn(transaction) },
      );
      // Roll back the mark too, so the next run tries again.
      if (!jobId) {
        throw new Error('PUSH_ENQUEUE_FAILED');
      }
    }
    return true;
  });
}

export type LogbookArrivalSweepResult = {
  /** Candidates this run reached, the one it stopped at included. */
  candidates: number;
  pushed: number;
  failures: number;
  /** Candidates left for the next run once a budget ran out. */
  deferred: number;
  /** The last candidate finished before a budget ran out; absent when the run walked the whole window. */
  resumeAfter?: ArrivalSweepCursor;
};

export type LogbookArrivalSweepOptions = {
  flagCheckBudgetMs?: number;
  runBudgetMs?: number;
  /** Start after this candidate instead of the newest: where the previous run stopped. */
  resumeAfter?: ArrivalSweepCursor;
};

type FlagChecks = { spentMs: number; budgetMs: number };

/** Look at one candidate: push it, skip it for now, or stop the run before asking PostHog. */
async function examineCandidate(
  boss: PgBoss,
  candidate: ArrivalCandidate,
  now: Date,
  flagChecks: FlagChecks,
): Promise<'pushed' | 'skipped' | 'stop'> {
  // Freeze the arrival time before reading it, so no later sync can re-date it.
  // A relinked logbook that first arrived long ago stops here, before the tick aggregate.
  const firstImportedAt = await recordFirstImportedTick(db, candidate.userId, candidate.boardType);
  const isMoonBoard = candidate.boardType === 'moonboard';
  if (!isMoonBoard && firstImportedAt && now.getTime() - firstImportedAt.getTime() > LINK_WINDOW_MS) {
    return 'skipped';
  }
  const totals = (await readImportedTickTotals(candidate.userId, candidate.boardType)).get(candidate.boardType);
  const firstImportedMs = totals?.firstImportedAt ? Date.parse(totals.firstImportedAt) : Number.NaN;
  const firstArrival = isMoonBoard || now.getTime() - firstImportedMs <= LINK_WINDOW_MS;
  if (!totals || totals.sendsAdded === 0 || !firstArrival) {
    return 'skipped';
  }
  // Asked last, only for a push that is otherwise due: it is the only step
  // that leaves the database.
  if (flagChecks.spentMs >= flagChecks.budgetMs) {
    return 'stop';
  }
  const askedAt = performance.now();
  const enabled = await logbookImportOnboardingFlag.isEnabledFor(candidate.userId);
  flagChecks.spentMs += performance.now() - askedAt;
  if (!enabled) {
    return 'skipped';
  }
  return (await enqueueArrivalPush(boss, candidate, now)) ? 'pushed' : 'skipped';
}

export async function runLogbookArrivalSweep(
  boss: PgBoss,
  now: Date = new Date(),
  {
    flagCheckBudgetMs = FLAG_CHECK_BUDGET_MS,
    runBudgetMs = RUN_BUDGET_MS,
    resumeAfter,
  }: LogbookArrivalSweepOptions = {},
): Promise<LogbookArrivalSweepResult> {
  const startedAt = performance.now();
  const result: LogbookArrivalSweepResult = { candidates: 0, pushed: 0, failures: 0, deferred: 0 };
  const flagChecks: FlagChecks = { spentMs: 0, budgetMs: flagCheckBudgetMs };
  let finished = resumeAfter;
  for await (const { candidate, cursor } of arrivalCandidates(now, resumeAfter)) {
    result.candidates += 1;
    let outcome: 'pushed' | 'skipped' | 'stop' | 'failed' = 'stop';
    if (performance.now() - startedAt < runBudgetMs) {
      try {
        outcome = await examineCandidate(boss, candidate, now, flagChecks);
      } catch (error) {
        outcome = 'failed';
        logger.error('[LogbookArrival] Could not queue an arrival push', {
          boardType: candidate.boardType,
          errorName: error instanceof Error ? error.name : 'unknown',
        });
      }
    }
    if (outcome === 'stop') {
      result.deferred = await countArrivalCandidatesAfter(now, finished);
      result.resumeAfter = finished;
      break;
    }
    if (outcome === 'pushed') {
      result.pushed += 1;
    } else if (outcome === 'failed') {
      result.failures += 1;
    }
    finished = cursor;
  }
  return result;
}

export async function startLogbookArrivalSweep(boss: PgBoss): Promise<void> {
  await boss.schedule(LOGBOOK_ARRIVAL_SWEEP_QUEUE, LOGBOOK_ARRIVAL_SWEEP_CRON, null, { tz: 'UTC' });
  // Where this process's last run stopped early. The queue runs one job at a
  // time, so a run that stops resumes on the next run this process takes; a
  // restart or another replica starts from the newest, which is only slower.
  let resumeAfter: ArrivalSweepCursor | undefined;
  await boss.work(LOGBOOK_ARRIVAL_SWEEP_QUEUE, async () => {
    const { resumeAfter: stoppedAt, ...counts } = await runLogbookArrivalSweep(boss, new Date(), { resumeAfter });
    resumeAfter = stoppedAt;
    if (counts.pushed + counts.failures + counts.deferred > 0) {
      logger.info('[LogbookArrival] Sweep', counts);
    }
  });
}

const catalogs: Record<string, typeof english> = {
  'en-US': english,
  es: spanish,
  fr: french,
  de: german,
  it: italian,
  'zh-CN': chinese,
};

// i18n-keep notifications.push.logbookArrivedTitle
// i18n-keep notifications.push.logbookArrivedBody_one
// i18n-keep notifications.push.logbookArrivedBody_other
export function logbookArrivalPushCopy(locale: string, boardType: string, sends: number) {
  const { push } = catalogs[locale] ?? english;
  const brand = formatBoardDisplayName(boardType);
  const body = sends === 1 ? push.logbookArrivedBody_one : push.logbookArrivedBody_other;
  return {
    title: push.logbookArrivedTitle.replaceAll('{{brand}}', () => brand),
    body: body.replaceAll('{{count}}', () => String(sends)),
  };
}

/**
 * The push for one queued arrival delivery, checked again before every
 * attempt: still this climber's, still a brand with imported sends. The sends
 * are counted at send time, so the number is the one the replay will show.
 */
export async function logbookArrivalPushTarget(
  notificationUuid: string,
  recipientId: string,
  locale: string,
  executor: Pick<typeof db, 'select'> = db,
) {
  const [notice] = await executor
    .select({ recipientId: notifications.recipientId, boardType: notifications.entityId })
    .from(notifications)
    .where(and(eq(notifications.uuid, notificationUuid), eq(notifications.type, LOGBOOK_ARRIVED_NOTIFICATION_TYPE)))
    .limit(1);
  if (!notice || notice.recipientId !== recipientId || !isImportableBoardType(notice.boardType)) {
    return null;
  }
  const totals = (await readImportedTickTotals(recipientId, notice.boardType)).get(notice.boardType);
  if (!totals || totals.sendsAdded === 0) {
    return null;
  }
  return {
    copy: logbookArrivalPushCopy(locale, notice.boardType, totals.sendsAdded),
    data: {
      type: LOGBOOK_ARRIVED_NOTIFICATION_TYPE,
      notificationUuid,
      boardType: notice.boardType,
      url: `com.boardsesh.app://logbook-arrival?board=${encodeURIComponent(notice.boardType)}`,
    },
  };
}
