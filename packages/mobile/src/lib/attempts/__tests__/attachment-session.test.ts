import { beforeEach, describe, expect, it } from 'vitest';
import { enqueue, markUserDataComplete, runMigrations, stampLocalUserId } from '@boardsesh/offline-sync';
import { createTestDatabase, type TestSqliteDb } from '@boardsesh/offline-sync/testing';
import { attachmentSession } from '../attachment-session';
import { project } from './fixtures';

let db: TestSqliteDb;
const queued = '11ea5a35-d04f-4208-86cc-f71aaff9f46e';
const unlinked = { ...project, tickUuid: null, sessionId: null };
const linked = { ...project, tickUuid: 'previous', sessionId: 'previous-session' };

beforeEach(async () => {
  db = createTestDatabase();
  await runMigrations(db);
  await stampLocalUserId(db, 'owner');
  await db.runAsync(
    `INSERT INTO boardsesh_ticks (uuid, user_id, board_type, climb_uuid, angle, status, session_id)
     VALUES (?, NULL, 'kilter', 'climb', 40, 'attempt', 'queued-session'),
            ('foreign', 'other', 'kilter', 'climb', 40, 'send', 'private')`,
    [queued],
  );
  await enqueue(db, 'boardsesh_ticks', 'create', { sessionId: 'queued-session', climbUuid: 'climb' }, queued);
});

describe('attaching videos to a log', () => {
  it('uses a queued log’s session for a pre-log recording opened from climb details', async () => {
    await markUserDataComplete(db);
    expect(await attachmentSession(db, 'owner', project, [unlinked], queued)).toBe('queued-session');
  });

  it('retains a session known for that tick only, even without the local logbook', async () => {
    expect(await attachmentSession(null, 'owner', project, [unlinked, linked], 'previous')).toBe('previous-session');
    expect(await attachmentSession(null, 'owner', linked, [unlinked], 'previous')).toBe('previous-session');
    expect(await attachmentSession(null, 'owner', project, [linked], 'different')).toBeNull();
    expect(await attachmentSession(null, 'owner', project, [linked], null)).toBeNull();
  });

  it('cannot read incomplete, foreign or unrelated tick sessions', async () => {
    expect(await attachmentSession(db, 'owner', project, [unlinked], queued)).toBeNull();
    await markUserDataComplete(db);
    expect(await attachmentSession(db, 'other', project, [unlinked], queued)).toBeNull();
    expect(await attachmentSession(db, 'owner', project, [unlinked], 'foreign')).toBeNull();
    const otherClimb = { ...project, climbUuid: 'another' };
    expect(await attachmentSession(db, 'owner', otherClimb, [otherClimb], queued)).toBeNull();
    const otherBoard = { ...project, boardName: 'tension' };
    expect(await attachmentSession(db, 'owner', otherBoard, [otherBoard], queued)).toBeNull();
  });
});
