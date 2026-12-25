import { canServeLocalUserData, getLocalUserId, type SqlExecutor } from '@boardsesh/offline-sync';
import type { AttemptProject } from './types';

/** Climb details can show ticks from many sessions. The open board session
 * is only evidence for a recording when it is tied to the chosen tick. */
export async function attachmentSession(
  db: SqlExecutor | null,
  viewerId: string,
  project: AttemptProject,
  selected: readonly AttemptProject[],
  tickUuid: string | null,
): Promise<string | null> {
  if (!tickUuid) {
    return null;
  }
  const linked = selected.find((clip) => clip.tickUuid === tickUuid && clip.sessionId);
  const known = (project.tickUuid === tickUuid ? project.sessionId : null) ?? linked?.sessionId ?? null;
  if (!db || !(await canServeLocalUserData(db, viewerId))) {
    return known;
  }
  const owner = await getLocalUserId(db);
  if (owner !== viewerId) {
    return known;
  }
  // Offline saves already have their final UUID. Look up that one row even
  // when the server logbook entry has replaced its offline placeholder.
  const tick = await db.getFirstAsync<{ sessionId: string | null }>(
    `SELECT session_id AS sessionId FROM boardsesh_ticks
     WHERE uuid = ? AND board_type = ? AND climb_uuid = ?
       AND (user_id = ? OR user_id IS NULL) AND status IN ('flash', 'send', 'attempt')`,
    [tickUuid, project.boardName, project.climbUuid, owner],
  );
  if (!(await canServeLocalUserData(db, viewerId))) {
    return known;
  }
  return tick?.sessionId ?? known;
}
