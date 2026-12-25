import {
  assertLocalUserDataOwner,
  canServeLocalUserData,
  isTableCovered,
  type SqlExecutor,
} from '@boardsesh/offline-sync';
import {
  isClimbLaterSentBy,
  nameSavesAsTapped,
  type ClimbLaterRef,
  type ClimbLaterSave,
} from '@boardsesh/climb-actions';

type SavedRow = {
  board_type: string;
  climb_uuid: string;
  angle: number | null;
  is_mirror: number | null;
  saved_at: string;
  canonical_climb_uuid: string | null;
};

type SendRow = {
  board_type: string;
  climb_uuid: string;
  status: string;
  climbed_at: string;
  created_at: string | null;
};

type QueuedWrite = Pick<ClimbLaterSave, 'boardType' | 'climbUuid'> &
  Partial<Pick<ClimbLaterSave, 'angle' | 'isMirror' | 'savedAt'>> & { operation: string };

/** Shown for a waiting save without a time (`sendableSavedAt`): last on the list, until the server's own. */
const NO_TIME = '1970-01-01T00:00:00.000Z';

export type LocalClimbLater = {
  /** The list: what was saved and not sent since. */
  saves: ClimbLaterSave[];
  /** Saves of climbs sent since. The server holds them and its limit counts them. */
  sent: ClimbLaterRef[];
};

const climbKey = (boardType: string, climbUuid: string) => `${boardType}:${climbUuid}`;

async function readSavedRows(db: SqlExecutor, viewerId: string): Promise<ClimbLaterSave[]> {
  const rows = await db.getAllAsync<SavedRow>(
    `SELECT board_type, climb_uuid, angle, is_mirror, saved_at, canonical_climb_uuid FROM user_climb_later
     WHERE user_id = ? OR user_id IS NULL`,
    [viewerId],
  );
  return rows.map((row) => ({
    boardType: row.board_type,
    climbUuid: row.climb_uuid,
    angle: row.angle,
    isMirror: row.is_mirror === 1,
    savedAt: row.saved_at,
    ...(row.canonical_climb_uuid && row.canonical_climb_uuid !== row.climb_uuid
      ? { canonicalUuid: row.canonical_climb_uuid }
      : null),
  }));
}

/** Oldest tap first. Dead letters too: those taps are the climber's to retry in Sync issues. */
async function readQueuedWrites(db: SqlExecutor): Promise<QueuedWrite[]> {
  const queued = await db.getAllAsync<{ operation: string; payload: string }>(
    `SELECT operation, payload FROM pending_mutations
     WHERE table_name = 'user_climb_later' AND status IN ('pending', 'dead_letter')
     ORDER BY created_at ASC, id ASC`,
  );
  return queued.map(({ operation, payload }) => ({ ...(JSON.parse(payload) as ClimbLaterSave), operation }));
}

/**
 * Lay the taps still waiting over a list of saves. As on the server, the later
 * save wins and a remove takes only the save it named. Every time here is
 * `toISOString` text, the phone's or the server's, so text order is time order.
 * A write without a time counts as it does on the server: it is the latest tap.
 */
function withQueuedWrites(saves: readonly ClimbLaterSave[], queued: readonly QueuedWrite[]): ClimbLaterSave[] {
  const saveByClimb = new Map(saves.map((save) => [climbKey(save.boardType, save.climbUuid), save]));
  for (const { operation, boardType, climbUuid, savedAt, angle, isMirror } of queued) {
    const key = climbKey(boardType, climbUuid);
    const current = saveByClimb.get(key);
    if (operation === 'create') {
      if (!current || savedAt === undefined || current.savedAt < savedAt) {
        saveByClimb.set(key, {
          ...current,
          boardType,
          climbUuid,
          angle: angle ?? null,
          isMirror: isMirror ?? false,
          savedAt: savedAt ?? current?.savedAt ?? NO_TIME,
        });
      }
    } else if (current && (savedAt === undefined || current.savedAt <= savedAt)) {
      saveByClimb.delete(key);
    }
  }
  return [...saveByClimb.values()];
}

/**
 * The server's list as this phone knows it: under the uuids that were tapped
 * here, with the taps still in the outbox laid over it. A database that belongs
 * to another account, on a phone whose sign-out wipe failed, changes nothing.
 */
export async function withPhoneClimbLaterWrites(
  db: SqlExecutor,
  viewerId: string,
  entries: readonly ClimbLaterSave[],
): Promise<ClimbLaterSave[]> {
  if ((await assertLocalUserDataOwner(db, viewerId)) === 'mismatch') {
    return [...entries];
  }
  const queued = await readQueuedWrites(db);
  return withQueuedWrites(nameSavesAsTapped(entries, [...(await readSavedRows(db, viewerId)), ...queued]), queued);
}

/**
 * The climber's open Climb later list from this phone: what they saved, minus
 * what they have sent since (`isClimbLaterSentBy`). Null when the phone cannot
 * answer, because the first pull of the table has not finished, the server does
 * not serve it, or the rows are not this climber's. That is never an empty list.
 *
 * Three statements and one pass, whatever the length of the list, besides the
 * checks that the phone may answer. No ticks are read when nothing is held, as
 * for most climbers.
 */
export async function readClimbLaterLocal(db: SqlExecutor, viewerId: string): Promise<LocalClimbLater | null> {
  const canServe = async () =>
    (await canServeLocalUserData(db, viewerId)) && (await isTableCovered(db, 'user_climb_later'));
  if (!(await canServe())) {
    return null;
  }
  const held = withQueuedWrites(await readSavedRows(db, viewerId), await readQueuedWrites(db));
  if (held.length === 0) {
    return (await canServe()) ? { saves: [], sent: [] } : null;
  }
  // Read last, so a send logged during the reads above is seen.
  const sends = await db.getAllAsync<SendRow>(
    `SELECT board_type, climb_uuid, status, climbed_at, created_at FROM boardsesh_ticks
     WHERE status IN ('flash', 'send') AND climbed_at IS NOT NULL AND (user_id = ? OR user_id IS NULL)
       AND climb_uuid IN (
         SELECT climb_uuid FROM user_climb_later
         UNION SELECT canonical_climb_uuid FROM user_climb_later WHERE canonical_climb_uuid IS NOT NULL
         UNION SELECT json_extract(payload, '$.climbUuid') FROM pending_mutations
           WHERE table_name = 'user_climb_later' AND operation = 'create')`,
    [viewerId],
  );
  if (!(await canServe())) {
    return null;
  }
  // Pulled ticks name the climb the server shows, local ones the row that was tapped.
  const shownKeys = new Map(
    held.flatMap(({ boardType, climbUuid, canonicalUuid }) =>
      canonicalUuid ? [[climbKey(boardType, climbUuid), climbKey(boardType, canonicalUuid)]] : [],
    ),
  );
  const shownKey = (boardType: string, climbUuid: string) => {
    const key = climbKey(boardType, climbUuid);
    return shownKeys.get(key) ?? key;
  };
  const sendsByClimb = new Map<string, SendRow[]>();
  for (const send of sends) {
    const key = shownKey(send.board_type, send.climb_uuid);
    const climbSends = sendsByClimb.get(key);
    if (climbSends) {
      climbSends.push(send);
    } else {
      sendsByClimb.set(key, [send]);
    }
  }
  const isSent = (save: ClimbLaterSave) =>
    sendsByClimb
      .get(shownKey(save.boardType, save.climbUuid))
      ?.some((send) =>
        isClimbLaterSentBy(save, { status: send.status, climbedAt: send.climbed_at, createdAt: send.created_at }),
      );
  const read: LocalClimbLater = { saves: [], sent: [] };
  for (const save of held) {
    (isSent(save) ? read.sent : read.saves).push(save);
  }
  return read;
}
