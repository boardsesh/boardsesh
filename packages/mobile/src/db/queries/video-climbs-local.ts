import { assertLocalUserDataOwner, type SqlExecutor } from '@boardsesh/offline-sync';

/** The climbs of saved videos, many at once. The archive of the videos is a database of its own. */
type ClimbKey = { boardName: string; climbUuid: string };

/** What the boards on this phone call these climbs. A draft of somebody else reads as missing, as everywhere. */
export function climbNamesLocal(
  db: SqlExecutor,
  viewerId: string,
  climbs: readonly ClimbKey[],
): Promise<(ClimbKey & { name: string })[]> {
  return db.getAllAsync(
    `SELECT c.board_type AS boardName, c.uuid AS climbUuid, c.name
     FROM json_each(?) wanted JOIN board_climbs c
       ON c.uuid = json_extract(wanted.value, '$[1]') AND c.board_type = json_extract(wanted.value, '$[0]')
     WHERE c.name <> '' AND (COALESCE(c.is_draft, 0) = 0 OR c.user_id = ?)`,
    [JSON.stringify(climbs.map(({ boardName, climbUuid }) => [boardName, climbUuid])), viewerId],
  );
}

/** Which session each of the viewer's own logs is in, and when it was, which is where a log without one is listed. */
export async function sessionsOfLogsLocal(
  db: SqlExecutor,
  viewerId: string,
  logs: readonly string[],
): Promise<{ uuid: string; sessionId: string | null; climbedAt: string }[]> {
  // These few logs are enough, so the rest of the logbook doesn't have to be here.
  if ((await assertLocalUserDataOwner(db, viewerId)) !== 'ok') {
    return [];
  }
  return db.getAllAsync(
    `SELECT uuid, session_id AS sessionId, climbed_at AS climbedAt FROM boardsesh_ticks
     WHERE uuid IN (SELECT value FROM json_each(?)) AND climbed_at IS NOT NULL AND (user_id = ? OR user_id IS NULL)`,
    [JSON.stringify(logs), viewerId],
  );
}
