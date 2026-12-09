import type { PgBoss } from 'pg-boss';
import { PARTNER_CONNECTION_NOTICES_QUEUE } from '@boardsesh/db/job-queue-schema';
import { and, asc, count, eq, gte, isNull, lt, lte, min, or, sql } from 'drizzle-orm';
import {
  oauthClient,
  partnerConnectionNotices,
  PARTNER_CONNECTION_NOTICE_MAX_ATTEMPTS,
  users,
} from '@boardsesh/db/schema/auth';
import { db, type Database } from '../db/client';
import { sendPartnerConnectionEmail } from '../email/partner-developer-email';
import { deliverableEmailSchema } from '../email/email-service';
import { logger } from '../utils/logger';

const CLAIM_LIFETIME_MS = 5 * 60 * 1000;
/**
 * Notices sent per one-minute run. Unchanged at ten: the repo documents no
 * sending limit for the mail account, which password and sign-in mail share.
 * The order below, not the rate, keeps one app's backlog from delaying another
 * climber's notice.
 */
export const PARTNER_CONNECTION_NOTICES_PER_RUN = 10;
const BATCH_SIZE = PARTNER_CONNECTION_NOTICES_PER_RUN;
/**
 * One send's own deadline is 20 seconds (`sendBoundedCncNotification`). A
 * notice starts sending only while its claim has at least this long left, so
 * a slow run can never send a notice whose claim already expired and was
 * claimed again: no notice goes out twice.
 */
const CLAIM_MARGIN_MS = 60_000;
const PRUNE_BATCH_SIZE = 1000;

interface NoticeKey {
  connectionId: string;
  generation: number;
}
type NoticeTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];
export const PARTNER_CONNECTION_NOTICE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
type NoticeSender = typeof sendPartnerConnectionEmail;

/** Keep pending mail durable; age out only delivered notices and exhausted retries. */
export async function prunePartnerConnectionNotices(database: Database = db, now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - PARTNER_CONNECTION_NOTICE_RETENTION_MS);
  return database.transaction(async (transaction) => {
    const settled = await transaction
      .select({ connectionId: partnerConnectionNotices.connectionId, generation: partnerConnectionNotices.generation })
      .from(partnerConnectionNotices)
      .where(
        or(
          lt(partnerConnectionNotices.deliveredAt, cutoff),
          and(
            isNull(partnerConnectionNotices.deliveredAt),
            gte(partnerConnectionNotices.attempts, PARTNER_CONNECTION_NOTICE_MAX_ATTEMPTS),
            lt(partnerConnectionNotices.nextAttemptAt, cutoff),
          ),
        ),
      )
      .orderBy(asc(partnerConnectionNotices.createdAt), asc(partnerConnectionNotices.connectionId))
      .limit(PRUNE_BATCH_SIZE)
      .for('update', { skipLocked: true });
    if (settled.length === 0) {
      return 0;
    }
    await transaction
      .delete(partnerConnectionNotices)
      .where(
        or(
          ...settled.map((notice) =>
            and(
              eq(partnerConnectionNotices.connectionId, notice.connectionId),
              eq(partnerConnectionNotices.generation, notice.generation),
            ),
          ),
        ),
      );
    return settled.length;
  });
}

/**
 * Which due notices this run sends: each climber's oldest due notice only,
 * then those taken round-robin by app, oldest first within each. A backlog
 * from one app, or one climber connecting many apps, waits behind everyone
 * else's first notice instead of delaying another climber's security email.
 * Window functions: Drizzle has no builder for them.
 */
async function chooseDueNotices(transaction: NoticeTransaction, now: Date): Promise<NoticeKey[]> {
  const due = and(
    isNull(partnerConnectionNotices.deliveredAt),
    lt(partnerConnectionNotices.attempts, PARTNER_CONNECTION_NOTICE_MAX_ATTEMPTS),
    lte(partnerConnectionNotices.nextAttemptAt, now),
  );
  const perClimber = transaction
    .select({
      connectionId: partnerConnectionNotices.connectionId,
      generation: partnerConnectionNotices.generation,
      clientId: partnerConnectionNotices.clientId,
      nextAttemptAt: partnerConnectionNotices.nextAttemptAt,
      climberTurn:
        sql<number>`row_number() over (partition by ${partnerConnectionNotices.userId} order by ${partnerConnectionNotices.nextAttemptAt}, ${partnerConnectionNotices.connectionId}, ${partnerConnectionNotices.generation})`
          .mapWith(Number)
          .as('climber_turn'),
    })
    .from(partnerConnectionNotices)
    .where(due)
    .as('per_climber');
  const perApp = transaction
    .select({
      connectionId: perClimber.connectionId,
      generation: perClimber.generation,
      nextAttemptAt: perClimber.nextAttemptAt,
      appTurn:
        sql<number>`row_number() over (partition by ${perClimber.clientId} order by ${perClimber.nextAttemptAt}, ${perClimber.connectionId})`
          .mapWith(Number)
          .as('app_turn'),
    })
    .from(perClimber)
    .where(eq(perClimber.climberTurn, 1))
    .as('per_app');
  return transaction
    .select({ connectionId: perApp.connectionId, generation: perApp.generation })
    .from(perApp)
    .orderBy(asc(perApp.appTurn), asc(perApp.nextAttemptAt), asc(perApp.connectionId))
    .limit(BATCH_SIZE);
}

/** SMTP runs outside a database transaction; a crash after sending can produce a harmless duplicate. */
export async function runPartnerConnectionNotices(send: NoticeSender = sendPartnerConnectionEmail): Promise<void> {
  await prunePartnerConnectionNotices();
  const notices = await db.transaction(async (transaction) => {
    const now = new Date();
    const chosen = await chooseDueNotices(transaction, now);
    if (chosen.length === 0) {
      return [];
    }
    const locked = await transaction
      .select()
      .from(partnerConnectionNotices)
      .where(
        and(
          isNull(partnerConnectionNotices.deliveredAt),
          lt(partnerConnectionNotices.attempts, PARTNER_CONNECTION_NOTICE_MAX_ATTEMPTS),
          lte(partnerConnectionNotices.nextAttemptAt, now),
          or(
            ...chosen.map((notice) =>
              and(
                eq(partnerConnectionNotices.connectionId, notice.connectionId),
                eq(partnerConnectionNotices.generation, notice.generation),
              ),
            ),
          ),
        ),
      )
      .for('update', { skipLocked: true });
    const order = new Map(chosen.map((notice, index) => [`${notice.connectionId}\u0000${notice.generation}`, index]));
    const selected = locked.sort(
      (left, right) =>
        (order.get(`${left.connectionId}\u0000${left.generation}`) ?? 0) -
        (order.get(`${right.connectionId}\u0000${right.generation}`) ?? 0),
    );
    const claimUntil = new Date(Date.now() + CLAIM_LIFETIME_MS);
    for (const notice of selected) {
      await transaction
        .update(partnerConnectionNotices)
        .set({ nextAttemptAt: claimUntil })
        .where(
          and(
            eq(partnerConnectionNotices.connectionId, notice.connectionId),
            eq(partnerConnectionNotices.generation, notice.generation),
          ),
        );
    }
    return selected.map((notice) => ({ ...notice, nextAttemptAt: claimUntil }));
  });
  for (const notice of notices) {
    // Left claimed: once the claim expires the next run takes it, and it was never sent twice.
    if (Date.now() + CLAIM_MARGIN_MS > notice.nextAttemptAt.getTime()) {
      break;
    }
    const identity = and(
      eq(partnerConnectionNotices.connectionId, notice.connectionId),
      eq(partnerConnectionNotices.generation, notice.generation),
      eq(partnerConnectionNotices.nextAttemptAt, notice.nextAttemptAt),
      isNull(partnerConnectionNotices.deliveredAt),
    );
    const [account] = await db.select({ email: users.email }).from(users).where(eq(users.id, notice.userId));
    const [app] = await db
      .select({ name: oauthClient.name })
      .from(oauthClient)
      .where(eq(oauthClient.clientId, notice.clientId));
    if (!account || !app || !deliverableEmailSchema.safeParse(account.email).success) {
      await db.update(partnerConnectionNotices).set({ deliveredAt: new Date() }).where(identity);
      continue;
    }
    try {
      await send(account.email, app.name ?? 'An app');
    } catch (error) {
      // Count and error name only; SMTP errors may contain addresses or credentials.
      const willRetry = notice.attempts + 1 < PARTNER_CONNECTION_NOTICE_MAX_ATTEMPTS;
      logger.warn('[PartnerConnectionNotice] Delivery failed', {
        attempt: notice.attempts + 1,
        willRetry,
        errorName: error instanceof Error ? error.name : 'unknown',
      });
      if (!willRetry) {
        reportGivenUpNotice();
      }
      const delayMs = Math.min(24 * 60 * 60 * 1000, 60_000 * 2 ** Math.min(notice.attempts, 10));
      await db
        .update(partnerConnectionNotices)
        .set({
          attempts: notice.attempts + 1,
          nextAttemptAt: new Date(Date.now() + (willRetry ? delayMs : 0)),
        })
        .where(identity);
      continue;
    }
    await db
      .update(partnerConnectionNotices)
      .set({ deliveredAt: new Date(), attempts: notice.attempts + 1 })
      .where(identity);
  }
}

/** A climber should hear about a new connection within minutes; an hour means mail is not going out. */
export const PARTNER_CONNECTION_NOTICE_ALERT_AGE_MS = 60 * 60 * 1000;
const UNDELIVERED_ALERT_COOLDOWN_MS = 60 * 60 * 1000;
let lastUndeliveredAlertAt: number | undefined;
let lastGivenUpAlertAt: number | undefined;
let givenUpSinceLastAlert = 0;

/**
 * A notice failed its tenth and last attempt. That happens once per notice; the
 * line is error level at most once an hour and counts the ones in between.
 */
function reportGivenUpNotice(now = Date.now()): void {
  givenUpSinceLastAlert += 1;
  if (lastGivenUpAlertAt !== undefined && now - lastGivenUpAlertAt < UNDELIVERED_ALERT_COOLDOWN_MS) {
    return;
  }
  lastGivenUpAlertAt = now;
  logger.error('[PartnerConnectionNotice] Notices given up after the last attempt', {
    notices: givenUpSinceLastAlert,
    attempts: PARTNER_CONNECTION_NOTICE_MAX_ATTEMPTS,
    error: new Error('Partner connection notices given up undelivered'),
  });
  givenUpSinceLastAlert = 0;
}

/**
 * One error-level line, at most once an hour, when a connection notice still
 * being retried is undelivered an hour after it was written: counts and age
 * only, never an address, app or climber. A notice that used up its attempts
 * stays undelivered for good and is reported once, when it gives up.
 */
export async function reportUndeliveredPartnerConnectionNotices(
  database: Database = db,
  now = new Date(),
): Promise<void> {
  if (lastUndeliveredAlertAt !== undefined && now.getTime() - lastUndeliveredAlertAt < UNDELIVERED_ALERT_COOLDOWN_MS) {
    return;
  }
  const [undelivered] = await database
    .select({ notices: count(), oldest: min(partnerConnectionNotices.createdAt) })
    .from(partnerConnectionNotices)
    .where(
      and(
        isNull(partnerConnectionNotices.deliveredAt),
        lt(partnerConnectionNotices.attempts, PARTNER_CONNECTION_NOTICE_MAX_ATTEMPTS),
        lt(partnerConnectionNotices.createdAt, new Date(now.getTime() - PARTNER_CONNECTION_NOTICE_ALERT_AGE_MS)),
      ),
    );
  if (!undelivered || undelivered.notices === 0) {
    return;
  }
  lastUndeliveredAlertAt = now.getTime();
  logger.error('[PartnerConnectionNotice] Notices undelivered for over an hour', {
    notices: undelivered.notices,
    oldest_minutes: undelivered.oldest ? Math.floor((now.getTime() - undelivered.oldest.getTime()) / 60_000) : null,
    error: new Error('Partner connection notices undelivered for over an hour'),
  });
}

/** Lets a test start from a quiet alert. */
export function resetPartnerConnectionNoticeAlertForTests(): void {
  lastUndeliveredAlertAt = undefined;
  lastGivenUpAlertAt = undefined;
  givenUpSinceLastAlert = 0;
}

export async function startPartnerConnectionNotices(boss: PgBoss): Promise<void> {
  await boss.schedule(PARTNER_CONNECTION_NOTICES_QUEUE, '* * * * *', null, { tz: 'UTC' });
  await boss.work(PARTNER_CONNECTION_NOTICES_QUEUE, async () => {
    try {
      await runPartnerConnectionNotices();
      await reportUndeliveredPartnerConnectionNotices();
    } catch {
      throw new Error('PARTNER_CONNECTION_NOTICE_FAILED');
    }
  });
}
