import { and, eq, gt, isNull, lte, asc, inArray } from 'drizzle-orm';
import type { PgBoss } from 'pg-boss';
import { REFERRAL_SWEEP_QUEUE } from '@boardsesh/db/job-queue-schema';
import { notifications, referralAlerts, referrals } from '@boardsesh/db/schema';
import { referralGroupKey } from '@boardsesh/contribution-points';
import { db } from '../../db/client';
import { isContributionPointsReadEnabledNow } from '../contribution-points/read-flag';
import { logger } from '../../utils/logger';
import { enqueueContributionReplan } from '../contribution-points/enqueue';
import { lockAccount } from './accounts';
import { readReferralActivity } from './activity';
import { enqueueReferralPush } from './push';
import { day } from './logic';
import { reconcile } from './rewards';

type Claim = typeof referrals.$inferSelect;
const minute = 60_000;
const due = (now: Date) => and(lte(referrals.checkAfter, now), eq(referrals.excluded, false));

/** Compute outside the write lock. Refresh progressively less often after both
 * windows close, so late uploads can still qualify. */
export async function refreshClaim(row: Claim, now: Date) {
  const { activatedAt, retainedAt, needsReview } = await readReferralActivity(row.userId, row.signedUpAt, now);
  await db.transaction(async (tx) => {
    await lockAccount(tx, row.referrerId);
    const [current] = await tx
      .select()
      .from(referrals)
      .where(and(eq(referrals.userId, row.userId), due(now)))
      .for('update');
    if (!current) {
      return;
    }
    const age = now.getTime() - current.signedUpAt.getTime();
    let delay = 5 * minute;
    if (age >= 180 * day) {
      delay = 30 * day;
    } else if (age >= 56 * day) {
      delay = 7 * day;
    } else if (retainedAt || age >= 28 * day) {
      delay = day;
    } else if (activatedAt || age >= 7 * day) {
      delay = 30 * minute;
    }
    const settled = retainedAt && age >= 28 * day;
    const checkAfter = settled ? null : new Date(now.getTime() + delay);
    await tx
      .update(referrals)
      .set({ activatedAt, retainedAt, needsReview, checkAfter })
      .where(eq(referrals.userId, row.userId));
    if (Boolean(activatedAt) !== Boolean(current.activatedAt) || Boolean(retainedAt) !== Boolean(current.retainedAt)) {
      await reconcile(tx, row.referrerId, row.dealId, { contributors: isContributionPointsReadEnabledNow() });
      // The contributor ledger reads only presence, so only a flip replans the invite (#8409).
      await enqueueContributionReplan(tx, referralGroupKey(row.userId), 'referral_signal');
    }
  });
}

/**
 * Several accounts can qualify between worker ticks. Keep one outbox entry per
 * recipient and deal for that batch. A delivery already claimed by the push
 * driver keeps its UUID across a crash between enqueue and marking it queued.
 */
export async function pendingSummaries(now: Date) {
  return db.transaction(async (tx) => {
    const ready = await tx
      .select()
      .from(referralAlerts)
      .where(and(isNull(referralAlerts.queuedAt), gt(referralAlerts.createdAt, new Date(now.getTime() - day))))
      .orderBy(referralAlerts.createdAt)
      .limit(250)
      .for('update', { skipLocked: true });
    if (!ready.length) {
      return [];
    }
    const claimed = await tx
      .select({ id: notifications.uuid })
      .from(notifications)
      .where(
        inArray(
          notifications.uuid,
          ready.map((event) => event.id),
        ),
      );
    const seen = new Set(claimed.map((row) => row.id));
    const groups = new Map<string, typeof ready>();
    const byUser = new Map<string, string>();
    for (const event of ready) {
      const dealId = event.items.find((item) => item.dealId)?.dealId;
      if (dealId && !seen.has(event.id)) {
        byUser.set(event.userId, dealId);
      }
    }
    const done: string[] = [];
    for (const event of ready) {
      if (seen.has(event.id)) {
        done.push(event.id);
        continue;
      }
      const dealId = event.items.find((item) => item.dealId)?.dealId;
      // A personal badge can coincide with a paid goal even when reminders are muted.
      const key = JSON.stringify([event.userId, dealId ?? byUser.get(event.userId)]);
      const group = groups.get(key) ?? [];
      group.push(event);
      groups.set(key, group);
    }
    const summaries: typeof ready = [];
    for (const group of groups.values()) {
      const [latest, ...previous] = group.reverse();
      if (previous.length) {
        const items = group.flatMap((event) => event.items);
        await tx.update(referralAlerts).set({ items }).where(eq(referralAlerts.id, latest.id));
        done.push(...previous.map((event) => event.id));
        latest.items = items;
      }
      summaries.push(latest);
    }
    if (done.length) {
      await tx.update(referralAlerts).set({ queuedAt: now }).where(inArray(referralAlerts.id, done));
    }
    return summaries;
  });
}

export async function runReferralSweep(now = new Date()) {
  const started = Date.now();
  const work = await db.select().from(referrals).where(due(now)).orderBy(asc(referrals.checkAfter)).limit(250);
  const oldest = work[0]?.checkAfter;
  if (oldest && now.getTime() - oldest.getTime() > 15 * minute) {
    logger.warn('Referral check backlog', { overdueMinutes: Math.floor((now.getTime() - oldest.getTime()) / minute) });
  }
  for (const row of work) {
    if (Date.now() - started > 90_000) {
      break;
    }
    try {
      await refreshClaim(row, now);
    } catch (error) {
      logger.warn('Referral activity check failed', { errorType: error instanceof Error ? error.name : 'unknown' });
      await db
        .update(referrals)
        .set({ checkAfter: new Date(now.getTime() + 10 * minute) })
        .where(and(eq(referrals.userId, row.userId), due(now)));
    }
  }
  const pending = await pendingSummaries(now);
  for (const item of pending) {
    if (Date.now() - started > 175_000) {
      break;
    }
    try {
      await enqueueReferralPush(item.id, item.userId);
      await db.update(referralAlerts).set({ queuedAt: now }).where(eq(referralAlerts.id, item.id));
    } catch (error) {
      logger.warn('Referral reminder enqueue failed', { errorType: error instanceof Error ? error.name : 'unknown' });
    }
  }
}

export async function startReferralSweep(boss: PgBoss) {
  await boss.schedule(REFERRAL_SWEEP_QUEUE, '* * * * *', null, { tz: 'UTC' });
  await boss.work(REFERRAL_SWEEP_QUEUE, async () => runReferralSweep());
}
