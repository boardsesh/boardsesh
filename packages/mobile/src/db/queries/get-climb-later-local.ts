import { assertLocalUserDataOwner, canServeLocalUserData, type SqlExecutor } from '@boardsesh/offline-sync';
import { withdrawnClimbTombstoneSql } from '@boardsesh/offline-sync/withdrawn-climb';
import type { ClimbLaterSave } from '@boardsesh/climb-actions';
import type { GetMyClimbLaterQueryResponse } from '@boardsesh/graphql/operations';

type FavoriteRow = {
  board_name: string;
  climb_uuid: string;
  angle: number | null;
  created_at: string | null;
  canonical_climb_uuid: string | null;
};

type QueuedWrite = { operation: string; boardName: string; climbUuid: string; angle?: number };

/** A row without a time goes last, until the server's own has been pulled. */
const NO_TIME = '1970-01-01T00:00:00.000Z';

const climbKey = (boardType: string, climbUuid: string) => `${boardType}:${climbUuid}`;

/**
 * As `toISOString` writes a time, so text order is time order. Postgres gives up
 * to six decimals and leaves trailing zeros out, and the rest is cut off, not
 * rounded, as `climbLaterOrder` does on the server.
 */
function toMillisecondText(storedTime: string | null): string {
  const parts = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d+))?/.exec(storedTime ?? '');
  return parts ? `${parts[1]}T${parts[2]}.${(parts[3] ?? '').padEnd(3, '0').slice(0, 3)}Z` : NO_TIME;
}

/**
 * The favourites as saves, one per climb uuid. A climb hearted at several angles,
 * from before a favourite belonged to its climb, counts once: the newest row, and
 * of two as new the larger angle, as on the server. An angle of 0 is what a
 * favourite stores when nobody knew the angle, so it reads as none.
 *
 * A climb that was taken out of the catalogue is left out, as on the server.
 *
 * The link of a duplicate comes from any row with its uuid: a save made here has
 * none, and while it waits it can stand beside the server's row at another angle.
 */
async function readFavorites(db: SqlExecutor, viewerId: string): Promise<ClimbLaterSave[]> {
  const rows = await db.getAllAsync<FavoriteRow>(
    `SELECT f.board_name, f.climb_uuid, f.angle, f.created_at, f.canonical_climb_uuid
     FROM (
       SELECT board_name, climb_uuid, angle, created_at,
         MAX(canonical_climb_uuid) OVER (PARTITION BY board_name, climb_uuid) AS canonical_climb_uuid
       FROM user_favorites WHERE user_id = ? OR user_id IS NULL
     ) f
     LEFT JOIN board_climbs c ON c.board_type = f.board_name AND c.uuid = COALESCE(f.canonical_climb_uuid, f.climb_uuid)
     WHERE (${withdrawnClimbTombstoneSql('c.')}) IS NOT TRUE`,
    [viewerId],
  );
  const saves = new Map<string, ClimbLaterSave>();
  for (const row of rows) {
    const { board_name: boardType, climb_uuid: climbUuid, canonical_climb_uuid: canonicalUuid } = row;
    const save: ClimbLaterSave = {
      boardType,
      climbUuid,
      angle: row.angle || null,
      isMirror: false,
      savedAt: toMillisecondText(row.created_at),
      ...(canonicalUuid && canonicalUuid !== climbUuid ? { canonicalUuid } : null),
    };
    const other = saves.get(climbKey(boardType, climbUuid));
    const isNewer =
      !other ||
      other.savedAt < save.savedAt ||
      (other.savedAt === save.savedAt && (other.angle ?? 0) < (save.angle ?? 0));
    if (isNewer) {
      saves.set(climbKey(boardType, climbUuid), save);
    }
  }
  return [...saves.values()];
}

/**
 * The server's list as this phone knows it, with the taps still in the outbox laid
 * over it. One save for each uuid the server stored, so the row the climber tapped
 * reads as saved when it is a duplicate of the climb the server shows.
 *
 * As on the server, saving a climb that is on the list changes nothing. Dead
 * letters count too: those taps are the climber's to retry in Sync issues. A
 * database that belongs to another account, on a phone whose sign-out wipe
 * failed, changes nothing.
 */
export async function withPhoneFavoriteWrites(
  db: SqlExecutor | null,
  viewerId: string,
  entries: GetMyClimbLaterQueryResponse['myClimbLater'],
): Promise<ClimbLaterSave[]> {
  const listed = entries.flatMap(({ savedUuids, ...entry }) =>
    savedUuids.map((climbUuid): ClimbLaterSave => ({
      ...entry,
      climbUuid,
      isMirror: false,
      ...(climbUuid === entry.climbUuid ? null : { canonicalUuid: entry.climbUuid }),
    })),
  );
  if (!db || (await assertLocalUserDataOwner(db, viewerId)) === 'mismatch') {
    return listed;
  }
  // Oldest tap first.
  const queued = await db.getAllAsync<{ operation: string; payload: string }>(
    `SELECT operation, payload FROM pending_mutations
     WHERE table_name = 'user_favorites' AND status IN ('pending', 'dead_letter') ORDER BY created_at ASC, id ASC`,
  );
  if (queued.length === 0) {
    return listed;
  }
  const saves = new Map(listed.map((save) => [climbKey(save.boardType, save.climbUuid), save]));
  const onPhone = new Map(
    (await readFavorites(db, viewerId)).map((save) => [climbKey(save.boardType, save.climbUuid), save]),
  );
  for (const { operation, payload } of queued) {
    const { boardName: boardType, climbUuid, angle } = JSON.parse(payload) as QueuedWrite;
    const key = climbKey(boardType, climbUuid);
    if (operation === 'delete') {
      saves.delete(key);
    } else if (!saves.has(key)) {
      const waiting = { boardType, climbUuid, angle: angle || null, isMirror: false, savedAt: NO_TIME };
      saves.set(key, onPhone.get(key) ?? waiting);
    }
  }
  return [...saves.values()];
}

/**
 * The climber's Climb later list from this phone: every climb they saved, with
 * `isSent` where their logbook has a flash or send of it, at any angle and from
 * any time (the server's `isSentCondition`). A tap is in the table before it is in
 * the outbox, so there is nothing to lay over it. Null when the phone cannot
 * answer, because the first pull has not finished or the rows are not this
 * climber's. That is never an empty list.
 *
 * Two statements and one pass, whatever the length of the list, besides the
 * checks that the phone may answer. No ticks are read when nothing is saved.
 */
export async function readClimbLaterLocal(db: SqlExecutor, viewerId: string): Promise<ClimbLaterSave[] | null> {
  if (!(await canServeLocalUserData(db, viewerId))) {
    return null;
  }
  const saves = await readFavorites(db, viewerId);
  if (saves.length === 0) {
    return (await canServeLocalUserData(db, viewerId)) ? [] : null;
  }
  // Read last, so a send logged during the read above is seen.
  const sent = await db.getAllAsync<{ board_type: string; climb_uuid: string }>(
    `SELECT DISTINCT board_type, climb_uuid FROM boardsesh_ticks
     WHERE status IN ('flash', 'send') AND (user_id = ? OR user_id IS NULL) AND climb_uuid IN (
       SELECT climb_uuid FROM user_favorites
       UNION SELECT canonical_climb_uuid FROM user_favorites WHERE canonical_climb_uuid IS NOT NULL)`,
    [viewerId],
  );
  if (!(await canServeLocalUserData(db, viewerId))) {
    return null;
  }
  // Pulled ticks name the climb the server shows, local ones the row that was tapped.
  const shownKeys = new Map(
    saves.flatMap(({ boardType, climbUuid, canonicalUuid }) =>
      canonicalUuid ? [[climbKey(boardType, climbUuid), climbKey(boardType, canonicalUuid)] as const] : [],
    ),
  );
  const shownKey = (boardType: string, climbUuid: string) => {
    const key = climbKey(boardType, climbUuid);
    return shownKeys.get(key) ?? key;
  };
  const sentClimbs = new Set(sent.map((tick) => shownKey(tick.board_type, tick.climb_uuid)));
  return saves.map((save) => ({ ...save, isSent: sentClimbs.has(shownKey(save.boardType, save.climbUuid)) }));
}
