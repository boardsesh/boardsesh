import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { and, eq, isNotNull } from 'drizzle-orm';
import { z } from 'zod';
import { integrationCredentials } from '@boardsesh/db/schema';
import { db } from '../db/client';
import { requireJobQueue } from '../services/job-queue';
import { enqueueBackgroundJob } from '../workers/jobs';
import { readJsonBody, sendJson } from './http-utils';
import { logger } from '../utils/logger';

const eventSchema = z.object({
  object_type: z.enum(['athlete', 'activity']),
  object_id: z.number().int().positive().safe(),
  owner_id: z.number().int().positive().safe(),
  subscription_id: z.number().int().positive().safe(),
  aspect_type: z.enum(['create', 'update', 'delete']),
  updates: z.object({ authorized: z.string().optional() }).optional(),
});

function tokenMatches(candidate: string | null): boolean {
  const expected = process.env.STRAVA_WEBHOOK_VERIFY_TOKEN;
  if (!expected || !candidate) {
    return false;
  }
  const first = Buffer.from(expected);
  const second = Buffer.from(candidate);
  return first.length === second.length && timingSafeEqual(first, second);
}

/** Acknowledge only after durable enqueue. Never trust an unsigned event to revoke a connection. */
export async function handleStravaWebhook(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  if (req.method === 'GET') {
    const challenge = url.searchParams.get('hub.challenge');
    if (
      url.searchParams.get('hub.mode') !== 'subscribe' ||
      !challenge ||
      challenge.length > 1024 ||
      !tokenMatches(url.searchParams.get('hub.verify_token'))
    ) {
      sendJson(res, 403, { error: 'Invalid subscription verification' });
      return;
    }
    sendJson(res, 200, { 'hub.challenge': challenge });
    return;
  }
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }
  let event: z.infer<typeof eventSchema>;
  try {
    event = eventSchema.parse(JSON.parse(await readJsonBody(req, 16_384)));
  } catch {
    sendJson(res, 400, { error: 'Invalid webhook event' });
    return;
  }
  if (
    !process.env.STRAVA_WEBHOOK_SUBSCRIPTION_ID ||
    String(event.subscription_id) !== process.env.STRAVA_WEBHOOK_SUBSCRIPTION_ID
  ) {
    sendJson(res, 403, { error: 'Unknown subscription' });
    return;
  }
  if (
    event.object_type !== 'athlete' ||
    event.aspect_type !== 'update' ||
    event.updates?.authorized !== 'false' ||
    event.object_id !== event.owner_id
  ) {
    sendJson(res, 200, {});
    return;
  }
  try {
    const credentials = await db
      .select({ id: integrationCredentials.id, connectionGeneration: integrationCredentials.connectionGeneration })
      .from(integrationCredentials)
      .where(
        and(
          eq(integrationCredentials.provider, 'strava'),
          eq(integrationCredentials.externalAccountId, String(event.owner_id)),
          isNotNull(integrationCredentials.encryptedAccessToken),
        ),
      );
    for (const credential of credentials) {
      await enqueueBackgroundJob(db, requireJobQueue(), {
        family: 'strava-revocation',
        payload: { credentialId: String(credential.id), connectionGeneration: credential.connectionGeneration },
      });
    }
    sendJson(res, 200, {});
  } catch {
    logger.warn('[Integrations] Could not persist Strava revocation check');
    sendJson(res, 503, { error: 'Webhook temporarily unavailable' });
  }
}
