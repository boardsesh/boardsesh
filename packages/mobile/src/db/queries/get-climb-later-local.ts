import {
  assertLocalUserDataOwner,
  canServeLocalUserData,
  isTableCovered,
  type SqlExecutor,
} from '@boardsesh/offline-sync';
import { isClimbLaterSentBy, type ClimbLaterSave } from '@boardsesh/climb-actions';

type SavedRow = {
  board_type: string;
  climb_uuid: string;
  angle: number | null;
  is_mirror: number | null;
  saved_at: string;
};

type SendRow = {
  board_type: string;
  climb_uuid: string;
  status: string;
  climbed_at: string;
  created_at: string | null;
};

type QueuedWrite = { operation: string; payload: string };

const climbKey = (boardType: string, climbUuid: string) => `${boardType}:${climbUuid}`;

/**
 * Lay the taps still waiting in the outbox over a list of saves, oldest tap
 * first. Dead letters count too: the climber did save or remove the climb, and
 * the write is theirs to retry in Sync issues.
 *
 * As on the server, the later save wins and a remove takes only the save it
 * named. Every time here is `toISOString` text, the phone's or the server's, so
 * text order is time order.
 *
 * An outbox that belongs to another account, on a phone whose sign-out wipe
 * failed, changes nothing.
 */
export async function withQueuedClimbLaterWrites(
  db: SqlExecutor,
  viewerId: string,
  saves: readonly ClimbLaterSave[],
): Promise<ClimbLaterSave[]> {
  const queued = await db.getAllAsync<QueuedWrite>(
    `SELECT operation, payload FROM pending_mutations
     WHERE table_name = 'user_climb_later' AND status IN ('pending', 'dead_letter')
     ORDER BY created_at ASC, id ASC`,
  );
  if (queued.length === 0 || (await assertLocalUserDataOwner(db, viewerId)) === 'mismatch') {
    return [...saves];
  }
  const saveByClimb = new Map(saves.map((save) => [climbKey(save.boardType, save.climbUuid), save]));
  for (const write of queued) {
    const { boardType, climbUuid, savedAt, angle, isMirror } = JSON.parse(write.payload) as ClimbLaterSave;
    const key = climbKey(boardType, climbUuid);
    const current = saveByClimb.get(key);
    if (write.operation === 'create') {
      if (!current || current.savedAt < savedAt) {
        saveByClimb.set(key, { boardType, climbUuid, angle: angle ?? null, isMirror: isMirror ?? false, savedAt });
      }
    } else if (current && current.savedAt <= savedAt) {
      saveByClimb.delete(key);
    }
  }
  return [...saveByClimb.values()];
}

/**
 * The climber's open Climb later list from this phone: what they saved, minus
 * what they have sent since (`isClimbLaterSentBy`). Null when the phone cannot
 * answer, because the first pull of the table has not finished, the server does
 * not serve it, or the rows are not this climber's. That is never an empty list.
 *
 * Two statements and one pass, whatever the length of the list.
 */
export async function readClimbLaterLocal(db: SqlExecutor, viewerId: string): Promise<ClimbLaterSave[] | null> {
  const canServe = async () =>
    (await canServeLocalUserData(db, viewerId)) && (await isTableCovered(db, 'user_climb_later'));
  if (!(await canServe())) {
    return null;
  }
  const rows = await db.getAllAsync<SavedRow>(
    `SELECT board_type, climb_uuid, angle, is_mirror, saved_at FROM user_climb_later
     WHERE user_id = ? OR user_id IS NULL`,
    [viewerId],
  );
  const saves = await withQueuedClimbLaterWrites(
    db,
    viewerId,
    rows.map((row) => ({
      boardType: row.board_type,
      climbUuid: row.climb_uuid,
      angle: row.angle,
      isMirror: row.is_mirror === 1,
      savedAt: row.saved_at,
    })),
  );
  // Read last, so a send logged during the reads above is seen.
  const sends = await db.getAllAsync<SendRow>(
    `SELECT board_type, climb_uuid, status, climbed_at, created_at FROM boardsesh_ticks
     WHERE status IN ('flash', 'send') AND climbed_at IS NOT NULL AND (user_id = ? OR user_id IS NULL)
       AND climb_uuid IN (
         SELECT climb_uuid FROM user_climb_later
         UNION SELECT json_extract(payload, '$.climbUuid') FROM pending_mutations
           WHERE table_name = 'user_climb_later' AND operation = 'create')`,
    [viewerId],
  );
  if (!(await canServe())) {
    return null;
  }
  const saveByClimb = new Map(saves.map((save) => [climbKey(save.boardType, save.climbUuid), save]));
  for (const send of sends) {
    const key = climbKey(send.board_type, send.climb_uuid);
    const save = saveByClimb.get(key);
    if (
      save &&
      isClimbLaterSentBy(save, { status: send.status, climbedAt: send.climbed_at, createdAt: send.created_at })
    ) {
      saveByClimb.delete(key);
    }
  }
  return [...saveByClimb.values()];
}
