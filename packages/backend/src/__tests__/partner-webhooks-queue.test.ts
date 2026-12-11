import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import type { JobInsert } from 'pg-boss';
import { oauthAccessToken } from '@boardsesh/db/schema/auth';
import { oauthClientWebhooks, partnerWebhookOutbox, webhookDeliveries } from '@boardsesh/db/schema/app';
import { PARTNER_WEBHOOK_DELIVERY_QUEUE, initializeJobQueueSchema } from '@boardsesh/db/job-queue-schema';
import { db } from '../db/client';
import { requireJobQueue, startJobQueue, stopJobQueue } from '../services/job-queue';
import { createApp, createUser, attachPartnerState } from '../auth/partner/__tests__/revocation-fixtures';
import { encryptWebhookSecret } from '../services/partner-webhooks/crypto';
import {
  deliverPartnerWebhook,
  relayPartnerWebhookEvents,
  scheduleNextAttempt,
} from '../services/partner-webhooks/worker';

/**
 * The ledger schedules every attempt by inserting a pg-boss job in its own
 * transaction. These run against a real pg-boss, so they prove the job and
 * the ledger row commit, and roll back, together.
 */
const RESOURCE = 'https://api.boardsesh.com/v1';

beforeAll(async () => {
  const client = postgres(process.env.DATABASE_URL!, { max: 1 });
  try {
    await initializeJobQueueSchema(drizzle(client));
  } finally {
    await client.end();
  }
  await startJobQueue();
  await requireJobQueue().deleteAllJobs(PARTNER_WEBHOOK_DELIVERY_QUEUE);
});
afterAll(() => stopJobQueue());
beforeEach(async () => {
  vi.stubEnv('PARTNER_OAUTH_SECRETS', '1:partner-webhooks-test-secret-with-more-than-32-bytes');
  await db.delete(partnerWebhookOutbox);
  await db.delete(webhookDeliveries);
});
afterEach(() => vi.unstubAllEnvs());

async function connectedApp() {
  const owner = await createUser('webhook-queue-owner');
  const climber = await createUser('webhook-queue-climber');
  const clientId = await createApp(owner);
  const connection = await attachPartnerState(climber, clientId);
  await db
    .update(oauthAccessToken)
    .set({ scopes: ['logbook:read', 'workouts:read'], resources: [RESOURCE] })
    .where(eq(oauthAccessToken.id, connection.accessTokenId));
  await db.insert(oauthClientWebhooks).values({
    clientId,
    url: 'https://hooks.example.com/events',
    events: ['logbook.changed', 'workout.completed', 'connection.revoked'],
    secret: encryptWebhookSecret('signing-secret'),
  });
  return { owner, ...connection };
}

describe('partner webhook jobs on a real queue', () => {
  it('relays a delivery and its job in one commit, in the app group with short retention', async () => {
    const app = await connectedApp();
    await db.insert(partnerWebhookOutbox).values({
      clientId: app.clientId,
      connectionId: app.connectionId,
      connectionGeneration: 0,
      type: 'workout.completed',
      workoutId: `wk_${randomUUID()}`,
      subject: 'usr_queue',
    });
    await relayPartnerWebhookEvents(requireJobQueue());
    const [delivery] = await db.select().from(webhookDeliveries).where(eq(webhookDeliveries.clientId, app.clientId));
    const job = await requireJobQueue().getJobById(PARTNER_WEBHOOK_DELIVERY_QUEUE, delivery.id);
    expect(job).toMatchObject({
      state: 'created',
      data: { deliveryId: delivery.id },
      groupId: app.clientId,
      priority: 0,
      deleteAfterSeconds: 3_600,
    });
  });

  it('schedules a retry as a new job the ledger names, at the planned time', async () => {
    const app = await connectedApp();
    const id = randomUUID();
    await db.insert(webhookDeliveries).values({
      id,
      eventId: randomUUID(),
      clientId: app.clientId,
      connectionId: app.connectionId,
      connectionGeneration: 0,
      endpointVersion: 1,
      event: 'logbook.changed',
      rawBody: '{}',
    });
    await deliverPartnerWebhook(id, {
      boss: requireJobQueue(),
      jobId: id,
      send: async () => ({ status: 503, retryAfterSeconds: null }),
    });
    const [delivery] = await db.select().from(webhookDeliveries).where(eq(webhookDeliveries.id, id));
    expect(delivery).toMatchObject({ status: 'retrying', attempts: 1 });
    const job = await requireJobQueue().getJobById(PARTNER_WEBHOOK_DELIVERY_QUEUE, delivery.jobId!);
    expect(job).toMatchObject({ state: 'created', data: { deliveryId: id } });
    expect(job!.startAfter.getTime()).toBe(delivery.nextAttemptAt!.getTime());
  });

  it('leaves no job behind when the ledger write rolls back', async () => {
    const app = await connectedApp();
    const id = randomUUID();
    await db.insert(webhookDeliveries).values({
      id,
      eventId: randomUUID(),
      clientId: app.clientId,
      connectionId: app.connectionId,
      connectionGeneration: 0,
      endpointVersion: 1,
      event: 'logbook.changed',
      rawBody: '{}',
    });
    const [delivery] = await db.select().from(webhookDeliveries).where(eq(webhookDeliveries.id, id));
    const real = requireJobQueue();
    const inserted: string[] = [];
    const recording = {
      insert: (name: string, jobs: JobInsert[], options?: Parameters<typeof real.insert>[2]) => {
        inserted.push(...jobs.map((job) => job.id!));
        return real.insert(name, jobs, options);
      },
    };
    await expect(
      db.transaction(async (transaction) => {
        await scheduleNextAttempt(transaction, recording, delivery, new Date(Date.now() + 60_000), 'deferral');
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    expect(inserted).toHaveLength(1);
    expect(await real.getJobById(PARTNER_WEBHOOK_DELIVERY_QUEUE, inserted[0])).toBeNull();
    const [after] = await db.select().from(webhookDeliveries).where(eq(webhookDeliveries.id, id));
    expect(after).toMatchObject({ jobId: null, deferrals: 0 });
  });
});
