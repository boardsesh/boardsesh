import { expect, it } from 'vitest';
import { createTestDatabase } from '../../testing';
import { stampLocalUserId, getLocalUserId } from '../../sync/local-user-owner';
import { deleteUserCheckpoints } from '../../sync/checkpoints';
import { runMigrations } from '../migrations';

// Test builds kept Climb later in a table of its own (#6002). It is not made or
// read any more, but a phone that has it keeps it, for the build before this one
// after an OTA rollback.

it('empties the table an earlier build left on the phone when the climber signs out', async () => {
  const db = createTestDatabase();
  await runMigrations(db);
  await db.execAsync(`
    CREATE TABLE user_climb_later (board_type TEXT, climb_uuid TEXT, saved_at TEXT, user_id TEXT);
    CREATE TRIGGER clear_climb_later_on_logout
      AFTER DELETE ON sync_meta WHEN OLD.key = 'local_user_id'
      BEGIN
        DELETE FROM user_climb_later;
        DELETE FROM sync_meta WHERE key IN ('checkpoint:user_climb_later', 'checkpoint:climb-later-mode');
      END;
    INSERT INTO user_climb_later VALUES ('kilter', 'climb', '2026-12-01T10:00:00.000Z', 'viewer');`);
  await runMigrations(db);
  await stampLocalUserId(db, 'viewer');
  const left = () => db.getFirstAsync<{ rows: number }>('SELECT count(*) AS rows FROM user_climb_later');
  expect(await left()).toEqual({ rows: 1 });

  await deleteUserCheckpoints(db);
  expect(await getLocalUserId(db)).toBeNull();
  expect(await left()).toEqual({ rows: 0 });
  db.close();
});
