import { useQuery } from '@tanstack/react-query';
import { getLocalUserId, OPINION_MODE_SQL } from '@boardsesh/offline-sync';
import { getDatabaseHandle } from '../db';
import { useOfflineDownloadsEnabled } from '../providers/feature-flags-provider';

/** Current opinion, or a legacy graded tick, for one climb and angle. */
export type LocalMyGrade = { difficulty: number; climbedAt: string } | null;

/**
 * The query key. Deliberately under the `['localTicks', climbUuid]` prefix: an
 * offline tick save invalidates exactly that prefix (board-adapter), and the
 * drainer and the pull sync invalidate `['localTicks']` whenever a
 * `boardsesh_ticks` row lands or changes (TABLE_INVALIDATE_KEYS). So every path
 * that can change this answer already refreshes it.
 */
export function localMyGradeQueryKey(climbUuid: string, boardName: string, angle: number, allowTickFallback: boolean) {
  return ['localTicks', climbUuid, boardName, 'myGrade', angle, allowTickFallback] as const;
}

/**
 * The climber's own grade for one climb at one angle, read from the on-device
 * opinion cache or a legacy tick (#4828).
 *
 * This is the offline half of `useMyGrade`. The logbook that hook normally reads
 * is fetched over the network and is not persisted, so offline — a cold start,
 * or a climb whose logbook batch never loaded — it never resolves. The local
 * search still filters and sorts on the grade from this same table, so without
 * this read the play drawer would label a climb with the crowd's grade while the
 * list had placed it by the climber's own.
 *
 * Prefer the current opinion, including a withdrawal, over the legacy tick fallback.
 *
 * One indexed lookup (`idx_ticks_climb`) per climb, so it is only enabled for
 * single-climb surfaces (the play drawer), never per list row — rows get the
 * number the search row already carries instead.
 *
 * Resolves `undefined` (query disabled or still loading) when there is nothing
 * to read from — offline downloads off, no database handle — so the caller keeps
 * treating the grade as unknown rather than as "never graded".
 */
export function useLocalMyGrade(
  climbUuid: string,
  boardName: string | null,
  angle: number,
  enabled: boolean,
  allowTickFallback: boolean,
): LocalMyGrade | undefined {
  const offlineEnabled = useOfflineDownloadsEnabled();
  const { data } = useQuery({
    queryKey: localMyGradeQueryKey(climbUuid, boardName ?? '', angle, allowTickFallback),
    // Never refetches on its own: the invalidations listed on the key own that.
    staleTime: Infinity,
    enabled: enabled && offlineEnabled && climbUuid.length > 0 && !!boardName,
    // A local read must run with no network — the whole point of this hook.
    networkMode: 'always',
    // A missing mirror cannot override a queue snapshot. A known withdrawal
    // or a completed opinion pull with no matching grade can.
    queryFn: async (): Promise<{ grade: LocalMyGrade } | null> => {
      const db = getDatabaseHandle();
      if (!db || !boardName) {
        return null;
      }
      const { readLocalUserId } = await import('../lib/local-user-id');
      const [ownerUserId, viewerId] = await Promise.all([getLocalUserId(db), readLocalUserId()]);
      // Rows stamped for another account (a sign-out wipe that failed or never
      // ran) answer nothing until the owner-stamp wipe replaces them.
      if (ownerUserId !== null && ownerUserId !== viewerId) {
        return null;
      }
      const opinion = await db.getFirstAsync<NonNullable<LocalMyGrade> | { difficulty: null }>(
        `SELECT difficulty, difficulty_updated_at AS climbedAt FROM (SELECT ${OPINION_MODE_SQL} AS mode)
          LEFT JOIN local_climb_opinions ON climb_uuid = ? AND board_type = ? AND angle = ? AND user_id = ?
          WHERE COALESCE(mode = 'read', difficulty_updated_at IS NOT NULL)`,
        [climbUuid, boardName, angle, ownerUserId],
      );
      if (opinion) {
        return { grade: opinion.difficulty === null ? null : opinion };
      }
      if (!allowTickFallback) {
        return null;
      }
      const row = await db.getFirstAsync<{ difficulty: number; climbed_at: string }>(
        `SELECT difficulty, climbed_at
         FROM boardsesh_ticks
         WHERE climb_uuid = ? AND board_type = ? AND angle = ?
           AND (user_id = ? OR user_id IS NULL)
           AND difficulty IS NOT NULL
         ORDER BY climbed_at DESC, uuid DESC
         LIMIT 1`,
        [climbUuid, boardName, angle, ownerUserId],
      );
      return { grade: row ? { difficulty: row.difficulty, climbedAt: row.climbed_at } : null };
    },
  });
  return enabled && offlineEnabled ? data?.grade : undefined;
}
