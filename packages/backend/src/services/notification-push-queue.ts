import { randomUUID } from 'node:crypto';
import { and, eq, gt } from 'drizzle-orm';
import { notificationDeliveries, notificationDevices } from '@boardsesh/db/schema';
import type { DbTransaction } from '../db/after-commit';
import { enqueueOn, getJobQueue } from './job-queue';
import { NOTIFICATION_PUSH_QUEUE, NOTIFICATION_PUSH_RETRIES } from './notification-push-options';

type PushDevice = typeof notificationDevices.$inferSelect;

/** The phones a push to this account goes to. None while there is no queue to send it with. */
export async function pushDevicesOf(transaction: DbTransaction, recipientId: string): Promise<PushDevice[]> {
  if (!getJobQueue()) {
    return [];
  }
  return transaction
    .select()
    .from(notificationDevices)
    .where(
      and(
        eq(notificationDevices.userId, recipientId),
        eq(notificationDevices.active, true),
        gt(notificationDevices.expiresAt, new Date()),
      ),
    );
}

/** One delivery and one job for each phone, which commit with the notification or not at all. */
export async function queuePushTo(
  transaction: DbTransaction,
  devices: PushDevice[],
  notificationUuid: string,
  recipientId: string,
): Promise<void> {
  const boss = getJobQueue();
  if (!boss) {
    return;
  }
  for (const { installationId, token, locale } of devices) {
    const deliveryId = randomUUID();
    await transaction
      .insert(notificationDeliveries)
      .values({ id: deliveryId, notificationUuid, installationId, recipientId, token, locale });
    const jobId = await boss.send(
      NOTIFICATION_PUSH_QUEUE,
      { deliveryId },
      { ...NOTIFICATION_PUSH_RETRIES, db: enqueueOn(transaction) },
    );
    if (!jobId) {
      throw new Error('PUSH_ENQUEUE_FAILED');
    }
  }
}
