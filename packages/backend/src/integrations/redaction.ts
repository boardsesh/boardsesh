import { and, eq, inArray, isNotNull, isNull, or } from 'drizzle-orm';
import { integrationExports } from '@boardsesh/db/schema';
import type { Database } from '../db/client';
import type { ProviderName } from './registry';

/** Caller holds the credential lock; keep only internal duplicate-prevention evidence. */
export async function redactIntegrationExports(
  transaction: Pick<Database, 'update'>,
  userId: string,
  provider: ProviderName,
): Promise<void> {
  const owned = and(eq(integrationExports.userId, userId), eq(integrationExports.provider, provider));
  // Known pre-dispatch cancellations may be explicitly retried after a new link.
  // Capture that distinction before removing the snapshot; old errors without
  // snapshots cannot prove that Strava never received the activity.
  await transaction
    .update(integrationExports)
    .set({ status: 'cancelled' })
    .where(
      and(
        owned,
        isNull(integrationExports.dispatchedAt),
        or(
          inArray(integrationExports.status, ['queued', 'cancelled']),
          and(eq(integrationExports.status, 'error'), isNotNull(integrationExports.snapshot)),
        ),
      ),
    );
  await transaction
    .update(integrationExports)
    .set({ status: 'uncertain' })
    .where(and(owned, inArray(integrationExports.status, ['queued', 'uploading', 'pending', 'error', 'uncertain'])));
  await transaction
    .update(integrationExports)
    .set({
      externalActivityId: null,
      externalAccountId: null,
      snapshot: null,
      error: null,
      updatedAt: new Date(),
    })
    .where(owned);
}
