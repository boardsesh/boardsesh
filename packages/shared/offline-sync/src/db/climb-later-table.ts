// The phone's copy of the climbs a climber saved for later (#6002), the same
// columns `syncClimbLater` sends. One row per climb: angle and mirror say how it
// was seen and are not part of its key. `climb_uuid` is the uuid that was tapped;
// `canonical_climb_uuid` is the climb the server shows for it, when that is
// another one. Pulled ticks carry that uuid, so a send can only be matched by it.
//
// Created at the end of every `runMigrations` without raising the schema
// version, as `board_climb_ratings` is: raising it would lock the previous
// stable bundle out of its logbook and outbox after an OTA rollback. That bundle
// does not know this table and never clears it, so the trigger does: dropping
// the owner stamp is part of every sign-out and account change, in every bundle.
export const CLIMB_LATER_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS user_climb_later (
    board_type TEXT NOT NULL,
    climb_uuid TEXT NOT NULL,
    angle INTEGER,
    is_mirror INTEGER NOT NULL DEFAULT 0,
    saved_at TEXT NOT NULL,
    user_id TEXT,
    created_at TEXT,
    updated_at TEXT,
    canonical_climb_uuid TEXT,
    PRIMARY KEY (board_type, climb_uuid)
  );
  CREATE TRIGGER IF NOT EXISTS clear_climb_later_on_logout
    AFTER DELETE ON sync_meta WHEN OLD.key = 'local_user_id'
    BEGIN
      DELETE FROM user_climb_later;
      DELETE FROM sync_meta WHERE key IN ('checkpoint:user_climb_later', 'checkpoint:climb-later-mode');
    END;`;
