import { beforeEach, describe, expect, it } from 'vitest';
import { markUserDataComplete, runMigrations, stampLocalUserId } from '@boardsesh/offline-sync';
import { createTestDatabase, type TestSqliteDb } from '@boardsesh/offline-sync/testing';
import { readVideoTicksLocal } from '../../../db/queries/video-ticks-local';

let db: TestSqliteDb;

beforeEach(async () => {
  db = createTestDatabase();
  await runMigrations(db);
  await stampLocalUserId(db, 'owner');
  await db.runAsync(
    `INSERT INTO boardsesh_ticks
      (uuid, user_id, board_type, climb_uuid, angle, is_mirror, status, climbed_at, session_id, mutation_group_uuid)
     VALUES ('tick','owner','kilter','tall',40,1,'attempt','2026-11-17 00:01:00','session','tick'),
            ('copy','owner','kilter','tall',40,1,'attempt','2026-11-17 00:01:00','session','tick'),
            ('offline',NULL,'tension','open',35,0,'flash','2026-11-17 00:04:00',NULL,NULL),
            ('other','other','kilter','other',40,1,'send','2026-11-17 00:12:00',NULL,NULL)`,
  );
  await db.runAsync(
    `INSERT INTO board_climbs (uuid, board_type, layout_id, name) VALUES ('tall','kilter',8,'Tall Order')`,
  );
});

describe('recording review logbook evidence', () => {
  it('declines incomplete sync and an archive from a different account', async () => {
    expect(await readVideoTicksLocal(db, 'owner')).toBeNull();
    await markUserDataComplete(db);
    expect(await readVideoTicksLocal(db, 'other')).toBeNull();
  });

  it('keeps the canonical tick and offline writes, without another account’s rows', async () => {
    await markUserDataComplete(db);
    const rows = await readVideoTicksLocal(db, 'owner');
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          uuid: 'tick',
          climbName: 'Tall Order',
          layoutId: 8,
          sessionId: 'session',
          isMirror: true,
          status: 'attempt',
        }),
        expect.objectContaining({ uuid: 'offline', climbName: null, layoutId: null, isMirror: false, status: 'flash' }),
      ]),
    );
  });
});
