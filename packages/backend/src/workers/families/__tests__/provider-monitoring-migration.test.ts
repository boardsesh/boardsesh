import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { createDb } from '@boardsesh/db/client';
import { ensureProviderSyncControl, routineSyncRecorder } from '@boardsesh/db/queries';
import { providerSyncControls } from '@boardsesh/db/schema';

it('keeps the credential transaction usable before the monitoring migration lands', async () => {
  await createDb().transaction(async (transaction) => {
    await transaction.execute(sql`
      CREATE TEMP TABLE provider_sync_controls (
        user_id text, board_type text, linked boolean, PRIMARY KEY (user_id, board_type)
      ) ON COMMIT DROP
    `);
    await ensureProviderSyncControl(transaction, { userId: 'routine-a', boardType: 'tension' });
    const record = routineSyncRecorder({
      userId: 'routine-a',
      boardType: 'tension',
      linkGeneration: randomUUID(),
      runId: randomUUID(),
    });
    await record(transaction, 'succeeded');
    const links = await transaction.select({ linked: providerSyncControls.linked }).from(providerSyncControls);
    expect(links).toEqual([{ linked: true }]);
  });
});
