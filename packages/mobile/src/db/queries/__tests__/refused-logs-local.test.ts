import { expect, it } from 'vite-plus/test';
import { enqueue, runMigrations } from '@boardsesh/offline-sync';
import { createTestDatabase } from '@boardsesh/offline-sync/testing';
import { readRefusedLogsLocal } from '../refused-logs-local';

it('names the refused logs of that climb, and none that is still on its way', async () => {
  const db = createTestDatabase();
  try {
    await runMigrations(db);
    const save = (uuid: string, climbUuid: string) => enqueue(db, 'boardsesh_ticks', 'create', { climbUuid }, uuid);
    await save('refused', 'abc');
    await save('elsewhere', 'other');
    await enqueue(db, 'boardsesh_ticks', 'update', { climbUuid: 'abc' }, 'an-edit', { entityKey: 'on-server' });
    await db.runAsync("UPDATE pending_mutations SET status = 'dead_letter', last_error = 'no'");
    await save('waiting', 'abc');
    expect(await readRefusedLogsLocal(db, 'abc')).toEqual(['refused']);
  } finally {
    db.close();
  }
});
