import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { oauthAccessToken, oauthConnections, users } from '@boardsesh/db/schema/auth';
import {
  appWorkouts,
  boardSessions,
  boardseshTicks,
  oauthClientWebhooks,
  partnerWebhookDebounce,
  partnerWebhookEndpointState,
  partnerWebhookFeedState,
  partnerWebhookOutbox,
  partnerWorkoutResultDebounce,
  webhookDeliveries,
} from '@boardsesh/db/schema/app';
import { db } from '../db/client';
import { createApp, createUser, attachPartnerState } from '../auth/partner/__tests__/revocation-fixtures';
import { encryptWebhookSecret } from '../services/partner-webhooks/crypto';
import { enqueuePartnerWebhookEvent } from '../services/partner-webhooks/events';
import {
  deliverPartnerWebhook,
  disableFailingPartnerWebhooks,
  prunePartnerWebhookHistory,
  reconcilePartnerWebhookJobs,
  relayPartnerWebhookEvents,
  reportFailingPartnerWebhooks,
  resetPartnerWebhookAlertForTests,
  startPartnerWebhooks,
  webhookResponseAction,
} from '../services/partner-webhooks/worker';
import { logger } from '../utils/logger';
import {
  enqueueOwnedWebhookTest,
  rotateOwnedWebhookSecret,
  updateOwnedWebhook,
} from '../services/partner-webhooks/settings';
import type { PartnerDatabase } from '../auth/partner/tables';
import { produceLogbookWebhookEvents } from '../services/partner-webhooks/logbook';
import { readLogbookFeedState } from '../services/logbook-feed';
import { completeSessionAppWorkouts } from '../services/public-api/workout-lifecycle';
import { buildWorkoutResults } from '../services/public-api/workout-results';
import { markSessionWorkoutResultsChanged } from '../services/partner-webhooks/workout-results-changed';
import type { JobInsert, PgBoss } from 'pg-boss';
import type { WebhookResponse } from '../services/partner-webhooks/transport';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { sessionWorkoutMutations } from '../graphql/resolvers/sessions/session-workouts';

vi.mock('../utils/redis-rate-limiter', () => ({
  checkRateLimitRedis: vi.fn().mockResolvedValue(undefined),
}));

const RESOURCE = 'https://api.boardsesh.com/v1';
const recentSignIn = () => ({ authenticatedAtMs: Date.now(), linkGuarded: true });

async function fixture(owner?: string) {
  const developer = owner ?? (await createUser('webhook-owner'));
  const climber = await createUser('webhook-climber');
  const clientId = await createApp(developer);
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
  return { owner: developer, climber, ...connection };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;

async function pendingDelivery(
  state: Fixture,
  event = 'logbook.changed',
  endpointVersion = 1,
  values: Partial<typeof webhookDeliveries.$inferInsert> = {},
) {
  const id = randomUUID();
  await db.insert(webhookDeliveries).values({
    id,
    eventId: randomUUID(),
    clientId: state.clientId,
    connectionId: state.connectionId,
    connectionGeneration: 0,
    endpointVersion,
    event,
    rawBody: JSON.stringify({ id: `evt_${randomUUID()}`, type: event, user: 'usr_test' }),
    ...values,
  });
  return id;
}

const reply = (status: number, retryAfterSeconds: number | null = null): WebhookResponse => ({
  status,
  retryAfterSeconds,
});
function fakeBoss() {
  const insert = vi.fn<(name: string, jobs: JobInsert[]) => Promise<null>>().mockResolvedValue(null);
  return { insert };
}
async function readDelivery(id: string) {
  const [delivery] = await db.select().from(webhookDeliveries).where(eq(webhookDeliveries.id, id));
  return delivery;
}
async function readSettings(clientId: string) {
  const [settings] = await db.select().from(oauthClientWebhooks).where(eq(oauthClientWebhooks.clientId, clientId));
  return settings;
}
async function readEndpointState(clientId: string) {
  const [state] = await db
    .select()
    .from(partnerWebhookEndpointState)
    .where(eq(partnerWebhookEndpointState.clientId, clientId));
  return state;
}

describe('durable partner webhook lifecycle', () => {
  beforeEach(async () => {
    vi.stubEnv('PARTNER_OAUTH_SECRETS', '1:partner-webhooks-test-secret-with-more-than-32-bytes');
    await db.delete(partnerWebhookOutbox);
    await db.delete(webhookDeliveries);
  });
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    [204, 'delivered'],
    [410, 'disable'],
    [408, 'retry'],
    [429, 'retry'],
    [503, 'retry'],
    [401, 'failed'],
    [302, 'failed'],
  ] as const)('classifies HTTP %s', (status, action) => expect(webhookResponseAction(status)).toBe(action));

  it('sends stable bytes and delivery ids across transient retries, scheduled by the ledger', async () => {
    const state = await fixture();
    const id = await pendingDelivery(state);
    const boss = fakeBoss();
    const send = vi.fn().mockResolvedValueOnce(reply(503)).mockResolvedValue(reply(204));
    const before = Date.now();
    await deliverPartnerWebhook(id, { boss, send, jobId: id });
    const retrying = await readDelivery(id);
    expect(retrying).toMatchObject({ status: 'retrying', attempts: 1, lastStatusCode: 503 });
    // The first retry waits 120–240 s, on a new job the ledger now names.
    const [job] = boss.insert.mock.calls[0][1];
    expect(job.id).toBe(retrying.jobId);
    expect(job.id).not.toBe(id);
    expect((job.startAfter as Date).getTime()).toBeGreaterThanOrEqual(before + 120_000);
    expect((job.startAfter as Date).getTime()).toBeLessThanOrEqual(Date.now() + 240_000);
    // The old job waking again is stale and sends nothing.
    await deliverPartnerWebhook(id, { boss, send, jobId: id });
    expect(send).toHaveBeenCalledTimes(1);
    await deliverPartnerWebhook(id, { boss, send, jobId: retrying.jobId! });
    expect(send.mock.calls[0][1]).toBe(send.mock.calls[1][1]);
    expect(send.mock.calls[0][2]['Boardsesh-Delivery-Id']).toBe(id);
    expect(await readDelivery(id)).toMatchObject({ status: 'delivered', attempts: 2, lastStatusCode: 204 });
  });
  it('suppresses retired generations and preserves their advisory revocation after reconnect', async () => {
    const state = await fixture();
    const ordinary = await pendingDelivery(state);
    const revoked = await pendingDelivery(state, 'connection.revoked');
    await db
      .update(oauthConnections)
      .set({ generation: 1, revokedAt: new Date() })
      .where(eq(oauthConnections.id, state.connectionId));
    await db.update(oauthConnections).set({ revokedAt: null }).where(eq(oauthConnections.id, state.connectionId));
    const send = vi.fn().mockResolvedValue(reply(204));
    await deliverPartnerWebhook(ordinary, { boss: fakeBoss(), send });
    await deliverPartnerWebhook(revoked, { boss: fakeBoss(), send });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][2]['Boardsesh-Event']).toBe('connection.revoked');
  });
  it('atomically revokes workouts and records password-reset events, including rollback', async () => {
    const state = await fixture();
    const workoutId = `wk_${randomUUID()}`;
    await db.insert(appWorkouts).values({
      id: workoutId,
      clientId: state.clientId,
      userId: state.climber,
      connectionId: state.connectionId,
      connectionGeneration: 0,
      externalRef: workoutId,
      title: 'Private plan',
      spec: {},
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    await expect(
      db.transaction(async (transaction) => {
        await transaction.execute(sql`select public.partner_revoke_user(${state.climber})`);
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    let [workout] = await db.select().from(appWorkouts).where(eq(appWorkouts.id, workoutId));
    expect(workout.status).toBe('created');
    await db.execute(sql`select public.partner_revoke_user(${state.climber})`);
    [workout] = await db.select().from(appWorkouts).where(eq(appWorkouts.id, workoutId));
    expect(workout.status).toBe('revoked');
    const [event] = await db
      .select()
      .from(partnerWebhookOutbox)
      .where(eq(partnerWebhookOutbox.connectionId, state.connectionId));
    expect(event).toMatchObject({ type: 'connection.revoked', endpointVersion: 1, connectionGeneration: 0 });
    expect(event).not.toHaveProperty('spec');
  });
  it('keeps revocation after deleting the climber without retaining their account id', async () => {
    const state = await fixture();
    await db.delete(users).where(eq(users.id, state.climber));
    const [event] = await db
      .select()
      .from(partnerWebhookOutbox)
      .where(eq(partnerWebhookOutbox.connectionId, state.connectionId));
    expect(event.type).toBe('connection.revoked');
    expect(event.subject).toMatch(/^usr_/);
    expect(JSON.stringify(event)).not.toContain(state.climber);
  });
  it('does not let a stale 410 response disable a newer endpoint or cancel its jobs', async () => {
    const state = await fixture();
    const oldId = await pendingDelivery(state);
    let newId = '';
    await deliverPartnerWebhook(oldId, {
      boss: fakeBoss(),
      send: async () => {
        await db
          .update(oauthClientWebhooks)
          .set({ version: 2, url: 'https://new.example.com/events' })
          .where(eq(oauthClientWebhooks.clientId, state.clientId));
        newId = await pendingDelivery(state, 'logbook.changed', 2);
        return reply(410);
      },
    });
    expect((await readSettings(state.clientId)).enabled).toBe(true);
    expect((await readDelivery(newId)).status).toBe('pending');
  });
  it('does not blame the endpoint for a missing local signing key', async () => {
    const state = await fixture();
    const id = await pendingDelivery(state);
    vi.stubEnv('PARTNER_OAUTH_SECRETS', '2:different-key-with-at-least-thirty-two-bytes');
    const send = vi.fn();
    const boss = fakeBoss();
    await deliverPartnerWebhook(id, { boss, send });
    expect(await readDelivery(id)).toMatchObject({ status: 'retrying', lastError: 'signing_unavailable' });
    expect(boss.insert).toHaveBeenCalledOnce();
    expect((await readSettings(state.clientId)).failingSince).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });
  it('settles the tenth signing failure without blaming the partner, then lets its owner recover', async () => {
    const state = await fixture();
    const id = await pendingDelivery(state);
    await db.update(webhookDeliveries).set({ attempts: 9 }).where(eq(webhookDeliveries.id, id));
    await db
      .update(oauthClientWebhooks)
      .set({ previousSecretExpiresAt: new Date(Date.now() + 60_000) })
      .where(eq(oauthClientWebhooks.clientId, state.clientId));
    vi.stubEnv('PARTNER_OAUTH_SECRETS', '2:different-key-with-at-least-thirty-two-bytes');
    const send = vi.fn().mockResolvedValue(reply(204));
    await deliverPartnerWebhook(id, { boss: fakeBoss(), send });
    expect(await readDelivery(id)).toMatchObject({
      attempts: 10,
      status: 'failed',
      lastError: 'signing_unavailable',
      settledAt: expect.any(Date),
    });
    await rotateOwnedWebhookSecret(db as unknown as PartnerDatabase, state.owner, state.clientId, recentSignIn());
    await deliverPartnerWebhook(await pendingDelivery(state), { boss: fakeBoss(), send });
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('reseals a readable current key and signs when the overlap key is unavailable', async () => {
    const state = await fixture();
    await db
      .update(oauthClientWebhooks)
      .set({ previousSecret: 'unavailable', previousSecretExpiresAt: new Date(Date.now() + 60_000) })
      .where(eq(oauthClientWebhooks.clientId, state.clientId));
    vi.stubEnv(
      'PARTNER_OAUTH_SECRETS',
      '2:different-key-with-at-least-thirty-two-bytes,1:partner-webhooks-test-secret-with-more-than-32-bytes',
    );
    const send = vi.fn().mockResolvedValue(reply(204));
    await deliverPartnerWebhook(await pendingDelivery(state), { boss: fakeBoss(), send });
    expect(send.mock.calls[0][2]['Boardsesh-Signature'].split(',')).toHaveLength(2);
    expect((await readSettings(state.clientId)).secret).toMatch(/^wh1\.2\./);
  });
  it('preserves all 24 hours of the previous secret and rejects repeated rotation', async () => {
    const state = await fixture();
    const database = db as unknown as PartnerDatabase;
    const first = await rotateOwnedWebhookSecret(database, state.owner, state.clientId, recentSignIn());
    expect(first.secret).toBeTruthy();
    await expect(rotateOwnedWebhookSecret(database, state.owner, state.clientId, recentSignIn())).rejects.toThrow(
      'Rotate again after',
    );
    const settings = await readSettings(state.clientId);
    expect(settings.previousSecretExpiresAt!.getTime()).toBeGreaterThan(Date.now() + 23 * 3_600_000);
  });
  it('keeps queued events when Save is a semantic no-op', async () => {
    const state = await fixture();
    await db
      .update(oauthClientWebhooks)
      .set({ url: 'https://8.8.8.8/events' })
      .where(eq(oauthClientWebhooks.clientId, state.clientId));
    const id = await pendingDelivery(state);
    const result = await updateOwnedWebhook(
      db as unknown as PartnerDatabase,
      state.owner,
      {
        clientId: state.clientId,
        url: 'https://8.8.8.8/events',
        enabled: true,
        events: ['connection.revoked', 'workout.completed', 'logbook.changed'],
      },
      recentSignIn(),
    );
    expect(result.secret).toBeNull();
    expect((await readDelivery(id)).status).toBe('pending');
    expect((await readSettings(state.clientId)).version).toBe(1);
  });
  it('lets the owner disable an unreachable endpoint without DNS', async () => {
    const state = await fixture();
    await db
      .update(oauthClientWebhooks)
      .set({ url: 'https://unreachable.example.invalid/hook' })
      .where(eq(oauthClientWebhooks.clientId, state.clientId));
    const result = await updateOwnedWebhook(
      db as unknown as PartnerDatabase,
      state.owner,
      {
        clientId: state.clientId,
        url: 'https://unreachable.example.invalid/hook',
        enabled: false,
        events: ['logbook.changed', 'workout.completed', 'connection.revoked'],
      },
      recentSignIn(),
    );
    expect(result.settings.enabled).toBe(false);
  });
  it.each(['off', 'hold'])('does not claim jobs in %s mode', async (mode) => {
    vi.stubEnv('PARTNER_OAUTH_MODE', mode);
    const work = vi.fn();
    await startPartnerWebhooks({ work, schedule: vi.fn() } as unknown as PgBoss);
    expect(work).not.toHaveBeenCalled();
  });
  it('runs real deliveries and console checks on separate workers, one attempt in flight per app', async () => {
    vi.stubEnv('PARTNER_OAUTH_MODE', 'open');
    const work = vi.fn();
    await startPartnerWebhooks({ work, schedule: vi.fn() } as unknown as PgBoss);
    const deliveryWorkers = work.mock.calls.slice(1).map(([, options]) => options);
    expect(deliveryWorkers).toEqual([
      expect.objectContaining({ localConcurrency: 8, groupConcurrency: 1, minPriority: 0 }),
      expect.objectContaining({ localConcurrency: 3, groupConcurrency: 1, maxPriority: -1 }),
    ]);
  });
  it('derives logbook permission from live credentials, not the empty connection scope cache', async () => {
    const state = await fixture();
    await db.delete(partnerWebhookFeedState);
    await db.delete(partnerWebhookDebounce);
    await produceLogbookWebhookEvents();
    const events = await db
      .select()
      .from(partnerWebhookOutbox)
      .where(and(eq(partnerWebhookOutbox.clientId, state.clientId), eq(partnerWebhookOutbox.type, 'logbook.changed')));
    expect(events).toHaveLength(1);
    await produceLogbookWebhookEvents();
    const again = await db
      .select()
      .from(partnerWebhookOutbox)
      .where(and(eq(partnerWebhookOutbox.clientId, state.clientId), eq(partnerWebhookOutbox.type, 'logbook.changed')));
    expect(again).toHaveLength(1);
    await db.update(oauthAccessToken).set({ revoked: new Date() }).where(eq(oauthAccessToken.id, state.accessTokenId));
    const id = await pendingDelivery(state);
    const send = vi.fn();
    await deliverPartnerWebhook(id, { boss: fakeBoss(), send });
    expect(send).not.toHaveBeenCalled();
  });
  it('reaches the next climber after a 3,000-change import in one producer invocation', async () => {
    const first = await fixture();
    const second = await fixture();
    await db.delete(partnerWebhookFeedState);
    await produceLogbookWebhookEvents();
    await db.delete(partnerWebhookDebounce);
    await db.delete(partnerWebhookOutbox);
    await db.execute(
      sql`insert into logbook_changes (user_id, tick_uuid) select ${first.climber}, tick::text from generate_series(1,3000) tick`,
    );
    const [secondChange] = await db.execute<{ txid: string }>(
      sql`insert into logbook_changes (user_id, tick_uuid) values (${second.climber}, 'next-tick') returning txid::text as txid`,
    );
    // Other workers can hold PostgreSQL's cluster-wide horizon below these committed changes.
    const deadline = Date.now() + 5000;
    for (;;) {
      const { horizon } = await db.transaction(readLogbookFeedState);
      if (BigInt(horizon) > BigInt(secondChange.txid)) break;
      if (Date.now() >= deadline)
        throw new Error(`Logbook horizon ${horizon} did not pass inserted change ${secondChange.txid}`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await produceLogbookWebhookEvents();
    const events = await db.select().from(partnerWebhookOutbox);
    expect(events.map((event) => event.clientId).sort()).toEqual([first.clientId, second.clientId].sort());
  });

  it('relays queued jobs even when the producer cursor cannot be read', async () => {
    const state = await fixture();
    await db.delete(partnerWebhookFeedState);
    await produceLogbookWebhookEvents();
    await db.update(partnerWebhookFeedState).set({ txid: 'unreadable' });
    vi.stubEnv('PARTNER_OAUTH_MODE', 'open');
    const work = vi.fn();
    const insert = vi.fn();
    await startPartnerWebhooks({ work, insert, schedule: vi.fn() } as unknown as PgBoss);
    const maintain = work.mock.calls[0][1] as () => Promise<void>;
    try {
      await expect(maintain()).rejects.toThrow('Partner webhook maintenance failed');
      expect(insert).toHaveBeenCalledWith(
        expect.any(String),
        expect.arrayContaining([expect.objectContaining({ group: { id: state.clientId }, priority: 0 })]),
        expect.anything(),
      );
    } finally {
      await db.delete(partnerWebhookFeedState);
    }
  });
  it('discards pre-edit outbox events and keeps enqueue rollback atomic', async () => {
    const state = await fixture();
    await db.transaction((transaction) =>
      enqueuePartnerWebhookEvent(transaction, {
        clientId: state.clientId,
        connectionId: state.connectionId,
        connectionGeneration: 0,
        type: 'logbook.changed',
      }),
    );
    await db.update(oauthClientWebhooks).set({ version: 2 }).where(eq(oauthClientWebhooks.clientId, state.clientId));
    const insert = vi.fn();
    await relayPartnerWebhookEvents({ insert } as unknown as PgBoss);
    expect(insert).not.toHaveBeenCalled();
    const count = (
      await db.select().from(partnerWebhookOutbox).where(eq(partnerWebhookOutbox.clientId, state.clientId))
    ).length;
    await expect(
      db.transaction(async (transaction) => {
        await enqueuePartnerWebhookEvent(transaction, {
          clientId: state.clientId,
          connectionId: state.connectionId,
          connectionGeneration: 0,
          type: 'logbook.changed',
        });
        throw new Error('rollback');
      }),
    ).rejects.toThrow();
    expect(
      (await db.select().from(partnerWebhookOutbox).where(eq(partnerWebhookOutbox.clientId, state.clientId))).length,
    ).toBe(count);
  });
  it('replaces an exhausted queue job with a fresh job the ledger names, in the partner group with capped backoff', async () => {
    const state = await fixture();
    const id = await pendingDelivery(state);
    await db
      .update(webhookDeliveries)
      .set({ createdAt: new Date(Date.now() - 120_000), attempts: 5 })
      .where(eq(webhookDeliveries.id, id));
    const boss = {
      getJobById: vi.fn().mockResolvedValue({ state: 'failed', data: {}, retryCount: 9 }),
      deleteJob: vi.fn(),
      insert: vi.fn(),
    };
    const before = Date.now();
    await reconcilePartnerWebhookJobs(boss as unknown as PgBoss);
    expect(boss.getJobById).toHaveBeenCalledWith(expect.any(String), id, expect.anything());
    expect(boss.deleteJob).toHaveBeenCalledOnce();
    const [, [job]] = boss.insert.mock.calls[0] as [string, JobInsert[]];
    const delivery = await readDelivery(id);
    expect(job).toMatchObject({
      id: delivery.jobId,
      data: { deliveryId: id, recoveryAttempt: 10 },
      group: { id: state.clientId },
    });
    expect((job.startAfter as Date).getTime()).toBeGreaterThanOrEqual(before + 32_000_000);
    expect((job.startAfter as Date).getTime()).toBeLessThanOrEqual(Date.now() + 32_000_000);
  });

  it('alerts at most once an hour while an enabled endpoint has failed for over 48 hours', async () => {
    const state = await fixture();
    const errorLine = vi.spyOn(logger, 'error').mockImplementation(() => logger);
    // logger.error is overloaded; these lines are always (message, fields).
    const errorCalls = () => errorLine.mock.calls as unknown as Array<[string, { client_ids?: string[] }]>;
    const alertsNaming = (clientId: string) =>
      errorCalls().filter(
        ([message, fields]) =>
          message === '[PartnerWebhooks] Endpoint failing for over 48 hours' &&
          (fields.client_ids ?? []).includes(clientId),
      ).length;
    const failingFor = (hours: number) =>
      db
        .update(oauthClientWebhooks)
        .set({ failingSince: new Date(Date.now() - hours * 3_600_000), lastFailureAt: new Date() })
        .where(eq(oauthClientWebhooks.clientId, state.clientId));
    try {
      await failingFor(47);
      resetPartnerWebhookAlertForTests();
      await reportFailingPartnerWebhooks(db);
      expect(alertsNaming(state.clientId)).toBe(0);

      await failingFor(49);
      resetPartnerWebhookAlertForTests();
      await reportFailingPartnerWebhooks(db);
      expect(alertsNaming(state.clientId)).toBe(1);
      expect(errorCalls().at(-1)?.[1]).toEqual(
        expect.objectContaining({ endpoints: expect.any(Number), error: expect.any(Error) }),
      );
      await reportFailingPartnerWebhooks(db);
      expect(alertsNaming(state.clientId)).toBe(1);
      await reportFailingPartnerWebhooks(db, new Date(Date.now() + 3_600_000));
      expect(alertsNaming(state.clientId)).toBe(2);
    } finally {
      errorLine.mockRestore();
      resetPartnerWebhookAlertForTests();
    }
  });

  it('disables after three failing days and prunes only terminal history', async () => {
    const state = await fixture();
    await db
      .update(oauthClientWebhooks)
      .set({ failingSince: new Date(Date.now() - 4 * 86_400_000) })
      .where(eq(oauthClientWebhooks.clientId, state.clientId));
    const notify = vi.fn().mockResolvedValue(undefined);
    await disableFailingPartnerWebhooks(db, notify);
    expect(notify).not.toHaveBeenCalled();
    await db
      .update(oauthClientWebhooks)
      .set({ lastFailureAt: new Date() })
      .where(eq(oauthClientWebhooks.clientId, state.clientId));
    await disableFailingPartnerWebhooks(db, notify);
    expect(notify).toHaveBeenCalled();
    const pending = await pendingDelivery(state);
    const terminal = await pendingDelivery(state);
    await db
      .update(webhookDeliveries)
      .set({ createdAt: new Date(Date.now() - 40 * 86_400_000) })
      .where(inArrayIds([pending, terminal]));
    await db
      .update(webhookDeliveries)
      .set({ status: 'failed', settledAt: new Date(Date.now() - 31 * 86_400_000) })
      .where(eq(webhookDeliveries.id, terminal));
    await prunePartnerWebhookHistory();
    expect(await db.select().from(webhookDeliveries).where(eq(webhookDeliveries.id, pending))).toHaveLength(1);
    expect(await db.select().from(webhookDeliveries).where(eq(webhookDeliveries.id, terminal))).toHaveLength(0);
  });
});

describe('partner webhook delivery fairness', () => {
  beforeEach(async () => {
    vi.stubEnv('PARTNER_OAUTH_SECRETS', '1:partner-webhooks-test-secret-with-more-than-32-bytes');
    vi.stubEnv('PARTNER_WEBHOOK_FAIRNESS_MODE', 'enforce');
    await db.delete(partnerWebhookOutbox);
    await db.delete(webhookDeliveries);
  });
  afterEach(() => vi.unstubAllEnvs());

  it('holds one attempt in flight per app and defers the next without spending an attempt', async () => {
    const state = await fixture();
    const first = await pendingDelivery(state);
    const second = await pendingDelivery(state);
    const boss = fakeBoss();
    const inner = vi.fn().mockResolvedValue(reply(204));
    await deliverPartnerWebhook(first, {
      boss,
      send: async () => {
        await deliverPartnerWebhook(second, { boss, send: inner });
        return reply(204);
      },
    });
    expect(inner).not.toHaveBeenCalled();
    const deferred = await readDelivery(second);
    expect(deferred).toMatchObject({ status: 'pending', attempts: 0, deferrals: 1 });
    // Back within the transport deadline plus jitter, not after a retry backoff.
    expect(deferred.nextAttemptAt!.getTime()).toBeLessThanOrEqual(Date.now() + 7_000);
    expect((await readEndpointState(state.clientId)).leaseUntil).toBeNull();
    // Every attempt records how long it took.
    expect((await readDelivery(first)).lastElapsedMs).toEqual(expect.any(Number));
  });

  it('doubles the wait for a delivery refused again and again, so a backlog does not re-wake every few seconds', async () => {
    const state = await fixture();
    const clock = Date.now();
    await db.insert(partnerWebhookEndpointState).values({
      clientId: state.clientId,
      leaseUntil: new Date(clock + 15_000),
      leaseToken: randomUUID(),
    });
    const id = await pendingDelivery(state, 'logbook.changed', 1, { deferrals: 4 });
    await deliverPartnerWebhook(id, { boss: fakeBoss(), send: vi.fn(), now: () => clock, random: () => 0 });
    expect(await readDelivery(id)).toMatchObject({ deferrals: 5, nextAttemptAt: new Date(clock + 80_000) });
  });

  it('takes the slot back from a crashed attempt once its lease runs out, and releases only its own lease', async () => {
    const state = await fixture();
    const clock = Date.now();
    await db.insert(partnerWebhookEndpointState).values({
      clientId: state.clientId,
      leaseUntil: new Date(clock - 1),
      leaseToken: randomUUID(),
    });
    const send = vi.fn().mockResolvedValue(reply(204));
    await deliverPartnerWebhook(await pendingDelivery(state), { boss: fakeBoss(), send, now: () => clock });
    expect(send).toHaveBeenCalledOnce();
    // This attempt outlives its lease and another attempt takes the slot meanwhile.
    const successor = randomUUID();
    await deliverPartnerWebhook(await pendingDelivery(state), {
      boss: fakeBoss(),
      now: () => clock,
      send: async () => {
        await db
          .update(partnerWebhookEndpointState)
          .set({ leaseToken: successor, leaseUntil: new Date(clock + 15_000) })
          .where(eq(partnerWebhookEndpointState.clientId, state.clientId));
        return reply(204);
      },
    });
    expect(await readEndpointState(state.clientId)).toMatchObject({
      leaseToken: successor,
      leaseUntil: new Date(clock + 15_000),
    });
  });

  it("caps a developer's apps at two attempts in flight together", async () => {
    const first = await fixture();
    const second = await fixture(first.owner);
    const third = await fixture(first.owner);
    const other = await fixture();
    const [one, two, three, outside] = await Promise.all([
      pendingDelivery(first),
      pendingDelivery(second),
      pendingDelivery(third),
      pendingDelivery(other),
    ]);
    const boss = fakeBoss();
    const sent: string[] = [];
    const record = (id: string) => async () => {
      sent.push(id);
      return reply(204);
    };
    await deliverPartnerWebhook(one, {
      boss,
      send: async () => {
        sent.push(one);
        await deliverPartnerWebhook(two, {
          boss,
          send: async () => {
            sent.push(two);
            await deliverPartnerWebhook(three, { boss, send: record(three) });
            await deliverPartnerWebhook(outside, { boss, send: record(outside) });
            return reply(204);
          },
        });
        return reply(204);
      },
    });
    expect(sent).toEqual([one, two, outside]);
    expect(await readDelivery(three)).toMatchObject({ status: 'pending', attempts: 0 });
  });

  it('pauses an app after five answers slower than 4 s without escalating, and escalates on failing probes', async () => {
    const state = await fixture();
    let clock = Date.now();
    const slowOk = vi.fn(async () => {
      clock += 4_500;
      return reply(200);
    });
    await db
      .update(oauthClientWebhooks)
      .set({ failingSince: new Date(clock - 3_600_000), lastFailureAt: new Date(clock - 3_600_000) })
      .where(eq(oauthClientWebhooks.clientId, state.clientId));
    for (let attempt = 0; attempt < 5; attempt++)
      await deliverPartnerWebhook(await pendingDelivery(state), { boss: fakeBoss(), send: slowOk, now: () => clock });
    expect(slowOk).toHaveBeenCalledTimes(5);
    const paused = await readEndpointState(state.clientId);
    expect(paused).toMatchObject({ strikes: 5, pauseLevel: 0 });
    expect(paused.pausedUntil!.getTime()).toBe(clock + 60_000);
    // Delivered: any 2xx ends the failure streak, however slow.
    expect((await readSettings(state.clientId)).failingSince).toBeNull();
    const waiting = await pendingDelivery(state);
    await deliverPartnerWebhook(waiting, { boss: fakeBoss(), send: slowOk, now: () => clock });
    expect(slowOk).toHaveBeenCalledTimes(5);
    expect((await readDelivery(waiting)).nextAttemptAt!.getTime()).toBeGreaterThanOrEqual(clock + 60_000);
    // Failing probes escalate: 1 minute, then 2.
    const failing = vi.fn().mockResolvedValue(reply(503));
    clock += 61_000;
    await deliverPartnerWebhook(waiting, { boss: fakeBoss(), send: failing, now: () => clock });
    expect(await readEndpointState(state.clientId)).toMatchObject({
      pauseLevel: 1,
      pausedUntil: new Date(clock + 60_000),
    });
    clock += 61_000;
    await deliverPartnerWebhook(await pendingDelivery(state), { boss: fakeBoss(), send: failing, now: () => clock });
    expect(await readEndpointState(state.clientId)).toMatchObject({
      pauseLevel: 2,
      pausedUntil: new Date(clock + 120_000),
    });
    // A fast 2xx takes one strike off.
    clock += 121_000;
    await deliverPartnerWebhook(await pendingDelivery(state), {
      boss: fakeBoss(),
      send: async () => reply(204),
      now: () => clock,
    });
    expect((await readEndpointState(state.clientId)).strikes).toBe(4);
  });

  it('honours Retry-After on a 429 for the whole app, capped at an hour', async () => {
    const state = await fixture();
    const id = await pendingDelivery(state);
    const clock = Date.now();
    await deliverPartnerWebhook(id, { boss: fakeBoss(), send: async () => reply(429, 90_000), now: () => clock });
    const delivery = await readDelivery(id);
    expect(delivery).toMatchObject({ status: 'retrying', attempts: 1, lastStatusCode: 429 });
    expect(delivery.nextAttemptAt!.getTime()).toBeGreaterThanOrEqual(clock + 3_600_000);
    expect((await readEndpointState(state.clientId)).pausedUntil!.getTime()).toBe(clock + 3_600_000);
    const other = await pendingDelivery(state);
    const send = vi.fn();
    await deliverPartnerWebhook(other, { boss: fakeBoss(), send, now: () => clock + 1_000 });
    expect(send).not.toHaveBeenCalled();
  });

  it('defers an app whose delivery-time budget is spent until it refills', async () => {
    const state = await fixture();
    const clock = Date.now();
    await db
      .insert(partnerWebhookEndpointState)
      .values({ clientId: state.clientId, budgetMs: -10_000, budgetAt: new Date(clock) });
    const id = await pendingDelivery(state);
    const send = vi.fn();
    await deliverPartnerWebhook(id, { boss: fakeBoss(), send, now: () => clock, random: () => 0 });
    expect(send).not.toHaveBeenCalled();
    expect((await readDelivery(id)).nextAttemptAt!.getTime()).toBe(clock + 20_002);
    const charged = await pendingDelivery(state);
    await deliverPartnerWebhook(charged, {
      boss: fakeBoss(),
      send: async () => reply(204),
      now: () => clock + 28_000,
    });
    // 14,000 ms refilled, 100 ms (the minimum) spent.
    expect((await readEndpointState(state.clientId)).budgetMs).toBe(3_900);
  });

  it('observes without refusing by default, and computes nothing when off', async () => {
    vi.stubEnv('PARTNER_WEBHOOK_FAIRNESS_MODE', '');
    const state = await fixture();
    const clock = Date.now();
    await db
      .insert(partnerWebhookEndpointState)
      .values({ clientId: state.clientId, pausedUntil: new Date(clock + 60_000), strikes: 5 });
    const send = vi.fn().mockResolvedValue(reply(503));
    await deliverPartnerWebhook(await pendingDelivery(state), { boss: fakeBoss(), send, now: () => clock });
    expect(send).toHaveBeenCalledOnce();
    // Still computed and stored: the failed attempt escalated the pause.
    expect(await readEndpointState(state.clientId)).toMatchObject({ pauseLevel: 1, leaseUntil: null });
    vi.stubEnv('PARTNER_WEBHOOK_FAIRNESS_MODE', 'off');
    const other = await fixture();
    await deliverPartnerWebhook(await pendingDelivery(other), { boss: fakeBoss(), send, now: () => clock });
    expect(send).toHaveBeenCalledTimes(2);
    expect(await readEndpointState(other.clientId)).toBeUndefined();
    expect((await readSettings(other.clientId)).failingSince).not.toBeNull();
    // The 410 switch-off does not depend on the mode.
    await deliverPartnerWebhook(await pendingDelivery(other), { boss: fakeBoss(), send: async () => reply(410) });
    expect(await readSettings(other.clientId)).toMatchObject({ enabled: false, disabledReason: 'endpoint_gone' });
  });

  it('expires logbook and workout hints 72 hours after the event, never revocations', async () => {
    const state = await fixture();
    const old = new Date(Date.now() - 73 * 3_600_000);
    const send = vi.fn().mockResolvedValue(reply(204));
    const byCreation = await pendingDelivery(state, 'logbook.changed', 1, { createdAt: old });
    const byEvent = await pendingDelivery(state, 'workout.completed', 1, { eventOccurredAt: old });
    const revocation = await pendingDelivery(state, 'connection.revoked', 1, { createdAt: old, eventOccurredAt: old });
    for (const id of [byCreation, byEvent, revocation]) await deliverPartnerWebhook(id, { boss: fakeBoss(), send });
    expect(await readDelivery(byCreation)).toMatchObject({ status: 'failed', lastError: 'expired', attempts: 0 });
    expect(await readDelivery(byEvent)).toMatchObject({ status: 'failed', lastError: 'expired', attempts: 0 });
    expect(await readDelivery(revocation)).toMatchObject({ status: 'delivered' });
    expect(send).toHaveBeenCalledOnce();
    // Waiting in the outbox counts too.
    await db.insert(partnerWebhookOutbox).values([
      {
        clientId: state.clientId,
        connectionId: state.connectionId,
        connectionGeneration: 0,
        type: 'logbook.changed',
        subject: 'usr_old',
        occurredAt: old,
      },
      {
        clientId: state.clientId,
        connectionId: `${state.connectionId}-revoked`,
        connectionGeneration: 0,
        type: 'connection.revoked',
        subject: 'usr_old',
        occurredAt: old,
      },
    ]);
    const boss = fakeBoss();
    await relayPartnerWebhookEvents(boss as unknown as PgBoss);
    const relayed = boss.insert.mock.calls.flatMap(([, jobs]) => jobs);
    expect(relayed).toHaveLength(1);
    const [created] = await db
      .select()
      .from(webhookDeliveries)
      .where(eq(webhookDeliveries.id, relayed[0].id as string));
    expect(created).toMatchObject({ event: 'connection.revoked', eventOccurredAt: old });
  });

  it('switches off only when one streak of failures spans 72 hours', async () => {
    const state = await fixture();
    const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);
    const notify = vi.fn().mockResolvedValue(undefined);
    const streak = (failingSince: Date | null, lastFailureAt: Date | null) =>
      db
        .update(oauthClientWebhooks)
        .set({ enabled: true, disabledReason: null, failingSince, lastFailureAt })
        .where(eq(oauthClientWebhooks.clientId, state.clientId));
    // Three 404s in one hour, fixed, then 72 quiet hours: the span is one hour.
    await streak(hoursAgo(74), hoursAgo(73));
    await disableFailingPartnerWebhooks(db, notify);
    expect((await readSettings(state.clientId)).enabled).toBe(true);
    // The production endpoint failing with 403 since 2026-11-26 02:40, last failure 2026-11-28 00:00:
    // a 45-hour span stays on, and goes off at its next failure.
    await streak(new Date('2026-11-26T02:40:00Z'), new Date('2026-11-28T00:00:00Z'));
    await disableFailingPartnerWebhooks(db, notify);
    expect((await readSettings(state.clientId)).enabled).toBe(true);
    await deliverPartnerWebhook(await pendingDelivery(state), { boss: fakeBoss(), send: async () => reply(403) });
    await disableFailingPartnerWebhooks(db, notify);
    expect(await readSettings(state.clientId)).toMatchObject({ enabled: false, disabledReason: 'three_days_failing' });
    expect(notify).toHaveBeenCalledOnce();
  });

  it('warns from 48 hours of failures and switches off once they span 72, then stops warning', async () => {
    const state = await fixture();
    const errorLine = vi.spyOn(logger, 'error').mockImplementation(() => logger);
    const warnedAbout = () =>
      (errorLine.mock.calls as unknown as Array<[string, { client_ids?: string[] }]>).filter(
        ([message, fields]) =>
          message === '[PartnerWebhooks] Endpoint failing for over 48 hours' &&
          (fields.client_ids ?? []).includes(state.clientId),
      ).length;
    const streak = (startedHoursAgo: number) =>
      db
        .update(oauthClientWebhooks)
        .set({ failingSince: new Date(Date.now() - startedHoursAgo * 3_600_000), lastFailureAt: new Date() })
        .where(eq(oauthClientWebhooks.clientId, state.clientId));
    try {
      await streak(60);
      await disableFailingPartnerWebhooks(db, vi.fn());
      resetPartnerWebhookAlertForTests();
      await reportFailingPartnerWebhooks(db);
      expect((await readSettings(state.clientId)).enabled).toBe(true);
      expect(warnedAbout()).toBe(1);
      await streak(80);
      await disableFailingPartnerWebhooks(db, vi.fn());
      resetPartnerWebhookAlertForTests();
      await reportFailingPartnerWebhooks(db);
      expect((await readSettings(state.clientId)).enabled).toBe(false);
      expect(warnedAbout()).toBe(1);
    } finally {
      errorLine.mockRestore();
      resetPartnerWebhookAlertForTests();
    }
  });

  it('keeps a recovered endpoint on: any 2xx, even a slow one, ends the streak', async () => {
    const state = await fixture();
    let clock = Date.now();
    await db
      .update(oauthClientWebhooks)
      .set({ failingSince: new Date(clock - 80 * 3_600_000), lastFailureAt: new Date(clock - 79 * 3_600_000) })
      .where(eq(oauthClientWebhooks.clientId, state.clientId));
    await deliverPartnerWebhook(await pendingDelivery(state), {
      boss: fakeBoss(),
      now: () => clock,
      send: async () => {
        clock += 2_500;
        return reply(200);
      },
    });
    await disableFailingPartnerWebhooks(db, vi.fn());
    expect(await readSettings(state.clientId)).toMatchObject({
      enabled: true,
      failingSince: null,
      lastFailureAt: null,
    });
  });

  it('records the failure streak on the same clock as the settled delivery', async () => {
    const state = await fixture();
    const clock = Date.parse('2026-12-01T10:00:00Z');
    const id = await pendingDelivery(state);
    await deliverPartnerWebhook(id, { boss: fakeBoss(), send: async () => reply(404), now: () => clock });
    const settings = await readSettings(state.clientId);
    expect(settings.failingSince).toEqual(new Date(clock));
    expect(settings.lastFailureAt).toEqual(new Date(clock));
    expect((await readDelivery(id)).settledAt).toEqual(new Date(clock));
  });

  it('relays round-robin across apps and holds an app at fifty open deliveries', async () => {
    const busy = await fixture();
    const quiet = await fixture();
    const occurredAt = new Date(Date.now() - 60_000);
    await db.insert(partnerWebhookOutbox).values(
      Array.from({ length: 120 }, (_, index) => ({
        clientId: busy.clientId,
        connectionId: busy.connectionId,
        connectionGeneration: 0,
        type: 'workout.completed',
        workoutId: `wk_${randomUUID()}`,
        subject: 'usr_busy',
        occurredAt: new Date(occurredAt.getTime() + index),
      })),
    );
    await db.insert(partnerWebhookOutbox).values({
      clientId: quiet.clientId,
      connectionId: quiet.connectionId,
      connectionGeneration: 0,
      type: 'workout.completed',
      workoutId: `wk_${randomUUID()}`,
      subject: 'usr_quiet',
      occurredAt: new Date(),
    });
    const boss = fakeBoss();
    const relayed = await relayPartnerWebhookEvents(boss as unknown as PgBoss);
    expect(relayed).toBe(51);
    const jobs = boss.insert.mock.calls.flatMap(([, batch]) => batch);
    expect(jobs.filter((job) => job.group?.id === quiet.clientId)).toHaveLength(1);
    expect(jobs.filter((job) => job.group?.id === busy.clientId)).toHaveLength(50);
    // Nothing more for the busy app until its deliveries drain; its events wait, unrelayed.
    expect(await relayPartnerWebhookEvents(boss as unknown as PgBoss)).toBe(0);
    const waiting = await db
      .select()
      .from(partnerWebhookOutbox)
      .where(and(eq(partnerWebhookOutbox.clientId, busy.clientId), sql`${partnerWebhookOutbox.relayedAt} is null`));
    expect(waiting).toHaveLength(70);
    // A test press still goes out at once, ahead of the waiting events.
    await enqueueOwnedWebhookTest(db as unknown as PartnerDatabase, busy.owner, busy.clientId);
    const testBoss = fakeBoss();
    expect(await relayPartnerWebhookEvents(testBoss as unknown as PgBoss)).toBe(1);
    expect(testBoss.insert.mock.calls[0][1]).toEqual([
      expect.objectContaining({ priority: -1, group: { id: `test:${busy.owner}` } }),
    ]);
  });

  it('coalesces waiting logbook hints for one connection into the oldest, keeping its place', async () => {
    const state = await fixture();
    const times = [3, 2, 1].map((minutes) => new Date(Date.now() - minutes * 60_000));
    for (const occurredAt of times)
      await db.insert(partnerWebhookOutbox).values({
        clientId: state.clientId,
        connectionId: state.connectionId,
        connectionGeneration: 0,
        type: 'logbook.changed',
        subject: 'usr_one',
        occurredAt,
      });
    const boss = fakeBoss();
    await relayPartnerWebhookEvents(boss as unknown as PgBoss);
    const deliveries = await db.select().from(webhookDeliveries).where(eq(webhookDeliveries.clientId, state.clientId));
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0].eventOccurredAt).toEqual(times[0]);
  });

  it('reconciles a deferred delivery: leaves a live job alone and replaces a lost one at its planned time', async () => {
    const state = await fixture();
    const planned = new Date(Date.now() + 600_000);
    const liveJob = randomUUID();
    const lostJob = randomUUID();
    const live = await pendingDelivery(state, 'logbook.changed', 1, {
      createdAt: new Date(Date.now() - 120_000),
      jobId: liveJob,
      nextAttemptAt: planned,
      nextReconcileAt: new Date(Date.now() - 1),
    });
    const lost = await pendingDelivery(state, 'logbook.changed', 1, {
      createdAt: new Date(Date.now() - 120_000),
      jobId: lostJob,
      nextAttemptAt: planned,
      nextReconcileAt: new Date(Date.now() - 1),
    });
    const boss = {
      getJobById: vi.fn(async (_queue: string, jobId: string) =>
        jobId === liveJob ? { state: 'created', data: {}, retryCount: 0, startAfter: planned } : null,
      ),
      deleteJob: vi.fn(),
      insert: vi.fn(),
    };
    await reconcilePartnerWebhookJobs(boss as unknown as PgBoss);
    expect(boss.deleteJob).not.toHaveBeenCalled();
    expect(await readDelivery(live)).toMatchObject({
      jobId: liveJob,
      nextReconcileAt: new Date(planned.getTime() + 60_000),
    });
    const [, [replacement]] = boss.insert.mock.calls[0] as [string, JobInsert[]];
    const repaired = await readDelivery(lost);
    expect(replacement).toMatchObject({ id: repaired.jobId, startAfter: planned });
    expect(repaired.jobId).not.toBe(lostJob);
  });

  it('keeps pruning past 500 rows in one run', async () => {
    const state = await fixture();
    const old = new Date(Date.now() - 40 * 86_400_000);
    await db.insert(webhookDeliveries).values(
      Array.from({ length: 1_200 }, () => ({
        eventId: randomUUID(),
        clientId: state.clientId,
        connectionId: state.connectionId,
        connectionGeneration: 0,
        endpointVersion: 1,
        event: 'logbook.changed',
        rawBody: '{}',
        status: 'delivered',
        createdAt: old,
        settledAt: old,
      })),
    );
    await prunePartnerWebhookHistory();
    expect(await db.select().from(webhookDeliveries).where(eq(webhookDeliveries.clientId, state.clientId))).toEqual([]);
  });
});

describe('partner webhook verification and console checks', () => {
  const database = db as unknown as PartnerDatabase;
  beforeEach(async () => {
    vi.stubEnv('PARTNER_OAUTH_SECRETS', '1:partner-webhooks-test-secret-with-more-than-32-bytes');
    await db.delete(partnerWebhookOutbox);
    await db.delete(webhookDeliveries);
  });
  afterEach(() => vi.unstubAllEnvs());

  async function relayOnly(boss = fakeBoss()) {
    await relayPartnerWebhookEvents(boss as unknown as PgBoss);
    return boss;
  }

  it('switches a new endpoint on only after a 2xx to a signed verification', async () => {
    const owner = await createUser('webhook-owner');
    const clientId = await createApp(owner);
    const saved = await updateOwnedWebhook(
      database,
      owner,
      { clientId, url: 'https://8.8.8.8/hooks', enabled: true, events: ['logbook.changed'] },
      recentSignIn(),
    );
    expect(saved.secret).toBeTruthy();
    expect(saved.settings).toMatchObject({ enabled: false, disabledReason: 'verification_pending' });
    await enqueueOwnedWebhookTest(database, owner, clientId);
    const boss = await relayOnly();
    const [job] = boss.insert.mock.calls[0][1];
    expect(job).toMatchObject({ priority: -1, group: { id: `test:${owner}` } });
    const [verification] = await db.select().from(webhookDeliveries).where(eq(webhookDeliveries.clientId, clientId));
    expect(verification.event).toBe('webhook.verification');
    // A refusal is recorded once and never retried; the endpoint stays off.
    const refuse = vi.fn().mockResolvedValue(reply(503));
    await deliverPartnerWebhook(verification.id, { boss: fakeBoss(), send: refuse });
    expect(await readDelivery(verification.id)).toMatchObject({ status: 'failed', attempts: 1 });
    expect((await readSettings(clientId)).enabled).toBe(false);
    expect((await readSettings(clientId)).failingSince).toBeNull();
    await enqueueOwnedWebhookTest(database, owner, clientId);
    await relayOnly();
    const [second] = await db
      .select()
      .from(webhookDeliveries)
      .where(and(eq(webhookDeliveries.clientId, clientId), eq(webhookDeliveries.status, 'pending')));
    const accept = vi.fn().mockResolvedValue(reply(204));
    await deliverPartnerWebhook(second.id, { boss: fakeBoss(), send: accept });
    expect(accept.mock.calls[0][2]['Boardsesh-Event']).toBe('webhook.verification');
    expect(accept.mock.calls[0][2]['Boardsesh-Signature']).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/);
    expect(await readSettings(clientId)).toMatchObject({ enabled: true, disabledReason: null });
  });

  it('asks for a new verification when the URL changes or the endpoint is switched back on', async () => {
    const state = await fixture();
    // An address literal needs no DNS.
    await db
      .update(oauthClientWebhooks)
      .set({ url: 'https://8.8.8.8/events' })
      .where(eq(oauthClientWebhooks.clientId, state.clientId));
    const edit = (url: string, enabled: boolean, events = ['logbook.changed', 'workout.completed']) =>
      updateOwnedWebhook(database, state.owner, { clientId: state.clientId, url, enabled, events }, recentSignIn());
    // Grandfathered and on: an event-list edit keeps it on.
    expect((await edit('https://8.8.8.8/events', true)).settings.enabled).toBe(true);
    expect((await edit('https://8.8.4.4/new', true)).settings).toMatchObject({
      enabled: false,
      disabledReason: 'verification_pending',
    });
    await db
      .update(oauthClientWebhooks)
      .set({ enabled: true, disabledReason: null, failingSince: new Date(Date.now() - 86_400_000) })
      .where(eq(oauthClientWebhooks.clientId, state.clientId));
    expect((await edit('https://8.8.4.4/new', false)).settings.enabled).toBe(false);
    const back = await edit('https://8.8.4.4/new', true);
    expect(back.settings).toMatchObject({ enabled: false, disabledReason: 'verification_pending' });
    // Switching off and on again does not reset the failure streak by itself.
    expect((await readSettings(state.clientId)).failingSince).not.toBeNull();
  });

  it('collects events while the endpoint waits for its verification and sends them once it passes', async () => {
    const state = await fixture();
    await db
      .update(oauthClientWebhooks)
      .set({ enabled: false, disabledReason: 'verification_pending' })
      .where(eq(oauthClientWebhooks.clientId, state.clientId));
    await db.transaction((transaction) =>
      enqueuePartnerWebhookEvent(transaction, {
        clientId: state.clientId,
        connectionId: state.connectionId,
        connectionGeneration: 0,
        type: 'workout.completed',
        workoutId: `wk_${randomUUID()}`,
      }),
    );
    await enqueueOwnedWebhookTest(database, state.owner, state.clientId);
    const boss = await relayOnly();
    // Only the verification goes; the workout waits in the outbox.
    expect(boss.insert.mock.calls.flatMap(([, jobs]) => jobs)).toHaveLength(1);
    const [verification] = await db
      .select()
      .from(webhookDeliveries)
      .where(eq(webhookDeliveries.clientId, state.clientId));
    expect(verification.event).toBe('webhook.verification');
    await deliverPartnerWebhook(verification.id, { boss: fakeBoss(), send: async () => reply(204) });
    await relayOnly();
    const delivered = await db
      .select()
      .from(webhookDeliveries)
      .where(and(eq(webhookDeliveries.clientId, state.clientId), eq(webhookDeliveries.event, 'workout.completed')));
    expect(delivered).toHaveLength(1);
  });

  it('gives a test one attempt that never counts against the endpoint', async () => {
    const state = await fixture();
    await enqueueOwnedWebhookTest(database, state.owner, state.clientId);
    await relayOnly();
    const [test] = await db.select().from(webhookDeliveries).where(eq(webhookDeliveries.clientId, state.clientId));
    const boss = fakeBoss();
    await deliverPartnerWebhook(test.id, { boss, send: async () => reply(500) });
    expect(await readDelivery(test.id)).toMatchObject({ event: 'webhook.test', status: 'failed', attempts: 1 });
    expect(boss.insert).not.toHaveBeenCalled();
    expect((await readSettings(state.clientId)).failingSince).toBeNull();
    expect(await readEndpointState(state.clientId)).toBeUndefined();
  });

  it('limits console checks to ten an hour per app', async () => {
    const state = await fixture();
    for (let index = 0; index < 10; index++) await enqueueOwnedWebhookTest(database, state.owner, state.clientId);
    await expect(enqueueOwnedWebhookTest(database, state.owner, state.clientId)).rejects.toThrow('in the last hour');
  });
});

/** Waits until the feed horizon passes every committed change, as the producer requires. */
async function waitForCommittedChanges() {
  const [latest] = await db.execute<{ txid: string }>(
    sql`select txid::text as txid from logbook_changes order by seq desc limit 1`,
  );
  // Other workers can hold PostgreSQL's cluster-wide horizon below these committed changes.
  const deadline = Date.now() + 5000;
  while (latest) {
    const { horizon } = await db.transaction(readLogbookFeedState);
    if (BigInt(horizon) > BigInt(latest.txid)) break;
    if (Date.now() >= deadline) throw new Error(`Logbook horizon ${horizon} did not pass change ${latest.txid}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
async function produceAfterCommittedChanges() {
  await waitForCommittedChanges();
  await produceLogbookWebhookEvents();
}

describe('workout.completed after results change', () => {
  beforeEach(async () => {
    vi.stubEnv('PARTNER_OAUTH_SECRETS', '1:partner-webhooks-test-secret-with-more-than-32-bytes');
    // Start the shared cursor at the current horizon so earlier tests' changes stay behind it.
    await db.delete(partnerWebhookFeedState);
    await produceLogbookWebhookEvents();
  });
  afterEach(() => vi.unstubAllEnvs());

  /** A workouts-only app (Sequence's shape) whose climber pressed End two minutes ago. */
  async function finishedWorkout(options: { endedMsAgo?: number } = {}) {
    const state = await fixture();
    await db
      .update(oauthClientWebhooks)
      .set({ events: ['workout.completed'] })
      .where(eq(oauthClientWebhooks.clientId, state.clientId));
    const sessionId = randomUUID();
    const endedAt = new Date(Date.now() - (options.endedMsAgo ?? 120_000));
    await db.insert(boardSessions).values({
      id: sessionId,
      boardPath: 'kilter/1/1/1/40',
      createdByUserId: state.climber,
      startedAt: new Date(endedAt.getTime() - 3_600_000),
    });
    const workoutId = `wk_${randomUUID()}`;
    const [workout] = await db
      .insert(appWorkouts)
      .values({
        id: workoutId,
        clientId: state.clientId,
        userId: state.climber,
        connectionId: state.connectionId,
        connectionGeneration: 0,
        externalRef: workoutId,
        title: 'Volume',
        spec: {
          externalRef: workoutId,
          title: 'Volume',
          blocks: [{ type: 'volume', climbCount: 4, targetGrade: { scale: 'v', value: 3 } }],
        },
        status: 'started',
        sessionId,
        startedAt: new Date(endedAt.getTime() - 3_600_000),
        expiresAt: new Date(Date.now() + 86_400_000),
      })
      .returning();
    return { ...state, sessionId, workoutId, workout, endedAt };
  }
  async function end(finished: Awaited<ReturnType<typeof finishedWorkout>>, sendEndEvent = true) {
    await db.transaction(async (transaction) => {
      await transaction
        .update(boardSessions)
        .set({ status: 'ended', endedAt: finished.endedAt })
        .where(eq(boardSessions.id, finished.sessionId));
      await completeSessionAppWorkouts(
        transaction as unknown as PartnerDatabase,
        [finished.workout],
        'completed',
        finished.endedAt,
      );
    });
    // The maintenance relay has handed End's event to the delivery queue, so the app has read.
    if (sendEndEvent)
      await db
        .update(partnerWebhookOutbox)
        .set({ relayedAt: new Date() })
        .where(eq(partnerWebhookOutbox.workoutId, finished.workoutId));
  }
  async function logTick(userId: string, sessionId: string | null) {
    const uuid = randomUUID();
    await db.insert(boardseshTicks).values({
      uuid,
      userId,
      boardType: 'kilter',
      climbUuid: randomUUID(),
      angle: 40,
      status: 'send',
      climbedAt: new Date().toISOString(),
      sessionId,
    });
    return uuid;
  }
  const completionEvents = (workoutId: string) =>
    db
      .select()
      .from(partnerWebhookOutbox)
      .where(and(eq(partnerWebhookOutbox.workoutId, workoutId), eq(partnerWebhookOutbox.type, 'workout.completed')))
      .orderBy(partnerWebhookOutbox.occurredAt);
  const sendQueued = (workoutId: string) =>
    db.update(partnerWebhookOutbox).set({ relayedAt: new Date() }).where(eq(partnerWebhookOutbox.workoutId, workoutId));
  const ageLastSend = (workoutId: string) =>
    db
      .update(partnerWorkoutResultDebounce)
      .set({ lastEnqueuedAt: new Date(Date.now() - 61_000) })
      .where(eq(partnerWorkoutResultDebounce.workoutId, workoutId));

  it('sends workout.completed again, with a new event id, when a tick lands after End', async () => {
    const finished = await finishedWorkout();
    await end(finished);
    const late = await logTick(finished.climber, finished.sessionId);
    await produceAfterCommittedChanges();
    const events = await completionEvents(finished.workoutId);
    expect(events).toHaveLength(2);
    expect(events[1]).toMatchObject({ workoutId: finished.workoutId, relayedAt: null, connectionGeneration: 0 });
    expect(events[1].id).not.toBe(events[0].id);
    const [workout] = await db.select().from(appWorkouts).where(eq(appWorkouts.id, finished.workoutId));
    const results = await buildWorkoutResults(db as unknown as PartnerDatabase, workout);
    expect(results?.ticks.map((tick) => tick.id)).toEqual([late]);
    await produceAfterCommittedChanges();
    expect(await completionEvents(finished.workoutId)).toHaveLength(2);
  });
  it('sends once for several ticks inside a minute, then again for the trailing one', async () => {
    const finished = await finishedWorkout();
    await end(finished);
    await logTick(finished.climber, finished.sessionId);
    await produceAfterCommittedChanges();
    await sendQueued(finished.workoutId);
    await logTick(finished.climber, finished.sessionId);
    await logTick(finished.climber, finished.sessionId);
    await produceAfterCommittedChanges();
    expect(await completionEvents(finished.workoutId)).toHaveLength(2);
    const [debounce] = await db
      .select()
      .from(partnerWorkoutResultDebounce)
      .where(eq(partnerWorkoutResultDebounce.workoutId, finished.workoutId));
    expect(debounce.pending).toBe(true);
    await ageLastSend(finished.workoutId);
    await produceAfterCommittedChanges();
    expect(await completionEvents(finished.workoutId)).toHaveLength(3);
  });
  it("adds nothing for a tick saved before End's own event is sent", async () => {
    const finished = await finishedWorkout();
    await end(finished, false);
    await logTick(finished.climber, finished.sessionId);
    await produceAfterCommittedChanges();
    expect(await completionEvents(finished.workoutId)).toHaveLength(1);
    // Nothing is held back for later either: End's event already covers the tick.
    expect(
      await db
        .select()
        .from(partnerWorkoutResultDebounce)
        .where(eq(partnerWorkoutResultDebounce.workoutId, finished.workoutId)),
    ).toHaveLength(0);
  });
  it('stays quiet once End is more than seven days old', async () => {
    const finished = await finishedWorkout({ endedMsAgo: 8 * 86_400_000 });
    await end(finished);
    await logTick(finished.climber, finished.sessionId);
    await produceAfterCommittedChanges();
    expect(await completionEvents(finished.workoutId)).toHaveLength(1);
  });
  it("ignores another climber's tick in the same session and the climber's tick elsewhere", async () => {
    const finished = await finishedWorkout();
    await end(finished);
    const crewmate = await createUser('webhook-crewmate');
    await logTick(crewmate, finished.sessionId);
    await logTick(finished.climber, null);
    await produceAfterCommittedChanges();
    expect(await completionEvents(finished.workoutId)).toHaveLength(1);
  });
  it('sends again when a tick in the results is edited, and again when it is deleted', async () => {
    const finished = await finishedWorkout();
    const tick = await logTick(finished.climber, finished.sessionId);
    await produceAfterCommittedChanges();
    await end(finished);
    await db.update(boardseshTicks).set({ comment: 'Edited after End' }).where(eq(boardseshTicks.uuid, tick));
    await produceAfterCommittedChanges();
    expect(await completionEvents(finished.workoutId)).toHaveLength(2);
    await sendQueued(finished.workoutId);
    await ageLastSend(finished.workoutId);
    await db.delete(boardseshTicks).where(eq(boardseshTicks.uuid, tick));
    await produceAfterCommittedChanges();
    expect(await completionEvents(finished.workoutId)).toHaveLength(3);
  });
  it("sends again when the climber's tick map places a tick on a block after End", async () => {
    const finished = await finishedWorkout();
    const tick = await logTick(finished.climber, finished.sessionId);
    await produceAfterCommittedChanges();
    await end(finished);
    // A tick-map write changes no tick, so it adds no logbook_changes row.
    await sessionWorkoutMutations.recordSessionWorkout(
      null,
      {
        input: {
          sessionId: finished.sessionId,
          revision: 1,
          stages: [
            {
              id: `${finished.workoutId}:0`,
              kind: 'volume',
              items: [{ queueItemUuid: 'qi-late', climbUuid: randomUUID(), angle: 40 }],
            },
          ],
          ticks: [{ tickUuid: tick, queueItemUuid: 'qi-late' }],
        },
      },
      {
        connectionId: `webhooks-${randomUUID()}`,
        isAuthenticated: true,
        userId: finished.climber,
      } as ConnectionContext,
    );
    await produceAfterCommittedChanges();
    expect(await completionEvents(finished.workoutId)).toHaveLength(2);
  });
  it('never deadlocks a tick-map write that holds the workout row against the producer', async () => {
    const finished = await finishedWorkout();
    await end(finished);
    await logTick(finished.climber, finished.sessionId);
    await waitForCommittedChanges();
    // recordSessionWorkout's order: the workout row FOR UPDATE (recoverAppWorkoutPlan), then the debounce row.
    let workoutLocked!: () => void;
    let producerWaiting!: () => void;
    const locked = new Promise<void>((resolve) => (workoutLocked = resolve));
    const waiting = new Promise<void>((resolve) => (producerWaiting = resolve));
    const tickMapWrite = db.transaction(async (transaction) => {
      await transaction
        .select({ id: appWorkouts.id })
        .from(appWorkouts)
        .where(eq(appWorkouts.id, finished.workoutId))
        .for('update');
      workoutLocked();
      await waiting;
      await markSessionWorkoutResultsChanged(transaction, finished.sessionId, finished.climber);
    });
    await locked;
    const producer = produceLogbookWebhookEvents();
    const deadline = Date.now() + 5000;
    for (;;) {
      const [blocked] = await db.execute<{ count: number }>(
        sql`select count(*)::int as count from pg_stat_activity
            where datname = current_database() and wait_event_type = 'Lock' and pid <> pg_backend_pid()`,
      );
      if (blocked.count > 0) break;
      if (Date.now() >= deadline) throw new Error('The producer never waited on the workout row');
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    producerWaiting();
    const [write, produce] = await Promise.allSettled([tickMapWrite, producer]);
    const sqlState = (outcome: PromiseSettledResult<unknown>) => {
      if (outcome.status === 'fulfilled') return null;
      const error = outcome.reason as { code?: string; cause?: { code?: string } };
      return error.code ?? error.cause?.code ?? String(outcome.reason);
    };
    // The climber's write always wins. The producer may lose its repeatable-read
    // snapshot to the row the write inserted (40001); its next run retries.
    expect(sqlState(write)).toBeNull();
    expect([null, '40001']).toContain(sqlState(produce));
  });
  it('keeps a minute between sends when prune clears a settled row and a change recreates it', async () => {
    const finished = await finishedWorkout();
    await end(finished);
    await logTick(finished.climber, finished.sessionId);
    await produceAfterCommittedChanges();
    await sendQueued(finished.workoutId);
    const debounceRows = () =>
      db
        .select()
        .from(partnerWorkoutResultDebounce)
        .where(eq(partnerWorkoutResultDebounce.workoutId, finished.workoutId));
    // A settled row is kept for its minute.
    await prunePartnerWebhookHistory();
    expect(await debounceRows()).toHaveLength(1);
    // After the minute prune removes it, and the next change sends at once.
    await ageLastSend(finished.workoutId);
    await prunePartnerWebhookHistory();
    expect(await debounceRows()).toHaveLength(0);
    await logTick(finished.climber, finished.sessionId);
    await produceAfterCommittedChanges();
    expect(await completionEvents(finished.workoutId)).toHaveLength(3);
    // The recreated row spaces the one after it again.
    await sendQueued(finished.workoutId);
    await logTick(finished.climber, finished.sessionId);
    await produceAfterCommittedChanges();
    expect(await completionEvents(finished.workoutId)).toHaveLength(3);
    expect((await debounceRows())[0].pending).toBe(true);
  });
  it.each([
    ['without a workout.completed subscription', true, 'connection.revoked'],
    ['with webhooks switched off', false, 'workout.completed'],
  ])('sends nothing, as before, to an app %s', async (_label, enabled, event) => {
    const finished = await finishedWorkout();
    await db
      .update(oauthClientWebhooks)
      .set({ enabled, events: [event] })
      .where(eq(oauthClientWebhooks.clientId, finished.clientId));
    await end(finished);
    await logTick(finished.climber, finished.sessionId);
    await produceAfterCommittedChanges();
    expect(await completionEvents(finished.workoutId)).toHaveLength(0);
    expect(
      await db
        .select()
        .from(partnerWorkoutResultDebounce)
        .where(eq(partnerWorkoutResultDebounce.workoutId, finished.workoutId)),
    ).toHaveLength(0);
  });
  it('sends nothing after the climber disconnects the app', async () => {
    const finished = await finishedWorkout();
    await end(finished);
    await db
      .update(oauthConnections)
      .set({ revokedAt: new Date() })
      .where(eq(oauthConnections.id, finished.connectionId));
    await logTick(finished.climber, finished.sessionId);
    await produceAfterCommittedChanges();
    expect(await completionEvents(finished.workoutId)).toHaveLength(1);
  });
});

const inArrayIds = (ids: string[]) =>
  sql`${webhookDeliveries.id} in (${sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  )})`;
