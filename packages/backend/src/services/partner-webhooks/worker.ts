import { randomUUID } from 'node:crypto';
import { and, asc, eq, gt, inArray, isNull, lt, lte, ne, notExists, or, sql } from 'drizzle-orm';
import type { Job, JobInsert, PgBoss } from 'pg-boss';
import { PARTNER_WEBHOOK_VERIFICATION_PENDING } from '@boardsesh/shared-schema';
import { oauthAppPolicy, oauthClient, oauthConnections, users } from '@boardsesh/db/schema/auth';
import {
  oauthClientWebhooks,
  partnerWebhookDebounce,
  partnerWebhookEndpointState,
  partnerWebhookOutbox,
  webhookDeliveries,
} from '@boardsesh/db/schema/app';
import { PARTNER_WEBHOOK_DELIVERY_QUEUE, PARTNER_WEBHOOK_MAINTENANCE_QUEUE } from '@boardsesh/db/job-queue-schema';
import { db, type Database } from '../../db/client';
import { enqueueOn } from '../job-queue';
import { readPartnerOAuthMode } from '../../auth/partner/mode';
import { logger } from '../../utils/logger';
import { decryptWebhookSecret, encryptWebhookSecret, webhookEncryptionKeys, webhookSignature } from './crypto';
import { postWebhook, UnsafeWebhookUrlError, WEBHOOK_DEADLINE_MS, type WebhookResponse } from './transport';
import { produceLogbookWebhookEvents } from './logbook';
import { sendPartnerWebhookDisabledEmail } from '../../email/partner-webhooks';
import { reportPartnerFeedHealth } from './feed-health';
import { liveWebhookScopeCondition } from './authorization';
import { isPartnerWebhookTestEvent, PARTNER_WEBHOOK_TEST_EVENTS } from './events';
import {
  availableBudgetMs,
  BUDGET_CAPACITY_MS,
  budgetWaitMs,
  DELIVERY_LEASE_MS,
  DEVELOPER_CONCURRENCY,
  DISABLE_MIN_FAILED_DELIVERIES,
  DISABLE_RECENT_FAILURE_MS,
  DISABLE_STREAK_MS,
  judgeAttempt,
  MIN_ATTEMPT_CHARGE_MS,
  nextPauseState,
  OPEN_DELIVERIES_PER_APP,
  retryDelaySeconds,
  WEBHOOK_MAX_AGE_MS,
  WEBHOOK_MAX_ATTEMPTS,
  withJitter,
  type AttemptOutcome,
} from './policy';

export { webhookResponseAction } from './policy';

/**
 * pg-boss retries only cover a handler that throws (a database fault, a crash).
 * Endpoint retries, pauses and deferrals are scheduled by the ledger instead:
 * the handler settles the delivery and, when another attempt is due, inserts a
 * fresh job for it with that attempt's start time (`webhook_deliveries.job_id`).
 */
export const PARTNER_WEBHOOK_JOB_OPTIONS = {
  retryLimit: 9,
  retryDelay: 120,
  retryBackoff: true,
  retryDelayMax: 32_000,
  expireInSeconds: 30,
} as const;

/** Real deliveries run at priority 0 on eight workers; tests and verifications at -1 on one of their own. */
const REAL_DELIVERY_PRIORITY = 0;
const TEST_DELIVERY_PRIORITY = -1;
const OPEN_STATUSES = ['pending', 'retrying'];
/** Our own failures, never the endpoint's: they do not count towards the switch-off. */
const ENDPOINT_FAILURE_ERRORS = ['transport_error', 'unsafe_destination'];
/** Serializes one developer's claims so `DEVELOPER_CONCURRENCY` is exact. */
const DELIVERY_CLAIM_LOCK_NAMESPACE = 7813;
const RELAY_PAGE_SIZE = 100;
const PRUNE_BATCH_SIZE = 500;
/** One maintenance run's pruning budget; the rest waits a minute. */
const PRUNE_BUDGET_MS = 10_000;

type JobInserter = Pick<PgBoss, 'insert'>;
const sqlList = (values: readonly string[]) =>
  sql.join(
    values.map((value) => sql`${value}`),
    sql`, `,
  );
type DeliveryJobData = { deliveryId: string; recoveryAttempt?: number };
type WebhookTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];

function deliveryJob(
  delivery: { id: string; clientId: string; event: string },
  jobId: string,
  options: { startAfter?: Date; recoveryAttempt?: number } = {},
): JobInsert<DeliveryJobData> {
  const test = isPartnerWebhookTestEvent(delivery.event);
  return {
    ...PARTNER_WEBHOOK_JOB_OPTIONS,
    id: jobId,
    singletonKey: delivery.id,
    priority: test ? TEST_DELIVERY_PRIORITY : REAL_DELIVERY_PRIORITY,
    // One group per app (and a separate one for its tests), fetched one at a time.
    group: { id: test ? `test:${delivery.clientId}` : delivery.clientId },
    data:
      options.recoveryAttempt === undefined
        ? { deliveryId: delivery.id }
        : { deliveryId: delivery.id, recoveryAttempt: options.recoveryAttempt },
    ...(options.startAfter ? { startAfter: options.startAfter } : {}),
  };
}

/**
 * Collapse waiting `logbook.changed` hints for the same connection, endpoint
 * and generation into the newest one. None of them has been sent, so the one
 * that is sent still follows every change they announced.
 */
async function coalesceWaitingLogbookEvents(transaction: WebhookTransaction): Promise<void> {
  const ranked = transaction
    .select({
      id: partnerWebhookOutbox.id,
      newestRank: sql<number>`row_number() over (
        partition by ${partnerWebhookOutbox.clientId}, ${partnerWebhookOutbox.connectionId},
          ${partnerWebhookOutbox.connectionGeneration}, ${partnerWebhookOutbox.endpointVersion}
        order by ${partnerWebhookOutbox.occurredAt} desc, ${partnerWebhookOutbox.id} desc)`.as('newest_rank'),
    })
    .from(partnerWebhookOutbox)
    .where(and(isNull(partnerWebhookOutbox.relayedAt), eq(partnerWebhookOutbox.type, 'logbook.changed')))
    .as('ranked_logbook_events');
  await transaction
    .update(partnerWebhookOutbox)
    .set({ relayedAt: new Date() })
    .where(
      inArray(
        partnerWebhookOutbox.id,
        transaction
          .select({ id: ranked.id })
          .from(ranked)
          .where(sql`${ranked.newestRank} > 1`),
      ),
    );
}

/**
 * One relay page: up to 100 waiting events, taken round-robin across apps (each
 * app's oldest first, then each app's second …), and never more than an app's
 * free share of `OPEN_DELIVERIES_PER_APP`. An app at its limit keeps its events
 * in the outbox until its deliveries drain; nothing is dropped.
 */
export async function relayPartnerWebhookEvents(boss: JobInserter, database: Database = db): Promise<number> {
  return database.transaction(async (transaction) => {
    await coalesceWaitingLogbookEvents(transaction);
    const openDeliveries = transaction
      .select({ clientId: webhookDeliveries.clientId, open: sql<number>`count(*)::int`.as('open') })
      .from(webhookDeliveries)
      .where(inArray(webhookDeliveries.status, OPEN_STATUSES))
      .groupBy(webhookDeliveries.clientId)
      .as('open_deliveries');
    const ranked = transaction
      .select({
        id: partnerWebhookOutbox.id,
        clientId: partnerWebhookOutbox.clientId,
        occurredAt: partnerWebhookOutbox.occurredAt,
        clientRank: sql<number>`row_number() over (
          partition by ${partnerWebhookOutbox.clientId}
          order by ${partnerWebhookOutbox.occurredAt}, ${partnerWebhookOutbox.id})`.as('client_rank'),
      })
      .from(partnerWebhookOutbox)
      .where(isNull(partnerWebhookOutbox.relayedAt))
      .as('ranked_events');
    const fairPage = transaction
      .select({ id: ranked.id })
      .from(ranked)
      .leftJoin(openDeliveries, eq(openDeliveries.clientId, ranked.clientId))
      .where(sql`${ranked.clientRank} <= ${OPEN_DELIVERIES_PER_APP} - coalesce(${openDeliveries.open}, 0)`)
      .orderBy(sql`${ranked.clientRank}`, sql`${ranked.occurredAt}`, sql`${ranked.id}`)
      .limit(RELAY_PAGE_SIZE);
    const pending = await transaction
      .select()
      .from(partnerWebhookOutbox)
      .where(and(inArray(partnerWebhookOutbox.id, fairPage), isNull(partnerWebhookOutbox.relayedAt)))
      .orderBy(asc(partnerWebhookOutbox.occurredAt), asc(partnerWebhookOutbox.id))
      .for('update', { skipLocked: true });
    if (!pending.length) return 0;
    const settings = await transaction
      .select({
        clientId: oauthClientWebhooks.clientId,
        enabled: oauthClientWebhooks.enabled,
        events: oauthClientWebhooks.events,
        version: oauthClientWebhooks.version,
        disabledReason: oauthClientWebhooks.disabledReason,
      })
      .from(oauthClientWebhooks)
      .where(inArray(oauthClientWebhooks.clientId, [...new Set(pending.map((event) => event.clientId))]));
    const endpoints = new Map(settings.map((endpoint) => [endpoint.clientId, endpoint]));
    const deliveries = pending.flatMap((event) => {
      const endpoint = endpoints.get(event.clientId);
      if (!endpoint || endpoint.version !== event.endpointVersion) return [];
      const deliverable =
        event.type === 'webhook.verification'
          ? endpoint.disabledReason === PARTNER_WEBHOOK_VERIFICATION_PENDING
          : endpoint.enabled && (event.type === 'webhook.test' || endpoint.events.includes(event.type));
      if (!deliverable) return [];
      return [
        {
          id: randomUUID(),
          eventId: event.id,
          clientId: event.clientId,
          connectionId: event.connectionId,
          connectionGeneration: event.connectionGeneration,
          endpointVersion: endpoint.version,
          event: event.type,
          rawBody: JSON.stringify({
            id: `evt_${event.id}`,
            type: event.type,
            occurredAt: event.occurredAt.toISOString(),
            user: event.subject,
            ...(event.workoutId ? { workoutId: event.workoutId } : {}),
          }),
        },
      ];
    });
    if (deliveries.length) {
      const created = await transaction
        .insert(webhookDeliveries)
        .values(deliveries)
        .onConflictDoNothing()
        .returning({ id: webhookDeliveries.id, clientId: webhookDeliveries.clientId, event: webhookDeliveries.event });
      if (created.length)
        await boss.insert(
          PARTNER_WEBHOOK_DELIVERY_QUEUE,
          created.map((delivery) => deliveryJob(delivery, delivery.id)),
          { db: enqueueOn(transaction) },
        );
    }
    await transaction
      .update(partnerWebhookOutbox)
      .set({ relayedAt: new Date() })
      .where(
        inArray(
          partnerWebhookOutbox.id,
          pending.map((event) => event.id),
        ),
      );
    return pending.length;
  });
}

type WebhookSettings = typeof oauthClientWebhooks.$inferSelect;
type Delivery = typeof webhookDeliveries.$inferSelect;

function openWebhookSecrets(config: WebhookSettings, keys = webhookEncryptionKeys()) {
  const current = decryptWebhookSecret(config.secret, keys);
  const secrets = [current];
  const reseal: { secret?: string; previousSecret?: string } = {};
  const activePrefix = `wh1.${keys[0].version}.`;
  if (!config.secret.startsWith(activePrefix)) reseal.secret = encryptWebhookSecret(current, keys);
  if (
    config.previousSecret &&
    config.previousSecretExpiresAt &&
    config.previousSecretExpiresAt.getTime() > Date.now()
  ) {
    try {
      const previous = decryptWebhookSecret(config.previousSecret, keys);
      secrets.push(previous);
      if (!config.previousSecret.startsWith(activePrefix)) reseal.previousSecret = encryptWebhookSecret(previous, keys);
    } catch {
      // An unavailable overlap key must not interrupt signing with the current key.
    }
  }
  return { secrets, reseal };
}

async function persistResealedSecrets(
  database: Database,
  config: WebhookSettings,
  reseal: ReturnType<typeof openWebhookSecrets>['reseal'],
) {
  if (reseal.secret || reseal.previousSecret) {
    await database
      .update(oauthClientWebhooks)
      .set(reseal)
      .where(
        and(
          eq(oauthClientWebhooks.clientId, config.clientId),
          eq(oauthClientWebhooks.secret, config.secret),
          config.previousSecret
            ? eq(oauthClientWebhooks.previousSecret, config.previousSecret)
            : isNull(oauthClientWebhooks.previousSecret),
        ),
      );
  }
}

/** Sweep idle endpoints during the overlap before a sealing key is retired. */
async function resealWebhookSettings(afterClientId: string | undefined, database = db): Promise<string | undefined> {
  const keys = webhookEncryptionKeys();
  if (keys.length < 2) return undefined;
  const previousVersions = keys.slice(1).map((key) => String(key.version));
  const configs = await database
    .select()
    .from(oauthClientWebhooks)
    .where(
      and(
        afterClientId ? gt(oauthClientWebhooks.clientId, afterClientId) : undefined,
        or(
          inArray(sql<string>`split_part(${oauthClientWebhooks.secret}, '.', 2)`, previousVersions),
          inArray(sql<string>`split_part(${oauthClientWebhooks.previousSecret}, '.', 2)`, previousVersions),
        ),
      ),
    )
    .orderBy(asc(oauthClientWebhooks.clientId))
    .limit(100);
  for (const config of configs) {
    let signing: ReturnType<typeof openWebhookSecrets>;
    try {
      signing = openWebhookSecrets(config, keys);
    } catch {
      logger.warn('[PartnerWebhooks] Signing secret could not be resealed');
      continue;
    }
    await persistResealedSecrets(database, config, signing.reseal);
  }
  return configs.length === 100 ? configs.at(-1)?.clientId : undefined;
}

export type DeliveryContext = {
  /** Inserts the job for the next attempt, in the same transaction as the ledger write. */
  boss: JobInserter;
  /** The pg-boss job running this attempt. A job that no longer owns the delivery does nothing. */
  jobId?: string;
  database?: Database;
  send?: typeof postWebhook;
  now?: () => number;
  random?: () => number;
};

/** Move the delivery's next attempt to `at` without spending an attempt. */
async function scheduleNextAttempt(
  transaction: WebhookTransaction,
  boss: JobInserter,
  delivery: Delivery,
  at: Date,
): Promise<void> {
  const jobId = randomUUID();
  const moved = await transaction
    .update(webhookDeliveries)
    .set({ jobId, nextAttemptAt: at, nextReconcileAt: new Date(at.getTime() + 60_000) })
    .where(and(eq(webhookDeliveries.id, delivery.id), inArray(webhookDeliveries.status, OPEN_STATUSES)))
    .returning({ id: webhookDeliveries.id });
  if (moved.length)
    await boss.insert(PARTNER_WEBHOOK_DELIVERY_QUEUE, [deliveryJob(delivery, jobId, { startAfter: at })], {
      db: enqueueOn(transaction),
    });
}

/**
 * Take this app's one delivery slot, or say when to come back. Order: a pause
 * (slow or failing endpoint, or its `Retry-After`), the app's own attempt in
 * flight, the developer's two attempts in flight, then the time budget.
 */
async function claimDeliverySlot(
  transaction: WebhookTransaction,
  clientId: string,
  ownerUserId: string,
  nowMs: number,
  random: () => number,
): Promise<{ leaseToken: string } | { retryAt: Date }> {
  await transaction.execute(
    sql`select pg_advisory_xact_lock(${DELIVERY_CLAIM_LOCK_NAMESPACE}, hashtext(${ownerUserId}))`,
  );
  await transaction.insert(partnerWebhookEndpointState).values({ clientId }).onConflictDoNothing();
  const [state] = await transaction
    .select()
    .from(partnerWebhookEndpointState)
    .where(eq(partnerWebhookEndpointState.clientId, clientId))
    .for('update');
  const later = (waitMs: number) => ({ retryAt: new Date(nowMs + withJitter(waitMs, random())) });
  if (state.pausedUntil && state.pausedUntil.getTime() > nowMs) return later(state.pausedUntil.getTime() - nowMs);
  if (state.leaseUntil && state.leaseUntil.getTime() > nowMs)
    return later(Math.min(state.leaseUntil.getTime() - nowMs, WEBHOOK_DEADLINE_MS));
  const siblings = await transaction
    .select({ leaseUntil: partnerWebhookEndpointState.leaseUntil })
    .from(partnerWebhookEndpointState)
    .innerJoin(oauthAppPolicy, eq(oauthAppPolicy.clientId, partnerWebhookEndpointState.clientId))
    .where(
      and(
        eq(oauthAppPolicy.ownerUserId, ownerUserId),
        ne(partnerWebhookEndpointState.clientId, clientId),
        gt(partnerWebhookEndpointState.leaseUntil, new Date(nowMs)),
      ),
    );
  if (siblings.length >= DEVELOPER_CONCURRENCY) {
    const firstFree = Math.min(...siblings.map((sibling) => sibling.leaseUntil?.getTime() ?? nowMs));
    return later(Math.min(firstFree - nowMs, WEBHOOK_DEADLINE_MS));
  }
  const budgetMs = availableBudgetMs(state.budgetMs, state.budgetAt, nowMs);
  if (budgetMs <= 0) return later(budgetWaitMs(budgetMs));
  const leaseToken = randomUUID();
  await transaction
    .update(partnerWebhookEndpointState)
    .set({
      leaseUntil: new Date(nowMs + DELIVERY_LEASE_MS),
      leaseToken,
      budgetMs: Math.floor(budgetMs),
      budgetAt: new Date(nowMs),
    })
    .where(eq(partnerWebhookEndpointState.clientId, clientId));
  return { leaseToken };
}

async function settleWithoutAttempt(
  database: Database,
  deliveryId: string,
  status: 'cancelled' | 'failed',
  lastError: string,
): Promise<void> {
  await database
    .update(webhookDeliveries)
    .set({ status, lastError, settledAt: new Date() })
    .where(and(eq(webhookDeliveries.id, deliveryId), inArray(webhookDeliveries.status, OPEN_STATUSES)));
}

/**
 * One attempt. Each retry sends the same raw bytes and delivery id with a fresh
 * signing timestamp. Endpoint outcomes never throw: the ledger records them and
 * schedules the next attempt itself. A throw means our own fault, and pg-boss
 * runs the same job again later.
 */
export async function deliverPartnerWebhook(deliveryId: string, context: DeliveryContext): Promise<void> {
  const { boss, jobId, database = db, send = postWebhook, now = Date.now, random = Math.random } = context;
  const [delivery] = await database.select().from(webhookDeliveries).where(eq(webhookDeliveries.id, deliveryId));
  if (!delivery || !OPEN_STATUSES.includes(delivery.status)) return;
  if (jobId && (delivery.jobId ?? delivery.id) !== jobId) return;
  const test = isPartnerWebhookTestEvent(delivery.event);
  if (!test && now() - delivery.createdAt.getTime() > WEBHOOK_MAX_AGE_MS) {
    await settleWithoutAttempt(database, deliveryId, 'failed', 'expired');
    return;
  }
  const [settings] = await database
    .select({
      settings: oauthClientWebhooks,
      disabled: oauthClient.disabled,
      suspendedAt: oauthAppPolicy.suspendedAt,
      ownerUserId: oauthAppPolicy.ownerUserId,
    })
    .from(oauthClientWebhooks)
    .innerJoin(oauthClient, eq(oauthClient.clientId, oauthClientWebhooks.clientId))
    .innerJoin(oauthAppPolicy, eq(oauthAppPolicy.clientId, oauthClientWebhooks.clientId))
    .where(eq(oauthClientWebhooks.clientId, delivery.clientId));
  const config = settings?.settings;
  let permitted = Boolean(
    config &&
    !settings.disabled &&
    !settings.suspendedAt &&
    config.version === delivery.endpointVersion &&
    (delivery.event === 'webhook.verification'
      ? config.disabledReason === PARTNER_WEBHOOK_VERIFICATION_PENDING
      : config.enabled && (delivery.event === 'webhook.test' || config.events.includes(delivery.event))),
  );
  if (permitted && !test && delivery.event !== 'connection.revoked') {
    const [connection] = await database
      .select({ id: oauthConnections.id })
      .from(oauthConnections)
      .where(
        and(
          eq(oauthConnections.id, delivery.connectionId),
          eq(oauthConnections.generation, delivery.connectionGeneration),
          isNull(oauthConnections.revokedAt),
          liveWebhookScopeCondition(delivery.event === 'logbook.changed' ? 'logbook:read' : 'workouts:read'),
        ),
      );
    permitted = Boolean(connection);
  }
  if (!permitted || !config || !settings) {
    await settleWithoutAttempt(database, deliveryId, 'cancelled', 'authorization_or_endpoint_changed');
    return;
  }
  let signing: ReturnType<typeof openWebhookSecrets>;
  try {
    signing = openWebhookSecrets(config);
  } catch {
    // Our key, not the endpoint: no request is made and nothing counts against the app.
    const attempts = delivery.attempts + 1;
    const retry = !test && attempts < WEBHOOK_MAX_ATTEMPTS;
    await database.transaction(async (transaction) => {
      await transaction
        .update(webhookDeliveries)
        .set({
          attempts,
          status: retry ? 'retrying' : 'failed',
          lastError: 'signing_unavailable',
          settledAt: retry ? null : new Date(),
        })
        .where(and(eq(webhookDeliveries.id, deliveryId), inArray(webhookDeliveries.status, OPEN_STATUSES)));
      if (retry)
        await scheduleNextAttempt(
          transaction,
          boss,
          delivery,
          new Date(now() + retryDelaySeconds(attempts, random()) * 1000),
        );
    });
    return;
  }
  await persistResealedSecrets(database, config, signing.reseal);
  let leaseToken: string | null = null;
  if (!test) {
    const claim = await database.transaction(async (transaction) => {
      const decision = await claimDeliverySlot(transaction, delivery.clientId, settings.ownerUserId, now(), random);
      if ('retryAt' in decision) await scheduleNextAttempt(transaction, boss, delivery, decision.retryAt);
      return decision;
    });
    if ('retryAt' in claim) return;
    leaseToken = claim.leaseToken;
  }
  const startedAt = now();
  let outcome: AttemptOutcome;
  try {
    const response: WebhookResponse = await send(config.url, delivery.rawBody, {
      'Boardsesh-Event': delivery.event,
      'Boardsesh-Delivery-Id': delivery.id,
      'Boardsesh-Signature': webhookSignature(delivery.rawBody, signing.secrets),
    });
    outcome = { kind: 'response', ...response, elapsedMs: now() - startedAt };
  } catch (error) {
    // Fixed categories only: transport and TLS messages may contain URL secrets.
    outcome =
      error instanceof UnsafeWebhookUrlError
        ? { kind: 'unsafe_destination', elapsedMs: now() - startedAt }
        : { kind: 'transport_error', elapsedMs: now() - startedAt };
  }
  await settleAttempt(database, boss, delivery, outcome, { test, leaseToken, nowMs: now(), random });
}

async function settleAttempt(
  database: Database,
  boss: JobInserter,
  delivery: Delivery,
  outcome: AttemptOutcome,
  {
    test,
    leaseToken,
    nowMs,
    random,
  }: { test: boolean; leaseToken: string | null; nowMs: number; random: () => number },
): Promise<void> {
  const verdict = judgeAttempt(outcome);
  // Tests and verifications get one attempt, never switch the endpoint off and never count against it.
  const action = test && verdict.action !== 'delivered' ? 'failed' : verdict.action;
  const attempts = delivery.attempts + 1;
  const retry = action === 'retry' && attempts < WEBHOOK_MAX_ATTEMPTS;
  const status = outcome.kind === 'response' ? outcome.status : null;
  const nextAttemptAt = retry
    ? new Date(nowMs + Math.max(retryDelaySeconds(attempts, random()), verdict.pauseSeconds ?? 0) * 1000)
    : null;
  const endpoint = and(
    eq(oauthClientWebhooks.clientId, delivery.clientId),
    eq(oauthClientWebhooks.version, delivery.endpointVersion),
  );
  await database.transaction(async (transaction) => {
    // Lock order everywhere: endpoint settings, then deliveries, then endpoint state.
    await transaction
      .select({ clientId: oauthClientWebhooks.clientId })
      .from(oauthClientWebhooks)
      .where(eq(oauthClientWebhooks.clientId, delivery.clientId))
      .for('update');
    const settled = await transaction
      .update(webhookDeliveries)
      .set({
        attempts,
        status: action === 'delivered' ? 'delivered' : retry ? 'retrying' : 'failed',
        lastStatusCode: status,
        lastError: outcome.kind === 'response' ? null : outcome.kind,
        deliveredAt: action === 'delivered' ? new Date(nowMs) : null,
        settledAt: retry ? null : new Date(nowMs),
      })
      .where(and(eq(webhookDeliveries.id, delivery.id), inArray(webhookDeliveries.status, OPEN_STATUSES)))
      .returning({ id: webhookDeliveries.id });
    if (settled.length && retry && nextAttemptAt) await scheduleNextAttempt(transaction, boss, delivery, nextAttemptAt);
    if (test) {
      if (delivery.event === 'webhook.verification' && action === 'delivered') {
        const activated = await transaction
          .update(oauthClientWebhooks)
          .set({
            enabled: true,
            disabledReason: null,
            failingSince: null,
            lastFailureAt: null,
            failureEmailPending: false,
            updatedAt: new Date(nowMs),
          })
          .where(and(endpoint, eq(oauthClientWebhooks.disabledReason, PARTNER_WEBHOOK_VERIFICATION_PENDING)))
          .returning({ clientId: oauthClientWebhooks.clientId });
        if (activated.length) {
          const fresh = {
            strikes: 0,
            pauseLevel: 0,
            pausedUntil: null,
            budgetMs: BUDGET_CAPACITY_MS,
            budgetAt: new Date(nowMs),
          };
          await transaction
            .insert(partnerWebhookEndpointState)
            .values({ clientId: delivery.clientId, ...fresh })
            .onConflictDoUpdate({ target: partnerWebhookEndpointState.clientId, set: fresh });
        }
      }
      return;
    }
    // The streak behind the switch-off: a fast 2xx ends it, any failure starts or extends it,
    // and a slow 2xx does neither, so answering slowly cannot reset it.
    if (verdict.success) {
      await transaction.update(oauthClientWebhooks).set({ failingSince: null, lastFailureAt: null }).where(endpoint);
    } else if (verdict.failure) {
      await transaction
        .update(oauthClientWebhooks)
        .set({
          failingSince: sql`coalesce(${oauthClientWebhooks.failingSince}, now())`,
          lastFailureAt: new Date(nowMs),
        })
        .where(endpoint);
    }
    const [state] = await transaction
      .select()
      .from(partnerWebhookEndpointState)
      .where(eq(partnerWebhookEndpointState.clientId, delivery.clientId))
      .for('update');
    if (state) {
      const pause = nextPauseState(state, verdict, nowMs);
      const charge = Math.max(MIN_ATTEMPT_CHARGE_MS, Math.round(outcome.elapsedMs));
      await transaction
        .update(partnerWebhookEndpointState)
        .set({
          ...pause,
          budgetMs: sql`${partnerWebhookEndpointState.budgetMs} - ${charge}`,
          // Release only our own claim; a lease that outlived us may belong to the next attempt.
          leaseUntil: sql`case when ${partnerWebhookEndpointState.leaseToken} = ${leaseToken}::uuid then null else ${partnerWebhookEndpointState.leaseUntil} end`,
          leaseToken: sql`case when ${partnerWebhookEndpointState.leaseToken} = ${leaseToken}::uuid then null else ${partnerWebhookEndpointState.leaseToken} end`,
        })
        .where(eq(partnerWebhookEndpointState.clientId, delivery.clientId));
    }
    if (action === 'disable') {
      const disabled = await transaction
        .update(oauthClientWebhooks)
        .set({ enabled: false, disabledReason: 'endpoint_gone', updatedAt: new Date(nowMs) })
        .where(endpoint)
        .returning({ clientId: oauthClientWebhooks.clientId });
      if (disabled.length)
        await transaction
          .update(webhookDeliveries)
          .set({ status: 'cancelled', lastError: 'endpoint_gone', settledAt: new Date(nowMs) })
          .where(
            and(
              eq(webhookDeliveries.clientId, delivery.clientId),
              eq(webhookDeliveries.endpointVersion, delivery.endpointVersion),
              inArray(webhookDeliveries.status, OPEN_STATUSES),
            ),
          );
    }
  });
}

/**
 * The automatic switch-off. An endpoint is switched off once its failure streak
 * (the time since its first failure after its last fast success) is longer
 * than 72 hours and either it failed in the last 24 hours or at least three
 * deliveries have failed outright since the streak began.
 */
export async function disableFailingPartnerWebhooks(
  database: Database = db,
  notify = sendPartnerWebhookDisabledEmail,
): Promise<void> {
  const nowMs = Date.now();
  const failedDeliveries = sql`(
    select count(*) from ${webhookDeliveries}
    where ${webhookDeliveries.clientId} = ${oauthClientWebhooks.clientId}
      and ${webhookDeliveries.status} = 'failed'
      and ${webhookDeliveries.event} not in (${sqlList(PARTNER_WEBHOOK_TEST_EVENTS)})
      and (${webhookDeliveries.lastError} is null or ${webhookDeliveries.lastError} in (${sqlList(ENDPOINT_FAILURE_ERRORS)}))
      and ${webhookDeliveries.settledAt} >= ${oauthClientWebhooks.failingSince})`;
  await database
    .update(oauthClientWebhooks)
    .set({ enabled: false, disabledReason: 'three_days_failing', failureEmailPending: true, updatedAt: new Date() })
    .where(
      and(
        eq(oauthClientWebhooks.enabled, true),
        lt(oauthClientWebhooks.failingSince, new Date(nowMs - DISABLE_STREAK_MS)),
        or(
          gt(oauthClientWebhooks.lastFailureAt, new Date(nowMs - DISABLE_RECENT_FAILURE_MS)),
          sql`${failedDeliveries} >= ${DISABLE_MIN_FAILED_DELIVERIES}`,
        ),
      ),
    );
  const pending = await database
    .select({ clientId: oauthClientWebhooks.clientId, email: users.email, name: oauthClient.name })
    .from(oauthClientWebhooks)
    .innerJoin(oauthAppPolicy, eq(oauthAppPolicy.clientId, oauthClientWebhooks.clientId))
    .innerJoin(oauthClient, eq(oauthClient.clientId, oauthClientWebhooks.clientId))
    .innerJoin(users, eq(users.id, oauthAppPolicy.ownerUserId))
    .where(eq(oauthClientWebhooks.failureEmailPending, true))
    .limit(20);
  for (const app of pending) {
    try {
      await notify(app.email, app.name ?? 'Your app');
      await database
        .update(oauthClientWebhooks)
        .set({ failureEmailPending: false })
        .where(eq(oauthClientWebhooks.clientId, app.clientId));
    } catch {
      logger.warn('[PartnerWebhooks] Failure notification will retry');
    }
  }
  // Ledger cancellation is authoritative; cancelling queued jobs also avoids pointless wakeups.
  // A verification is the one delivery an endpoint that is off may still receive.
  await database
    .update(webhookDeliveries)
    .set({ status: 'cancelled', lastError: 'endpoint_disabled', settledAt: new Date() })
    .where(
      and(
        inArray(webhookDeliveries.status, OPEN_STATUSES),
        ne(webhookDeliveries.event, 'webhook.verification'),
        inArray(
          webhookDeliveries.clientId,
          database
            .select({ clientId: oauthClientWebhooks.clientId })
            .from(oauthClientWebhooks)
            .where(eq(oauthClientWebhooks.enabled, false)),
        ),
      ),
    );
}

/** Endpoints are disabled after three days of failures; at two, someone should already be looking. */
export const PARTNER_WEBHOOK_FAILING_ALERT_MS = 48 * 60 * 60 * 1000;
const FAILING_ALERT_COOLDOWN_MS = 60 * 60 * 1000;
let lastFailingAlertAt: number | undefined;

/**
 * One error-level line, at most once an hour, naming the apps whose endpoint has
 * failed for over 48 hours and is still enabled: the hours before the three-day
 * disable, or any endpoint the disable step has not reached.
 */
export async function reportFailingPartnerWebhooks(database: Database = db, now = new Date()): Promise<void> {
  if (lastFailingAlertAt !== undefined && now.getTime() - lastFailingAlertAt < FAILING_ALERT_COOLDOWN_MS) return;
  const failing = await database
    .select({ clientId: oauthClientWebhooks.clientId, failingSince: oauthClientWebhooks.failingSince })
    .from(oauthClientWebhooks)
    .where(
      and(
        eq(oauthClientWebhooks.enabled, true),
        sql`${oauthClientWebhooks.lastFailureAt} >= now() - interval '1 day'`,
        lt(oauthClientWebhooks.failingSince, new Date(now.getTime() - PARTNER_WEBHOOK_FAILING_ALERT_MS)),
      ),
    )
    .orderBy(asc(oauthClientWebhooks.failingSince))
    .limit(20);
  if (failing.length === 0) return;
  lastFailingAlertAt = now.getTime();
  const oldest = failing[0].failingSince;
  logger.error('[PartnerWebhooks] Endpoint failing for over 48 hours', {
    endpoints: failing.length,
    client_ids: failing.map((endpoint) => endpoint.clientId),
    oldest_failing_hours: oldest ? Math.floor((now.getTime() - oldest.getTime()) / 3_600_000) : null,
    error: new Error('Partner webhook endpoint failing for over 48 hours and still enabled'),
  });
}

/** Lets a test start from a quiet alert. */
export function resetPartnerWebhookAlertForTests(): void {
  lastFailingAlertAt = undefined;
}

/** Repair jobs lost to a worker crash/lease failure without forgetting durable deliveries. */
export async function reconcilePartnerWebhookJobs(
  boss: Pick<PgBoss, 'getJobById' | 'deleteJob' | 'insert'>,
  database: Database = db,
): Promise<void> {
  await database.transaction(async (transaction) => {
    const nowMs = Date.now();
    const deliveries = await transaction
      .select({
        id: webhookDeliveries.id,
        attempts: webhookDeliveries.attempts,
        clientId: webhookDeliveries.clientId,
        event: webhookDeliveries.event,
        jobId: webhookDeliveries.jobId,
        nextAttemptAt: webhookDeliveries.nextAttemptAt,
      })
      .from(webhookDeliveries)
      .where(
        and(
          inArray(webhookDeliveries.status, OPEN_STATUSES),
          lte(webhookDeliveries.nextReconcileAt, new Date(nowMs)),
          lt(webhookDeliveries.createdAt, new Date(nowMs - 60_000)),
        ),
      )
      .orderBy(asc(webhookDeliveries.nextReconcileAt), asc(webhookDeliveries.id))
      .limit(100)
      .for('update', { skipLocked: true });
    const adapter = enqueueOn(transaction);
    for (const delivery of deliveries) {
      const currentJobId = delivery.jobId ?? delivery.id;
      const job = await boss.getJobById<DeliveryJobData>(PARTNER_WEBHOOK_DELIVERY_QUEUE, currentJobId, {
        db: adapter,
      });
      if (job && job.state !== 'failed' && job.state !== 'cancelled' && job.state !== 'completed') {
        // Alive: look again a minute after it is due, not every minute until then.
        await transaction
          .update(webhookDeliveries)
          .set({ nextReconcileAt: new Date(Math.max(nowMs, job.startAfter.getTime()) + 60_000) })
          .where(eq(webhookDeliveries.id, delivery.id));
        continue;
      }
      const recoveryAttempt = Math.max(
        delivery.attempts,
        job?.state === 'failed' ? (job.data.recoveryAttempt ?? job.retryCount) + 1 : 0,
      );
      const plannedAt = delivery.nextAttemptAt?.getTime() ?? 0;
      const startAt =
        plannedAt > nowMs
          ? plannedAt
          : recoveryAttempt === 0
            ? nowMs
            : nowMs + retryDelaySeconds(recoveryAttempt, Math.random()) * 1000;
      if (job) await boss.deleteJob(PARTNER_WEBHOOK_DELIVERY_QUEUE, currentJobId, { db: adapter });
      const jobId = randomUUID();
      await transaction
        .update(webhookDeliveries)
        .set({ jobId, nextAttemptAt: new Date(startAt), nextReconcileAt: new Date(startAt + 60_000) })
        .where(eq(webhookDeliveries.id, delivery.id));
      await boss.insert(
        PARTNER_WEBHOOK_DELIVERY_QUEUE,
        [deliveryJob(delivery, jobId, { startAfter: new Date(startAt), recoveryAttempt })],
        { db: adapter },
      );
    }
  });
}

/** Deletes in bounded batches until a short batch or the time budget, so pruning keeps up with any backlog. */
async function deleteInBatches(deleteBatch: () => Promise<number>, deadline: number): Promise<void> {
  while ((await deleteBatch()) === PRUNE_BATCH_SIZE && Date.now() < deadline);
}

export async function prunePartnerWebhookHistory(database: Database = db): Promise<void> {
  const now = new Date();
  const deadline = now.getTime() + PRUNE_BUDGET_MS;
  const settledCutoff = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const relayCutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  // Bounded statements keep maintenance away from request transactions.
  await deleteInBatches(
    async () =>
      (
        await database
          .delete(webhookDeliveries)
          .where(
            inArray(
              webhookDeliveries.id,
              database
                .select({ id: webhookDeliveries.id })
                .from(webhookDeliveries)
                .where(
                  and(
                    inArray(webhookDeliveries.status, ['delivered', 'failed', 'cancelled']),
                    sql`coalesce(${webhookDeliveries.settledAt}, ${webhookDeliveries.createdAt}) < ${settledCutoff.toISOString()}::timestamptz`,
                  ),
                )
                .limit(PRUNE_BATCH_SIZE),
            ),
          )
          .returning({ id: webhookDeliveries.id })
      ).length,
    deadline,
  );
  await deleteInBatches(
    async () =>
      (
        await database
          .delete(partnerWebhookOutbox)
          .where(
            inArray(
              partnerWebhookOutbox.id,
              database
                .select({ id: partnerWebhookOutbox.id })
                .from(partnerWebhookOutbox)
                .where(lt(partnerWebhookOutbox.relayedAt, relayCutoff))
                .limit(PRUNE_BATCH_SIZE),
            ),
          )
          .returning({ id: partnerWebhookOutbox.id })
      ).length,
    deadline,
  );
  await database
    .update(oauthClientWebhooks)
    .set({ previousSecret: null, previousSecretExpiresAt: null })
    .where(lt(oauthClientWebhooks.previousSecretExpiresAt, now));
  await database.delete(partnerWebhookDebounce).where(
    or(
      notExists(
        database
          .select({ id: oauthConnections.id })
          .from(oauthConnections)
          .where(
            and(
              eq(oauthConnections.id, partnerWebhookDebounce.connectionId),
              eq(oauthConnections.generation, partnerWebhookDebounce.connectionGeneration),
              isNull(oauthConnections.revokedAt),
            ),
          ),
      ),
      and(
        eq(partnerWebhookDebounce.pending, false),
        lt(partnerWebhookDebounce.lastEnqueuedAt, new Date(now.getTime() - 60_000)),
      ),
    ),
  );
}

function partnerWebhooksPaused(): boolean {
  const mode = readPartnerOAuthMode();
  return mode === 'off' || mode === 'hold';
}

export async function startPartnerWebhooks(boss: PgBoss): Promise<void> {
  if (partnerWebhooksPaused()) return;
  let resealCursor: string | undefined;
  await boss.schedule(PARTNER_WEBHOOK_MAINTENANCE_QUEUE, '* * * * *', null, { tz: 'UTC' });
  await boss.work(PARTNER_WEBHOOK_MAINTENANCE_QUEUE, async () => {
    if (partnerWebhooksPaused()) return;
    let failed = false;
    for (const [step, run] of [
      ['produce', () => produceLogbookWebhookEvents()],
      [
        'relay',
        async () => {
          for (let page = 0; page < 10; page++) {
            if ((await relayPartnerWebhookEvents(boss)) < RELAY_PAGE_SIZE) break;
          }
        },
      ],
      ['disable', () => disableFailingPartnerWebhooks()],
      ['failing-alert', () => reportFailingPartnerWebhooks()],
      ['reconcile', () => reconcilePartnerWebhookJobs(boss)],
      [
        'reseal',
        async () => {
          resealCursor = await resealWebhookSettings(resealCursor);
        },
      ],
      ['prune', () => prunePartnerWebhookHistory()],
      ['health', () => reportPartnerFeedHealth()],
    ] as const) {
      try {
        await run();
      } catch {
        failed = true;
        logger.warn('[PartnerWebhooks] Maintenance step failed', { step });
      }
    }
    if (failed) throw new Error('Partner webhook maintenance failed');
  });
  const handleDeliveries = async (jobs: Job<DeliveryJobData>[]) => {
    try {
      for (const job of jobs) {
        if (partnerWebhooksPaused()) throw new Error('Partner webhooks paused');
        await deliverPartnerWebhook(job.data.deliveryId, { boss, jobId: job.id });
      }
    } catch {
      throw new Error('Partner webhook delivery failed');
    }
  };
  // `groupConcurrency` counts active jobs per app across every replica when it
  // fetches, so an app's queued backlog is skipped rather than blocking others.
  // It is not exact under concurrent fetches; the claim in the handler is.
  await boss.work<DeliveryJobData>(
    PARTNER_WEBHOOK_DELIVERY_QUEUE,
    { localConcurrency: 8, groupConcurrency: 1, minPriority: REAL_DELIVERY_PRIORITY, pollingIntervalSeconds: 1 },
    handleDeliveries,
  );
  // Tests and verifications: one worker of their own, so pressing Test never delays a climber's event.
  await boss.work<DeliveryJobData>(
    PARTNER_WEBHOOK_DELIVERY_QUEUE,
    { localConcurrency: 1, groupConcurrency: 1, maxPriority: TEST_DELIVERY_PRIORITY, pollingIntervalSeconds: 1 },
    handleDeliveries,
  );
}
