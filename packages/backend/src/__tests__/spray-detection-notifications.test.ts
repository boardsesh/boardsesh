import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { SPRAY_DETECTION_COMPLETION_QUEUE, SPRAY_WALL_WRITE_LOCK_NAMESPACE } from '@boardsesh/shared-schema';
import { initializeJobQueueSchema } from '@boardsesh/db/job-queue-schema';
import {
  notificationDevices,
  notificationDeliveries,
  notifications,
  sprayWallDetections,
  sprayWalls,
  sprayWallVersions,
  users,
} from '@boardsesh/db/schema';
import { finishSprayDetection } from '@boardsesh/db/queries';
import * as detectionQueries from '@boardsesh/db/queries';
import { db } from '../db/client';
import { enqueueOn, startJobQueue, stopJobQueue } from '../services/job-queue';
import {
  completionNotification,
  deliverSprayNotification,
  notifySprayDetectionCompleted,
} from '../services/spray-detection-notifications';
import { notificationDeviceMutations } from '../graphql/resolvers/social/notification-devices';
import { sprayWallMutations } from '../graphql/resolvers/board/spray-walls';
import { socialNotificationQueries } from '../graphql/resolvers/social/notifications';
import { pubsub } from '../pubsub';
import { logger } from '../utils/logger';
import { readNotificationPushHealth } from '../services/notification-push-health';
import { replayNotificationPushDeliveries } from '../scripts/replay-notification-push';

vi.mock('../utils/redis-rate-limiter', () => ({ checkRateLimitRedis: vi.fn().mockResolvedValue(undefined) }));
const context = (userId: string): ConnectionContext => ({ userId, isAuthenticated: true, connectionId: userId });
const proposal = { width: 800, height: 600, candidates: [{ cx: 100, cy: 100, r: 10, confidence: 0.8 }] };

async function completedWall() {
  const userId = randomUUID();
  await db.insert(users).values({ id: userId, name: 'Import tester', email: `${userId}@example.test` });
  const ctx = context(userId);
  const wall = (await sprayWallMutations.createSprayWall({}, { input: { name: 'Waiting wall', angle: 40 } }, ctx)) as {
    uuid: string;
  };
  const [source] = await db.select().from(sprayWalls).where(eq(sprayWalls.boardUuid, wall.uuid));
  const [version] = await db
    .insert(sprayWallVersions)
    .values({
      wallId: source.id,
      versionNumber: 1,
      status: 'draft',
      photoKey: `spray-walls/${wall.uuid}/test.jpg`,
      photoWidth: 800,
      photoHeight: 600,
    })
    .returning();
  const detectionId = randomUUID();
  const attemptToken = randomUUID();
  await db.insert(sprayWallDetections).values({
    id: detectionId,
    wallId: source.id,
    versionId: version.id,
    requestedBy: userId,
    photoKey: version.photoKey!,
    photoWidth: 800,
    photoHeight: 600,
    modelVersion: 'test',
    weightsSha256: 'test',
    jobId: randomUUID(),
    status: 'running',
    attemptToken,
  });
  return { ctx, wallUuid: wall.uuid, versionId: version.id, detectionId, attemptToken };
}

describe('spray import completion notifications', () => {
  beforeAll(async () => {
    const client = postgres(process.env.DATABASE_URL!, { max: 1 });
    try {
      await initializeJobQueueSchema(drizzle(client));
    } finally {
      await client.end();
    }
    await startJobQueue();
  });
  afterAll(() => stopJobQueue());
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('rolls back the result if completion enqueue fails; stale fences never enqueue', async () => {
    const target = await completedWall();
    const enqueue = vi.fn().mockRejectedValue(new Error('queue failed'));
    await expect(finishSprayDetection(db, target.detectionId, target.attemptToken, proposal, enqueue)).rejects.toThrow(
      'queue failed',
    );
    const [record] = await db.select().from(sprayWallDetections).where(eq(sprayWallDetections.id, target.detectionId));
    expect(record.status).toBe('running');
    enqueue.mockClear();
    expect(await finishSprayDetection(db, target.detectionId, randomUUID(), proposal, enqueue)).toBe(false);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('skips a completion when its version disappears after the source read', async () => {
    const target = await completedWall();
    await finishSprayDetection(db, target.detectionId, target.attemptToken, proposal);
    const readSource = detectionQueries.readSprayDetection;
    const sourceRead = vi.spyOn(detectionQueries, 'readSprayDetection').mockImplementationOnce(async (...args) => {
      const source = await readSource(...args);
      expect(source?.version.id).toBe(target.versionId);
      await db.delete(sprayWallVersions).where(eq(sprayWallVersions.id, target.versionId));
      return source;
    });

    expect(await completionNotification(target.detectionId)).toBeNull();
    expect(sourceRead).toHaveBeenCalledOnce();
    const remainingVersions = await db
      .select()
      .from(sprayWallVersions)
      .where(eq(sprayWallVersions.id, target.versionId));
    expect(remainingVersions).toHaveLength(0);
  });

  it('commits one event and one feed entry, enriched without an actor', async () => {
    const target = await completedWall();
    const boss = await startJobQueue();
    let jobId: string | null = null;
    const enqueue = async (transaction: Parameters<typeof enqueueOn>[0]) => {
      jobId = await boss.send(
        SPRAY_DETECTION_COMPLETION_QUEUE,
        { detectionId: target.detectionId },
        { db: enqueueOn(transaction) },
      );
    };
    expect(await finishSprayDetection(db, target.detectionId, target.attemptToken, proposal, enqueue)).toBe(true);
    expect(jobId).not.toBeNull();
    const publish = vi.spyOn(pubsub, 'publishNotificationEvent');
    await notifySprayDetectionCompleted(boss, target.detectionId);
    await notifySprayDetectionCompleted(boss, target.detectionId);
    // The replay finds the feed row already there and does not republish it.
    expect(publish.mock.calls.filter(([recipientId]) => recipientId === target.ctx.userId)).toHaveLength(1);
    publish.mockRestore();
    const feed = await socialNotificationQueries.groupedNotifications({}, {}, target.ctx);
    expect(feed.groups).toHaveLength(1);
    expect(feed.groups[0]).toMatchObject({
      uuid: target.detectionId,
      type: 'spray_wall_detection_completed',
      actorCount: 0,
      actors: [],
      sprayWallName: 'Waiting wall',
      sprayWallUuid: target.wallUuid,
      sprayVersionId: String(target.versionId),
      sprayResetOfWallUuid: null,
    });
    const directFeed = await socialNotificationQueries.notifications({}, {}, target.ctx);
    expect(directFeed.notifications[0]).toMatchObject({ sprayWallUuid: target.wallUuid });
  });

  it('does not notify published or changed-photo drafts', async () => {
    const target = await completedWall();
    await finishSprayDetection(db, target.detectionId, target.attemptToken, proposal);
    await db
      .update(sprayWallVersions)
      .set({ photoKey: 'changed.jpg' })
      .where(eq(sprayWallVersions.id, target.versionId));
    expect(await completionNotification(target.detectionId)).toBeNull();
    await notifySprayDetectionCompleted(await startJobQueue(), target.detectionId);
    expect(await db.select().from(notifications).where(eq(notifications.uuid, target.detectionId))).toHaveLength(0);
  });

  it('switches installation ownership and prevents the previous account unregistering it', async () => {
    const first = await completedWall();
    const second = await completedWall();
    const installationId = randomUUID();
    const input = { installationId, token: `ExpoPushToken[${randomUUID()}]`, platform: 'ios', locale: 'fr' };
    await notificationDeviceMutations.registerNotificationDevice({}, { input }, first.ctx);
    await notificationDeviceMutations.registerNotificationDevice({}, { input }, second.ctx);
    await notificationDeviceMutations.unregisterNotificationDevice({}, { installationId }, first.ctx);
    const [registered] = await db
      .select()
      .from(notificationDevices)
      .where(eq(notificationDevices.installationId, installationId));
    expect(registered).toMatchObject({ userId: second.ctx.userId, active: true });
    const reinstallId = randomUUID();
    await notificationDeviceMutations.registerNotificationDevice(
      {},
      { input: { ...input, installationId: reinstallId } },
      second.ctx,
    );
    expect(
      await db
        .select()
        .from(notificationDevices)
        .where(and(eq(notificationDevices.token, input.token), eq(notificationDevices.active, true))),
    ).toHaveLength(1);
  });

  it('catches up a device registered after completion without duplicate deliveries', async () => {
    const target = await completedWall();
    const boss = await startJobQueue();
    await finishSprayDetection(db, target.detectionId, target.attemptToken, proposal);
    await notifySprayDetectionCompleted(boss, target.detectionId);
    expect(
      await db
        .select()
        .from(notificationDeliveries)
        .where(eq(notificationDeliveries.notificationUuid, target.detectionId)),
    ).toHaveLength(0);
    await notificationDeviceMutations.registerNotificationDevice(
      {},
      {
        input: {
          installationId: randomUUID(),
          token: `ExpoPushToken[${randomUUID()}]`,
          platform: 'ios',
          locale: 'en-US',
        },
      },
      target.ctx,
    );
    await notifySprayDetectionCompleted(boss, target.detectionId);
    await notifySprayDetectionCompleted(boss, target.detectionId);
    expect(
      await db
        .select()
        .from(notificationDeliveries)
        .where(eq(notificationDeliveries.notificationUuid, target.detectionId)),
    ).toHaveLength(1);
  });

  it('catches a finished model while the completion feed transaction is uncommitted', async () => {
    const target = await completedWall();
    const boss = await startJobQueue();
    await finishSprayDetection(db, target.detectionId, target.attemptToken, proposal);
    let allowCompletionCommit!: () => void;
    let observeDevicesRead!: () => void;
    const mayCommit = new Promise<void>((resolve) => {
      allowCompletionCommit = resolve;
    });
    const devicesWereRead = new Promise<void>((resolve) => {
      observeDevicesRead = resolve;
    });
    // The worker has already selected zero devices, but its feed insert has not committed.
    const completion = db.transaction(async (transaction) => {
      await transaction.insert(notifications).values({
        uuid: target.detectionId,
        recipientId: target.ctx.userId!,
        type: 'spray_wall_detection_completed',
        entityType: 'board',
        entityId: target.wallUuid,
      });
      expect(
        await transaction.select().from(notificationDevices).where(eq(notificationDevices.userId, target.ctx.userId!)),
      ).toHaveLength(0);
      observeDevicesRead();
      await mayCommit;
    });
    const replay = vi.spyOn(boss, 'send');
    try {
      await Promise.race([devicesWereRead, completion]);
      expect(await db.select().from(notifications).where(eq(notifications.uuid, target.detectionId))).toHaveLength(0);
      expect(
        await notificationDeviceMutations.registerNotificationDevice(
          {},
          {
            input: {
              installationId: randomUUID(),
              token: `ExpoPushToken[${randomUUID()}]`,
              platform: 'ios',
              locale: 'en-US',
            },
          },
          target.ctx,
        ),
      ).toBe(true);
      expect(replay).toHaveBeenCalledWith(
        SPRAY_DETECTION_COMPLETION_QUEUE,
        { detectionId: target.detectionId },
        expect.objectContaining({ retryLimit: 10 }),
      );
    } finally {
      allowCompletionCommit();
      await completion;
    }
    await notifySprayDetectionCompleted(boss, target.detectionId);
    await notifySprayDetectionCompleted(boss, target.detectionId);
    expect(await db.select().from(notifications).where(eq(notifications.uuid, target.detectionId))).toHaveLength(1);
    expect(
      await db
        .select()
        .from(notificationDeliveries)
        .where(eq(notificationDeliveries.notificationUuid, target.detectionId)),
    ).toHaveLength(1);
  });

  it.each(['deduplicated', 'unavailable'])(
    'retains registration when catch-up is %s and recovers on refresh',
    async (mode) => {
      const previous = await completedWall();
      const target = await completedWall();
      const boss = await startJobQueue();
      const input = {
        installationId: randomUUID(),
        token: `ExpoPushToken[${randomUUID()}]`,
        platform: 'ios',
        locale: 'en-US',
      };
      await notificationDeviceMutations.registerNotificationDevice({}, { input }, previous.ctx);
      await finishSprayDetection(db, target.detectionId, target.attemptToken, proposal);
      await notifySprayDetectionCompleted(boss, target.detectionId);
      const unavailableSend = vi.spyOn(boss, 'send');
      if (mode === 'deduplicated') {
        unavailableSend.mockResolvedValueOnce(null);
      } else {
        unavailableSend.mockRejectedValueOnce(new Error('queue unavailable'));
      }

      expect(await notificationDeviceMutations.registerNotificationDevice({}, { input }, target.ctx)).toBe(true);
      expect(unavailableSend).toHaveBeenCalledTimes(1);
      const [registered] = await db
        .select()
        .from(notificationDevices)
        .where(eq(notificationDevices.installationId, input.installationId));
      expect(registered).toMatchObject({ userId: target.ctx.userId, token: input.token, active: true });
      expect(await db.select().from(notifications).where(eq(notifications.uuid, target.detectionId))).toHaveLength(1);

      unavailableSend.mockRestore();
      const recoveredSend = vi.spyOn(boss, 'send');
      expect(await notificationDeviceMutations.registerNotificationDevice({}, { input }, target.ctx)).toBe(true);
      expect(recoveredSend).toHaveBeenCalledWith(
        SPRAY_DETECTION_COMPLETION_QUEUE,
        { detectionId: target.detectionId },
        expect.objectContaining({ retryLimit: 10 }),
      );
      await notifySprayDetectionCompleted(boss, target.detectionId);
      await notifySprayDetectionCompleted(boss, target.detectionId);
      expect(
        await db
          .select()
          .from(notificationDeliveries)
          .where(eq(notificationDeliveries.notificationUuid, target.detectionId)),
      ).toHaveLength(1);
    },
  );

  it('caps the device lease at the authenticated credential expiry and twenty-four hours', async () => {
    const target = await completedWall();
    const input = {
      installationId: randomUUID(),
      token: `ExpoPushToken[${randomUUID()}]`,
      platform: 'ios',
      locale: 'en-US',
    };
    const credentialExpiresAt = Date.now() + 5 * 60_000;
    await notificationDeviceMutations.registerNotificationDevice({}, { input }, { ...target.ctx, credentialExpiresAt });
    const [shortLease] = await db
      .select()
      .from(notificationDevices)
      .where(eq(notificationDevices.installationId, input.installationId));
    expect(shortLease.expiresAt.getTime()).toBe(credentialExpiresAt);

    const beforeRefresh = Date.now();
    await notificationDeviceMutations.registerNotificationDevice(
      {},
      { input },
      { ...target.ctx, credentialExpiresAt: beforeRefresh + 7 * 24 * 60 * 60_000 },
    );
    const [boundedLease] = await db
      .select()
      .from(notificationDevices)
      .where(eq(notificationDevices.installationId, input.installationId));
    expect(boundedLease.expiresAt.getTime()).toBeGreaterThanOrEqual(beforeRefresh + 24 * 60 * 60_000);
    expect(boundedLease.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 24 * 60 * 60_000);

    await expect(
      notificationDeviceMutations.registerNotificationDevice(
        {},
        { input },
        { ...target.ctx, credentialExpiresAt: Date.now() - 1 },
      ),
    ).rejects.toThrow('Authentication required');
    const [unchanged] = await db
      .select()
      .from(notificationDevices)
      .where(eq(notificationDevices.installationId, input.installationId));
    expect(unchanged.expiresAt).toEqual(boundedLease.expiresAt);
  });

  it.each(['before completion', 'after queue'])('does not deliver an expired device lease %s', async (expiryStage) => {
    const deliveryLog = vi.spyOn(logger, 'info').mockImplementation(() => logger);
    const target = await completedWall();
    const installationId = randomUUID();
    await notificationDeviceMutations.registerNotificationDevice(
      {},
      { input: { installationId, token: `ExpoPushToken[${randomUUID()}]`, platform: 'ios', locale: 'en-US' } },
      target.ctx,
    );
    await finishSprayDetection(db, target.detectionId, target.attemptToken, proposal);
    const boss = await startJobQueue();
    if (expiryStage === 'before completion') {
      await db
        .update(notificationDevices)
        .set({ expiresAt: new Date(Date.now() - 1) })
        .where(eq(notificationDevices.installationId, installationId));
    }
    await notifySprayDetectionCompleted(boss, target.detectionId);
    const deliveries = await db
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.notificationUuid, target.detectionId));
    if (expiryStage === 'before completion') {
      expect(deliveries).toHaveLength(0);
      return;
    }
    expect(deliveries).toHaveLength(1);
    await db
      .update(notificationDevices)
      .set({ expiresAt: new Date(Date.now() - 1) })
      .where(eq(notificationDevices.installationId, installationId));
    const transport = vi.fn();
    vi.stubGlobal('fetch', transport);
    await deliverSprayNotification(boss, deliveries[0].id);
    expect(transport).not.toHaveBeenCalled();
    const [skipped] = await db
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.id, deliveries[0].id));
    expect(skipped.status).toBe('skipped');
    expect(deliveryLog).toHaveBeenCalledWith('Expo push delivery result', {
      event: 'notification.push.delivery',
      stage: 'validation',
      status: 'skipped',
      reason: 'device_unavailable',
    });
  });

  it('serializes competing registrations for a token into one active account', async () => {
    const first = await completedWall();
    const second = await completedWall();
    const token = `ExpoPushToken[${randomUUID()}]`;
    await Promise.all(
      [first, second].map((target) =>
        notificationDeviceMutations.registerNotificationDevice(
          {},
          { input: { installationId: randomUUID(), token, platform: 'ios', locale: 'en-US' } },
          target.ctx,
        ),
      ),
    );
    expect(
      await db
        .select()
        .from(notificationDevices)
        .where(and(eq(notificationDevices.token, token), eq(notificationDevices.active, true))),
    ).toHaveLength(1);
  });

  it('commits clearing a failed receipt before requesting a retry', async () => {
    const deliveryLog = vi.spyOn(logger, 'warn').mockImplementation(() => logger);
    const target = await completedWall();
    await notificationDeviceMutations.registerNotificationDevice(
      {},
      {
        input: {
          installationId: randomUUID(),
          token: `ExpoPushToken[${randomUUID()}]`,
          platform: 'ios',
          locale: 'en-US',
        },
      },
      target.ctx,
    );
    await finishSprayDetection(db, target.detectionId, target.attemptToken, proposal);
    const boss = await startJobQueue();
    await notifySprayDetectionCompleted(boss, target.detectionId);
    const [delivery] = await db
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.notificationUuid, target.detectionId));
    await db
      .update(notificationDeliveries)
      .set({ status: 'receipt', ticketId: 'retry-ticket', updatedAt: new Date(Date.now() - 16 * 60_000) })
      .where(eq(notificationDeliveries.id, delivery.id));
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            data: { 'retry-ticket': { status: 'error', details: { error: 'MessageRateExceeded' } } },
          }),
          { status: 200 },
        ),
      ),
    );
    await expect(deliverSprayNotification(boss, delivery.id)).rejects.toThrow('EXPO_PUSH_RETRY');
    const [retry] = await db.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, delivery.id));
    expect(retry).toMatchObject({ status: 'pending', ticketId: null });
    expect(deliveryLog).toHaveBeenCalledWith('Expo push delivery result', {
      event: 'notification.push.delivery',
      stage: 'receipt',
      status: 'pending',
      errorCode: 'MessageRateExceeded',
      errorMessage: 'The device push rate limit was exceeded.',
    });
  });

  it('keeps a delivery retryable when push credentials are invalid', async () => {
    const deliveryLog = vi.spyOn(logger, 'warn').mockImplementation(() => logger);
    const target = await completedWall();
    await notificationDeviceMutations.registerNotificationDevice(
      {},
      {
        input: {
          installationId: randomUUID(),
          token: `ExpoPushToken[${randomUUID()}]`,
          platform: 'ios',
          locale: 'en-US',
        },
      },
      target.ctx,
    );
    await finishSprayDetection(db, target.detectionId, target.attemptToken, proposal);
    const boss = await startJobQueue();
    await notifySprayDetectionCompleted(boss, target.detectionId);
    const [delivery] = await db
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.notificationUuid, target.detectionId));
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              data: {
                status: 'error',
                message: `Waiting wall ExpoPushToken[secret] ${target.ctx.userId}`,
                details: { error: 'InvalidCredentials' },
              },
            }),
            {
              status: 200,
            },
          ),
      ),
    );
    await expect(deliverSprayNotification(boss, delivery.id)).rejects.toThrow('EXPO_PUSH_RETRY');
    const [kept] = await db.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, delivery.id));
    expect(kept).toMatchObject({ status: 'pending', ticketId: null });
    expect(deliveryLog).toHaveBeenCalledWith('Expo push delivery result', {
      event: 'notification.push.delivery',
      stage: 'ticket',
      status: 'pending',
      errorCode: 'InvalidCredentials',
      errorMessage: 'The APNs or FCM push credentials are invalid.',
    });
    expect(JSON.stringify(deliveryLog.mock.calls)).not.toContain('secret');
    expect(JSON.stringify(deliveryLog.mock.calls)).not.toContain(target.ctx.userId);
    expect(JSON.stringify(deliveryLog.mock.calls)).not.toContain('Waiting wall');
  });

  it('keeps a failed HTTP delivery pending and persists the successful retry ticket', async () => {
    const httpLog = vi.spyOn(logger, 'warn').mockImplementation(() => logger);
    const target = await completedWall();
    await notificationDeviceMutations.registerNotificationDevice(
      {},
      {
        input: {
          installationId: randomUUID(),
          token: `ExpoPushToken[${randomUUID()}]`,
          platform: 'ios',
          locale: 'en-US',
        },
      },
      target.ctx,
    );
    await finishSprayDetection(db, target.detectionId, target.attemptToken, proposal);
    const boss = await startJobQueue();
    await notifySprayDetectionCompleted(boss, target.detectionId);
    const [delivery] = await db
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.notificationUuid, target.detectionId));
    const transport = vi
      .fn()
      .mockResolvedValueOnce(new Response('temporary upstream failure', { status: 500 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: { status: 'ok', id: 'http-retry-ticket' } }), { status: 200 }),
      );
    vi.stubGlobal('fetch', transport);

    await expect(deliverSprayNotification(boss, delivery.id)).rejects.toThrow('EXPO_PUSH_HTTP_FAILED');
    const [pending] = await db.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, delivery.id));
    expect(pending).toMatchObject({ status: 'pending', ticketId: null });
    expect(httpLog).toHaveBeenCalledWith('Expo push HTTP request failed', {
      event: 'notification.push.http_error',
      stage: 'ticket',
      httpStatus: 500,
    });

    await deliverSprayNotification(boss, delivery.id);
    const retryDeliveries = await db
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.notificationUuid, target.detectionId));
    expect(retryDeliveries).toHaveLength(1);
    expect(retryDeliveries[0]).toMatchObject({ id: delivery.id, status: 'receipt', ticketId: 'http-retry-ticket' });
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it('releases the wall lock before calling Expo, so wall edits never wait on a push', async () => {
    const target = await completedWall();
    await notificationDeviceMutations.registerNotificationDevice(
      {},
      {
        input: {
          installationId: randomUUID(),
          token: `ExpoPushToken[${randomUUID()}]`,
          platform: 'ios',
          locale: 'en-US',
        },
      },
      target.ctx,
    );
    await finishSprayDetection(db, target.detectionId, target.attemptToken, proposal);
    const boss = await startJobQueue();
    await notifySprayDetectionCompleted(boss, target.detectionId);
    const [delivery] = await db
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.notificationUuid, target.detectionId));
    const [wall] = await db.select().from(sprayWalls).where(eq(sprayWalls.boardUuid, target.wallUuid));
    let wallLockFreeDuringPush: boolean | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        wallLockFreeDuringPush = await db.transaction(async (writer) => {
          const rows = await writer.execute<{ locked: boolean }>(
            sql`SELECT pg_try_advisory_xact_lock(${SPRAY_WALL_WRITE_LOCK_NAMESPACE}, ${wall.id}) AS locked`,
          );
          return rows[0]?.locked === true;
        });
        return new Response(JSON.stringify({ data: { status: 'ok', id: 'lock-free-ticket' } }), { status: 200 });
      }),
    );
    await deliverSprayNotification(boss, delivery.id);
    expect(wallLockFreeDuringPush).toBe(true);
    const [sent] = await db.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, delivery.id));
    expect(sent).toMatchObject({ status: 'receipt', ticketId: 'lock-free-ticket' });
  });

  it('persists tickets, checks receipts, and retires invalid tokens', async () => {
    const deliveryLog = vi.spyOn(logger, 'warn').mockImplementation(() => logger);
    const target = await completedWall();
    await notificationDeviceMutations.registerNotificationDevice(
      {},
      {
        input: {
          installationId: randomUUID(),
          token: `ExpoPushToken[${randomUUID()}]`,
          platform: 'android',
          locale: 'en-US',
        },
      },
      target.ctx,
    );
    await finishSprayDetection(db, target.detectionId, target.attemptToken, proposal);
    const boss = await startJobQueue();
    await notifySprayDetectionCompleted(boss, target.detectionId);
    const [delivery] = await db
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.notificationUuid, target.detectionId));
    const transport = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: { status: 'ok', id: 'ticket-test' } }), { status: 200 }),
      );
    vi.stubGlobal('fetch', transport);
    const attempts = await Promise.allSettled([
      deliverSprayNotification(boss, delivery.id),
      deliverSprayNotification(boss, delivery.id),
    ]);
    expect(attempts.filter((attempt) => attempt.status === 'fulfilled')).toHaveLength(1);
    expect(transport).toHaveBeenCalledTimes(1);
    const request = JSON.parse(transport.mock.calls[0][1].body as string) as {
      data: { wallUuid: string; versionId: string; resetOfWallUuid: string | null };
    };
    expect(request.data).toEqual(
      expect.objectContaining({
        wallUuid: target.wallUuid,
        versionId: String(target.versionId),
        resetOfWallUuid: null,
      }),
    );
    await db
      .update(notificationDeliveries)
      .set({ updatedAt: new Date(Date.now() - 16 * 60_000) })
      .where(eq(notificationDeliveries.id, delivery.id));
    transport.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ data: { 'ticket-test': { status: 'error', details: { error: 'DeviceNotRegistered' } } } }),
        { status: 200 },
      ),
    );
    await deliverSprayNotification(boss, delivery.id);
    const [device] = await db
      .select()
      .from(notificationDevices)
      .where(eq(notificationDevices.installationId, delivery.installationId));
    expect(device.active).toBe(false);
    const [finished] = await db.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, delivery.id));
    expect(finished.status).toBe('skipped');
    expect(deliveryLog).toHaveBeenCalledWith('Expo push delivery result', {
      event: 'notification.push.delivery',
      stage: 'receipt',
      status: 'skipped',
      reason: 'DeviceNotRegistered',
      errorCode: 'DeviceNotRegistered',
      errorMessage: 'The device is no longer registered for push notifications.',
    });
  });

  it.each(['ok', 'MessageTooBig'])('logs the committed receipt result: %s', async (result) => {
    const deliveryLog = vi.spyOn(logger, 'info').mockImplementation(() => logger);
    const warningLog = vi.spyOn(logger, 'warn').mockImplementation(() => logger);
    const target = await completedWall();
    await notificationDeviceMutations.registerNotificationDevice(
      {},
      {
        input: {
          installationId: randomUUID(),
          token: `ExpoPushToken[${randomUUID()}]`,
          platform: 'ios',
          locale: 'en-US',
        },
      },
      target.ctx,
    );
    await finishSprayDetection(db, target.detectionId, target.attemptToken, proposal);
    const boss = await startJobQueue();
    await notifySprayDetectionCompleted(boss, target.detectionId);
    const [delivery] = await db
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.notificationUuid, target.detectionId));
    const transport = vi
      .fn()
      .mockImplementation(
        async () => new Response(JSON.stringify({ data: { status: 'ok', id: 'diagnostic-ticket' } }), { status: 200 }),
      );
    vi.stubGlobal('fetch', transport);
    if (result === 'ok') {
      const failedEnqueue = vi.spyOn(boss, 'send').mockResolvedValueOnce(null);
      await expect(deliverSprayNotification(boss, delivery.id)).rejects.toThrow('RECEIPT_ENQUEUE_FAILED');
      expect(deliveryLog).not.toHaveBeenCalledWith('Expo push delivery result', expect.anything());
      const [rolledBack] = await db
        .select()
        .from(notificationDeliveries)
        .where(eq(notificationDeliveries.id, delivery.id));
      expect(rolledBack).toMatchObject({ status: 'pending', ticketId: null });
      failedEnqueue.mockRestore();
      transport.mockClear();
    }
    await deliverSprayNotification(boss, delivery.id);
    expect(deliveryLog).toHaveBeenCalledWith('Expo push delivery result', {
      event: 'notification.push.delivery',
      stage: 'ticket',
      status: 'receipt',
    });
    await db
      .update(notificationDeliveries)
      .set({ updatedAt: new Date(Date.now() - 16 * 60_000) })
      .where(eq(notificationDeliveries.id, delivery.id));
    transport.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: {
            'diagnostic-ticket': result === 'ok' ? { status: 'ok' } : { status: 'error', details: { error: result } },
          },
        }),
        { status: 200 },
      ),
    );
    await deliverSprayNotification(boss, delivery.id);
    const [finished] = await db.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, delivery.id));
    expect(finished.status).toBe(result === 'ok' ? 'done' : 'skipped');
    if (result === 'ok') {
      expect(deliveryLog).toHaveBeenCalledWith('Expo push delivery result', {
        event: 'notification.push.delivery',
        stage: 'receipt',
        status: 'done',
      });
    } else {
      expect(warningLog).toHaveBeenCalledWith('Expo push delivery result', {
        event: 'notification.push.delivery',
        stage: 'receipt',
        status: 'skipped',
        reason: 'MessageTooBig',
        errorCode: 'MessageTooBig',
        errorMessage: 'The notification payload exceeds the provider size limit.',
      });
    }
    await deliverSprayNotification(boss, delivery.id);
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it('aggregates recent statuses and includes old pending/receipt rows in outstanding health', async () => {
    const target = await completedWall();
    await finishSprayDetection(db, target.detectionId, target.attemptToken, proposal);
    await notifySprayDetectionCompleted(await startJobQueue(), target.detectionId);
    const now = new Date();
    const before = await readNotificationPushHealth(db, now);
    for (const status of ['pending', 'receipt', 'done', 'skipped'] as const) {
      const installationId = randomUUID();
      const token = `ExpoPushToken[${randomUUID()}]`;
      await db.insert(notificationDevices).values({
        installationId,
        userId: target.ctx.userId!,
        token,
        platform: 'ios',
        locale: 'en-US',
      });
      await db.insert(notificationDeliveries).values({
        id: randomUUID(),
        notificationUuid: target.detectionId,
        installationId,
        recipientId: target.ctx.userId!,
        token,
        locale: 'en-US',
        status,
        updatedAt: new Date(now.getTime() - (status === 'pending' || status === 'receipt' ? 25 * 60 * 60_000 : 1000)),
      });
    }
    const after = await readNotificationPushHealth(db, now);
    expect(after.updatedLast24h).toEqual({
      ...before.updatedLast24h,
      done: before.updatedLast24h.done + 1,
      skipped: before.updatedLast24h.skipped + 1,
    });
    expect(after.outstanding).toEqual({
      pending: before.outstanding.pending + 1,
      receipt: before.outstanding.receipt + 1,
    });
    expect(after.oldestOutstandingUpdateAgeSeconds).toBeGreaterThanOrEqual(25 * 60 * 60);
  });

  it('dry-runs replay without writes, then applies through normal expired-device validation', async () => {
    const target = await completedWall();
    await finishSprayDetection(db, target.detectionId, target.attemptToken, proposal);
    const boss = await startJobQueue();
    await notifySprayDetectionCompleted(boss, target.detectionId);
    const installationId = randomUUID();
    const token = `ExpoPushToken[${randomUUID()}]`;
    // Born expired: the normal delivery driver must skip this device without sending.
    await db.insert(notificationDevices).values({
      installationId,
      userId: target.ctx.userId!,
      token,
      platform: 'ios',
      locale: 'en-US',
    });
    const deliveryId = randomUUID();
    await db.insert(notificationDeliveries).values({
      id: deliveryId,
      notificationUuid: target.detectionId,
      installationId,
      recipientId: target.ctx.userId!,
      token,
      locale: 'en-US',
      updatedAt: new Date('1900-01-01T00:00:00Z'),
    });
    const transport = vi.fn();
    vi.stubGlobal('fetch', transport);
    expect(await replayNotificationPushDeliveries(1, null)).toEqual({
      selected: 1,
      attempted: 0,
      deferred: 0,
      retryableErrors: 0,
      statuses: { pending: 1, receipt: 0, done: 0, skipped: 0, missing: 0 },
    });
    const [unchanged] = await db.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, deliveryId));
    expect(unchanged.status).toBe('pending');
    expect(unchanged.updatedAt).toEqual(new Date('1900-01-01T00:00:00Z'));
    expect(await replayNotificationPushDeliveries(1, boss)).toEqual({
      selected: 1,
      attempted: 1,
      deferred: 0,
      retryableErrors: 0,
      statuses: { pending: 0, receipt: 0, done: 0, skipped: 1, missing: 0 },
    });
    expect(transport).not.toHaveBeenCalled();
    const [skipped] = await db.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, deliveryId));
    expect(skipped.status).toBe('skipped');
  });
});
