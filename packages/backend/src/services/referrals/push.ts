import { randomUUID } from 'node:crypto';
import { and, eq, gt } from 'drizzle-orm';
import { notificationDeliveries, notificationDevices, notifications } from '@boardsesh/db/schema';
import { db } from '../../db/client';
import { isContributionPointsShownTo } from '../contribution-points/read-flag';
import { enqueueOn, requireJobQueue } from '../job-queue';
import { NOTIFICATION_PUSH_QUEUE, NOTIFICATION_PUSH_RETRIES } from '../notification-push-options';
import { pushStrings } from '../push-catalogs';
import { getReferralAlert } from './alerts';

const REFERRAL_NOTIFICATION = 'referral_milestone';

/**
 * A milestone event already groups the thresholds crossed by one update.
 * Claim it once in the same transaction as all its per-installation jobs.
 * An enqueue failure leaves the referral intact and the event safe to retry.
 */
export async function enqueueReferralPush(eventId: string, recipientId: string): Promise<void> {
  // Awaited: this read runs outside any transaction. A cached answer could be
  // stale on this instance, and the sweep marks the alert queued even when a
  // Community builder item is dropped here, so that push would be lost.
  const contributors = await isContributionPointsShownTo(recipientId);
  if (!(await getReferralAlert(eventId, recipientId, db, { contributors }))) {
    return;
  }
  await db.transaction(async (transaction) => {
    const devices = await transaction
      .select({
        installationId: notificationDevices.installationId,
        token: notificationDevices.token,
        locale: notificationDevices.locale,
      })
      .from(notificationDevices)
      .where(
        and(
          eq(notificationDevices.userId, recipientId),
          eq(notificationDevices.active, true),
          gt(notificationDevices.expiresAt, new Date()),
        ),
      );
    if (!devices.length) {
      return;
    }
    const [claim] = await transaction
      .insert(notifications)
      .values({ uuid: eventId, recipientId, type: REFERRAL_NOTIFICATION })
      .onConflictDoNothing({ target: notifications.uuid })
      .returning({ uuid: notifications.uuid });
    if (!claim) {
      return;
    }
    const boss = requireJobQueue();
    const jobs = await transaction
      .insert(notificationDeliveries)
      .values(devices.map((device) => ({ ...device, id: randomUUID(), notificationUuid: eventId, recipientId })))
      .returning({ deliveryId: notificationDeliveries.id });
    for (const job of jobs) {
      const queued = await boss.send(NOTIFICATION_PUSH_QUEUE, job, {
        ...NOTIFICATION_PUSH_RETRIES,
        db: enqueueOn(transaction),
      });
      if (!queued) {
        throw new Error('PUSH_ENQUEUE_FAILED');
      }
    }
  });
}

// i18n-keep notifications.push.referralTitle
// i18n-keep notifications.push.referralHalf
// i18n-keep notifications.push.referralNear
// i18n-keep notifications.push.referralSignup_one
// i18n-keep notifications.push.referralSignup_other
// i18n-keep notifications.push.referralRemaining
// i18n-keep notifications.push.referralReached
// i18n-keep notifications.push.referralPending
// i18n-keep notifications.push.referralMultiple
// i18n-keep notifications.push.referralMultiplePending
// i18n-keep notifications.push.referralContributorsHalf
// i18n-keep notifications.push.referralContributorsNear
// i18n-keep notifications.push.referralContributors_one
// i18n-keep notifications.push.referralContributors_other
// i18n-keep notifications.push.referralContributorsReached
export function referralPushCopy(locale: string, alert: NonNullable<Awaited<ReturnType<typeof getReferralAlert>>>) {
  const push = pushStrings(locale);
  if (alert.target === 'contributors' && (alert.kind === 'half' || alert.kind === 'near')) {
    const remaining = alert.remaining === 1 ? push.referralContributors_one : push.referralContributors_other;
    return {
      title: alert.kind === 'half' ? push.referralContributorsHalf : push.referralContributorsNear,
      body: remaining.replaceAll('{{count}}', String(alert.remaining)),
    };
  }
  if (alert.target === 'contributors' && alert.kind === 'reached') {
    return { title: push.referralTitle, body: push.referralContributorsReached };
  }
  if (alert.kind === 'half' || alert.kind === 'near') {
    const signups = alert.remaining === 1 ? push.referralSignup_one : push.referralSignup_other;
    const remaining = alert.target === 'signup' ? signups : push.referralRemaining;
    return {
      title: alert.kind === 'half' ? push.referralHalf : push.referralNear,
      body: remaining.replaceAll('{{count}}', String(alert.remaining)),
    };
  }
  const messages = {
    reached: push.referralReached,
    pending: push.referralPending,
    multiple: push.referralMultiple,
    multiplePending: push.referralMultiplePending,
  };
  return { title: push.referralTitle, body: messages[alert.kind] };
}

/**
 * Whether a delivery may carry Community builder items: false unless it is a
 * referral push and the recipient is shown contribution points
 * (`isContributionPointsShownTo`). The delivery driver asks before its
 * validation transaction, holding only the delivery's own lock, because the
 * answer can wait on PostHog.
 */
export async function referralContributorsShown(
  executor: Pick<typeof db, 'select'>,
  notificationUuid: string,
  recipientId: string,
): Promise<boolean> {
  const [notice] = await executor
    .select({ type: notifications.type })
    .from(notifications)
    .where(eq(notifications.uuid, notificationUuid))
    .limit(1);
  return notice?.type === REFERRAL_NOTIFICATION && isContributionPointsShownTo(recipientId);
}

/**
 * Recheck consent, visibility and current progress inside the device
 * validation read. The caller passes whether Community builder items may be
 * sent (`referralContributorsShown`, asked before the transaction), so a
 * Community builder push reaches only a climber shown contribution points.
 */
export async function referralPushTarget(
  notificationUuid: string,
  recipientId: string,
  locale: string,
  executor: Pick<typeof db, 'select'> = db,
  options: { contributors?: boolean } = {},
) {
  const alert = await getReferralAlert(notificationUuid, recipientId, executor, options);
  if (!alert) {
    return null;
  }
  return {
    copy: referralPushCopy(locale, alert),
    // Older bundles open the Profile tab. Never put account or deal details in this payload.
    data: { type: 'follow', userId: '', notificationType: REFERRAL_NOTIFICATION, notificationUuid },
  };
}
