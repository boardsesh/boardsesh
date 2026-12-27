import { ensureMutationQueueTable, runMigrations, stampLocalUserId } from '@boardsesh/offline-sync';
import { createTestDatabase, type TestSqliteDb } from '@boardsesh/offline-sync/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { climbNamesLocal, sessionsOfLogsLocal } from '../video-climbs-local';

let db: TestSqliteDb;
beforeEach(async () => {
  db = createTestDatabase();
  await ensureMutationQueueTable(db);
  await runMigrations(db);
});

const addClimb = (
  uuid: string,
  { board = 'kilter', name = uuid as string | null, isDraft = 0, owner = null as string | null } = {},
) =>
  db.runAsync(
    `INSERT INTO board_climbs(uuid, board_type, layout_id, name, is_draft, user_id) VALUES (?, ?, 1, ?, ?, ?)`,
    [uuid, board, name, isDraft, owner],
  );
const kilter = (climbUuid: string) => ({ boardName: 'kilter', climbUuid });

describe('the names of climbs', () => {
  it('come for many at once, and never from a draft of somebody else or from another board', async () => {
    await addClimb('one', { name: 'The ridge' });
    await addClimb('withdrawn', { name: '' });
    await addClimb('unnamed', { name: null });
    await addClimb('my-draft', { isDraft: 1, owner: 'me' });
    await addClimb('their-draft', { isDraft: 1, owner: 'them' });
    await addClimb('elsewhere', { board: 'tension' });
    const asked = ['one', 'withdrawn', 'unnamed', 'my-draft', 'their-draft', 'elsewhere', 'unknown'].map((climbUuid) =>
      kilter(climbUuid),
    );
    const names = await climbNamesLocal(db, 'me', asked);
    expect(names.sort((left, right) => left.name.localeCompare(right.name))).toEqual([
      { boardName: 'kilter', climbUuid: 'my-draft', name: 'my-draft' },
      { boardName: 'kilter', climbUuid: 'one', name: 'The ridge' },
    ]);
  });
});

describe('the sessions of logs', () => {
  it('are only read from the logbook of whoever is signed in', async () => {
    const at = '2026-12-20 19:00:00';
    for (const [uuid, owner, session] of [
      ['mine', 'me', 'evening'],
      ['offline', null, null],
      ['theirs', 'them', 'other'],
    ]) {
      await db.runAsync('INSERT INTO boardsesh_ticks(uuid, user_id, session_id, climbed_at) VALUES (?, ?, ?, ?)', [
        uuid as string,
        owner,
        session,
        at,
      ]);
    }
    await stampLocalUserId(db, 'me');
    const logs = ['mine', 'offline', 'theirs', 'unknown'];
    const found = await sessionsOfLogsLocal(db, 'me', logs);
    expect(found.sort((left, right) => left.uuid.localeCompare(right.uuid))).toEqual([
      { uuid: 'mine', sessionId: 'evening', climbedAt: at },
      { uuid: 'offline', sessionId: null, climbedAt: at },
    ]);
    expect(await sessionsOfLogsLocal(db, 'them', logs)).toEqual([]);
  });
});
