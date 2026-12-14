import { randomUUID } from 'node:crypto';
import { and, desc, eq, gt, gte, inArray, isNotNull, isNull, max, notExists, sql, type SQLWrapper } from 'drizzle-orm';
import type { PgBoss } from 'pg-boss';
import { AURORA_BOARDS } from '@boardsesh/shared-schema';
import { formatBoardDisplayName } from '@boardsesh/board-config';
import { LOGBOOK_ARRIVAL_SWEEP_QUEUE } from '@boardsesh/db/job-queue-schema';
import {
  auroraCredentials,
  moonboardImportJobs,
  notificationDeliveries,
  notificationDevices,
  notifications,
  userLogbookImports,
} from '@boardsesh/db/schema';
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
import { isImportableBoardType, logbookImportOnboardingFlag } from './brands';
import { readImportedTickTotals } from './status';

/**
 * "Your {Brand} logbook is in": one push per climber and board brand, the first
 * time an import of that brand finishes with ticks in it
 * (docs/product/logbook-import-onboarding.md).
 *
 * A sweep rather than a hook in each import, because the MoonBoard import
 * finishes outside this service. Every five minutes it looks at what finished
 * recently: MoonBoard requests completed in the last FRESH_WINDOW, and Aurora
 * and Kilter links made in the last LINK_WINDOW that have synced once. A brand
 * qualifies when its first imported tick landed inside LINK_WINDOW (so a
 * relink of a logbook imported months ago stays quiet) and the climber has the
 * app's `logbook-import-onboarding` flag. A logbook with no sends (attempts
 * only) gets no push: the copy counts sends. File imports are left out: the
 * climber watched those finish in the app.
 *
 * The push rides the shared notification delivery driver. The notification
 * row exists for the delivery table's foreign key; the feed never lists it.
 * `user_logbook_imports.arrival_notified_at` is the once-only mark, written in
 * the same transaction as the notification, so a replayed run sends nothing.
 */

export const LOGBOOK_ARRIVAL_SWEEP_CRON = '*/5 * * * *';
const FRESH_WINDOW_MS = 2 * 24 * 60 * 60 * 1000;
const LINK_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const CANDIDATES_PER_RUN = 100;
/**
 * Time a run may spend waiting on PostHog. A flag answer is cached for 60 s
 * and a miss can take 1.5 s, so 100 misses could outlast the queue's
 * 240-second expiry. Once the budget is spent the run stops; the candidates
 * left over are still candidates, read newest first, on the next run.
 */
const FLAG_CHECK_BUDGET_MS = 60_000;
export const LOGBOOK_ARRIVED_NOTIFICATION_TYPE = 'logbook_import_arrived' as const;

type Candidate = { userId: string; boardType: string };

const notYetNotified = (userId: SQLWrapper, boardType: SQLWrapper) =>
  notExists(
    db
      .select({ one: sql`1` })
      .from(userLogbookImports)
      .where(
        and(
          eq(userLogbookImports.userId, userId),
          eq(userLogbookImports.boardType, boardType),
          isNotNull(userLogbookImports.arrivalNotifiedAt),
        ),
      ),
  );

/**
 * Brands that may have just arrived. Both tables are small; the windows keep
 * the scan short. Newest first: a candidate skipped for now (flag off, no sends
 * yet) stays a candidate until its window closes, so without an order a full
 * page of those could crowd out every arrival behind it.
 */
export async function findArrivalCandidates(now: Date): Promise<Candidate[]> {
  const fresh = new Date(now.getTime() - FRESH_WINDOW_MS);
  const linkWindow = new Date(now.getTime() - LINK_WINDOW_MS);
  const [moonBoard, linked] = await Promise.all([
    db
      .select({ userId: moonboardImportJobs.userId })
      .from(moonboardImportJobs)
      .where(
        and(
          eq(moonboardImportJobs.status, 'complete'),
          gte(moonboardImportJobs.completedAt, fresh),
          notYetNotified(moonboardImportJobs.userId, sql`'moonboard'`),
        ),
      )
      .groupBy(moonboardImportJobs.userId)
      .orderBy(desc(max(moonboardImportJobs.completedAt)))
      .limit(CANDIDATES_PER_RUN),
    db
      .select({ userId: auroraCredentials.userId, boardType: auroraCredentials.boardType })
      .from(auroraCredentials)
      .where(
        and(
          inArray(auroraCredentials.boardType, [...AURORA_BOARDS]),
          gte(auroraCredentials.createdAt, linkWindow),
          isNotNull(auroraCredentials.lastSyncAt),
          notYetNotified(auroraCredentials.userId, auroraCredentials.boardType),
        ),
      )
      .orderBy(desc(auroraCredentials.createdAt))
      .limit(CANDIDATES_PER_RUN),
  ]);
  return [...moonBoard.map(({ userId }) => ({ userId, boardType: 'moonboard' })), ...linked];
}

/** Write the once-only mark, the notification and one delivery per device, or nothing. */
async function enqueueArrivalPush(boss: PgBoss, candidate: Candidate, now: Date): Promise<boolean> {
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
  candidates: number;
  pushed: number;
  failures: number;
  /** Candidates left for the next run once the flag-check budget ran out. */
  deferred: number;
};

export type LogbookArrivalSweepOptions = { flagCheckBudgetMs?: number };

export async function runLogbookArrivalSweep(
  boss: PgBoss,
  now: Date = new Date(),
  { flagCheckBudgetMs = FLAG_CHECK_BUDGET_MS }: LogbookArrivalSweepOptions = {},
): Promise<LogbookArrivalSweepResult> {
  const candidates = await findArrivalCandidates(now);
  const result: LogbookArrivalSweepResult = { candidates: candidates.length, pushed: 0, failures: 0, deferred: 0 };
  let flagCheckMs = 0;
  for (const [index, candidate] of candidates.entries()) {
    try {
      const totals = (await readImportedTickTotals(candidate.userId, candidate.boardType)).get(candidate.boardType);
      const firstImportedMs = totals?.firstImportedAt ? Date.parse(totals.firstImportedAt) : Number.NaN;
      const firstArrival = candidate.boardType === 'moonboard' || now.getTime() - firstImportedMs <= LINK_WINDOW_MS;
      if (!totals || totals.sendsAdded === 0 || !firstArrival) {
        continue;
      }
      // Asked last, only for a push that is otherwise due: it is the only step
      // that leaves the database.
      if (flagCheckMs >= flagCheckBudgetMs) {
        result.deferred = candidates.length - index;
        break;
      }
      const askedAt = performance.now();
      const enabled = await logbookImportOnboardingFlag.isEnabledFor(candidate.userId);
      flagCheckMs += performance.now() - askedAt;
      if (!enabled) {
        continue;
      }
      if (await enqueueArrivalPush(boss, candidate, now)) {
        result.pushed += 1;
      }
    } catch (error) {
      result.failures += 1;
      logger.error('[LogbookArrival] Could not queue an arrival push', {
        boardType: candidate.boardType,
        errorName: error instanceof Error ? error.name : 'unknown',
      });
    }
  }
  return result;
}

export async function startLogbookArrivalSweep(boss: PgBoss): Promise<void> {
  await boss.schedule(LOGBOOK_ARRIVAL_SWEEP_QUEUE, LOGBOOK_ARRIVAL_SWEEP_CRON, null, { tz: 'UTC' });
  await boss.work(LOGBOOK_ARRIVAL_SWEEP_QUEUE, async () => {
    const result = await runLogbookArrivalSweep(boss);
    if (result.pushed + result.failures + result.deferred > 0) {
      logger.info('[LogbookArrival] Sweep', result);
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
