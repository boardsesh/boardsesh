import type { OfflineDatabase, readOfflineWriteReconciliationCandidates } from '@boardsesh/offline-sync';
import { hasPersistedWorkoutProof } from './workout-delivery-proof';

type Candidate = Awaited<ReturnType<typeof readOfflineWriteReconciliationCandidates>>[number];

/** Check committed storage, never the optimistic query cache or an empty outbox alone. */
export async function hasOfflineWriteLocalProof(
  db: OfflineDatabase,
  candidate: Candidate,
  ownerUserId: string,
): Promise<boolean> {
  const { tableName, operation, target } = candidate;
  const exists = async (query: string, parameters: (string | number)[]) =>
    (await db.getFirstAsync<{ found: number }>(query, parameters)) != null;
  const stringField = (name: string) => (typeof target[name] === 'string' ? (target[name] as string) : null);
  const uuid = stringField('uuid');
  if (tableName === 'boardsesh_ticks' && uuid) {
    // Check SQLite after finalization. The outbox-only fallback cannot pass
    // until the canonical pull actually creates its missing logbook row.
    const present = await exists('SELECT 1 AS found FROM boardsesh_ticks WHERE uuid = ? AND user_id = ?', [
      uuid,
      ownerUserId,
    ]);
    if (operation !== 'delete') {
      return present;
    }
    return !(await exists('SELECT 1 AS found FROM boardsesh_ticks WHERE uuid = ?', [uuid]));
  }
  if (tableName === 'board_climbs' && uuid && stringField('boardType')) {
    return exists('SELECT 1 AS found FROM board_climbs WHERE uuid = ? AND board_type = ? AND sync_seq > 0', [
      uuid,
      stringField('boardType')!,
    ]);
  }
  if (tableName === 'user_favorites') {
    const climbUuid = stringField('climbUuid');
    if (!climbUuid || (operation !== 'create' && operation !== 'delete')) {
      return false;
    }
    // One heart per owner and climb UUID. Legacy board/angle variants are
    // equivalent, but an unowned row proves neither presence nor absence.
    // Check pending intent and persisted state in the same SQLite snapshot.
    const condition =
      operation === 'create'
        ? 'EXISTS (SELECT 1 FROM user_favorites WHERE climb_uuid = ? AND user_id = ?)'
        : 'NOT EXISTS (SELECT 1 FROM user_favorites WHERE climb_uuid = ?)';
    return exists(
      `SELECT 1 AS found WHERE ${condition}
       AND NOT EXISTS (SELECT 1 FROM pending_mutations
         WHERE table_name = 'user_favorites' AND json_extract(payload, '$.climbUuid') = ?)`,
      operation === 'create' ? [climbUuid, ownerUserId, climbUuid] : [climbUuid, climbUuid],
    );
  }
  if (tableName === 'user_climb_later') {
    const climbUuid = stringField('climbUuid');
    const boardType = stringField('boardType');
    if (!climbUuid || !boardType || (operation !== 'create' && operation !== 'delete')) {
      return false;
    }
    const saved = 'EXISTS (SELECT 1 FROM user_climb_later WHERE board_type = ? AND climb_uuid = ? AND user_id = ?)';
    return exists(
      `SELECT 1 AS found WHERE ${operation === 'create' ? saved : `NOT ${saved}`}
       AND NOT EXISTS (SELECT 1 FROM pending_mutations
         WHERE table_name = 'user_climb_later' AND json_extract(payload, '$.climbUuid') = ?)`,
      [boardType, climbUuid, ownerUserId, climbUuid],
    );
  }
  const follow = {
    user_follows: ['following_id', 'followingId'],
    setter_follows: ['setter_username', 'setterUsername'],
    playlist_follows: ['playlist_uuid', 'playlistUuid'],
  } as const;
  if (tableName in follow) {
    const [column, field] = follow[tableName as keyof typeof follow];
    const identifier = stringField(field);
    if (!identifier) {
      return false;
    }
    const present = await exists(`SELECT 1 AS found FROM ${tableName} WHERE ${column} = ? AND follower_id = ?`, [
      identifier,
      ownerUserId,
    ]);
    return operation === 'delete' ? !present : present;
  }
  if (tableName === 'session_workouts' && operation === 'create') {
    return hasPersistedWorkoutProof(target, ownerUserId);
  }
  // Dormant/legacy handlers without a local proof stay explicitly unknown.
  return false;
}
