import { randomUUID } from 'node:crypto';
import { asc, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { vi } from 'vite-plus/test';
import { initializeJobQueueSchema } from '@boardsesh/db/job-queue-schema';
import * as schema from '@boardsesh/db/schema';
import type { SocialEvent } from '@boardsesh/shared-schema';
import { db } from '../../db/client';
import type { EventBroker } from '../../events/event-broker';
import { NotificationWorker } from '../../events/notification-worker';
import { startJobQueue } from '../../services/job-queue';
import { deliverSprayNotification } from '../../services/spray-detection-notifications';
import { climbVideoReviewWorld } from './climb-video-review-world';
import { agreeToRules, switchCommentsOn, writeComment } from './video-comments';

const { notificationDeliveries: deliveries, notifications, climbVideoCommentPushes: pushes } = schema;

type Written = Awaited<ReturnType<typeof writeComment>>;
type Pushed = { to: string; title: string; body: string; data: Record<string, unknown> };

/** The tables of pg-boss, and the queue as every backend instance starts it. */
export async function startPushQueue() {
  const client = postgres(process.env.DATABASE_URL!, { max: 1 });
  try {
    await initializeJobQueueSchema(drizzle(client));
  } finally {
    await client.end();
  }
  await startJobQueue();
}

/** What the comment mutation publishes for this comment. */
export const commentEvent = (written: Written, parentCommentId?: string): SocialEvent => ({
  type: parentCommentId ? 'comment.reply' : 'comment.created',
  actorId: written.userId,
  entityType: written.entityType,
  entityId: written.entityId,
  timestamp: Date.now(),
  metadata: { commentUuid: written.uuid, ...(parentCommentId ? { parentCommentId } : {}) },
});

/** `climbVideoReviewWorld` with comments switched on, phones, and a push service that remembers what it got. */
export async function videoCommentNoticesWorld() {
  const world = await climbVideoReviewWorld();
  switchCommentsOn();
  await agreeToRules(Object.values(world.people));

  const pushed: Pushed[] = [];
  const expo = vi.fn(async (_url: string, init: { body: string }) => {
    pushed.push(JSON.parse(init.body) as Pushed);
    return Response.json({ data: [{ status: 'ok', id: randomUUID() }] });
  });
  vi.stubGlobal('fetch', (url: string, init: { body: string }) =>
    String(url).startsWith('https://exp.host/') ? expo(url, init) : world.worker.fetch(url, init as never),
  );

  let work!: (event: SocialEvent) => Promise<void>;
  const broker = { startConsumer: (consume: typeof work) => void (work = consume) };
  new NotificationWorker(broker as unknown as EventBroker).start();

  /** Somebody comments, or answers `parent`, and the worker hears of it. */
  async function say(videoId: string, userId: string, body = 'Nice', parent?: Written) {
    const written = await writeComment(videoId, userId, body, parent?.id);
    await work(commentEvent(written, parent?.uuid));
    return written;
  }

  async function addPhone(userId: string, locale = 'en-US') {
    const token = `ExpoPushToken[${randomUUID()}]`;
    const expiresAt = new Date(Date.now() + 3_600_000);
    await db
      .insert(schema.notificationDevices)
      .values({ installationId: randomUUID(), userId, token, platform: 'ios', locale, expiresAt });
    return token;
  }

  /** Every push that was queued for this climber, the first comment first. */
  async function queuedFor(recipientId: string) {
    const rows = await db
      .select({ delivery: deliveries })
      .from(deliveries)
      .leftJoin(notifications, eq(notifications.uuid, deliveries.notificationUuid))
      .where(eq(deliveries.recipientId, recipientId))
      .orderBy(asc(notifications.id));
    return rows.map(({ delivery }) => delivery);
  }

  /** Runs what waits for this climber, and gives back what their phones got from it. */
  async function deliver(recipientId: string) {
    const boss = await startJobQueue();
    const before = pushed.length;
    for (const { id, status } of await queuedFor(recipientId)) {
      if (status === 'pending') {
        await deliverSprayNotification(boss, id);
      }
    }
    return pushed.slice(before);
  }

  const rowsFor = (recipientId: string) =>
    db.select().from(notifications).where(eq(notifications.recipientId, recipientId)).orderBy(notifications.id);

  /** As if everything this climber heard so far was this much longer ago. */
  async function letPass(recipientId: string, minutes: number) {
    const ago = sql`make_interval(mins => ${minutes})`;
    await db
      .update(notifications)
      .set({ createdAt: sql`${notifications.createdAt} - ${ago}` })
      .where(eq(notifications.recipientId, recipientId));
    await db
      .update(pushes)
      .set({ pushedAt: sql`${pushes.pushedAt} - ${ago}` })
      .where(eq(pushes.recipientId, recipientId));
  }

  return { ...world, work, expo, say, addPhone, queuedFor, deliver, rowsFor, letPass };
}

export type VideoCommentNoticesWorld = Awaited<ReturnType<typeof videoCommentNoticesWorld>>;
