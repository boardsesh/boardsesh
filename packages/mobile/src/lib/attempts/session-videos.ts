import type { CatalogDb } from './catalog';
import { visible } from './review';
import { sessionMargin, type ReviewSession } from './review-session';

export type SessionVideoCounts = {
  /** Imported and not labelled yet. */
  waiting: number;
  saved: number;
};

/**
 * The private videos of one session: filed under one of its logs, or filmed while it was on. Older
 * leftovers stay out, so they never stand in for the session on screen.
 */
export async function sessionVideos(
  db: CatalogDb,
  { id, startedAt, endedAt }: ReviewSession,
): Promise<SessionVideoCounts> {
  // Nothing falls between unknown times, and then the session's own logs decide.
  const from = startedAt === null ? null : startedAt - sessionMargin;
  const until = endedAt === null ? null : endedAt + sessionMargin;
  const counts = await db.getFirstAsync<SessionVideoCounts>(
    `SELECT
      (SELECT COUNT(*) FROM review WHERE ${visible}
        AND COALESCE(json_extract(project,'$.sessionId')=?1, filmedMs BETWEEN ?2 AND ?3)) AS waiting,
      (SELECT COUNT(*) FROM clips WHERE state IN ('ready','remote','missing')
        AND COALESCE(json_extract(payload,'$.sessionId')=?1, filmed BETWEEN ?2 AND ?3)) AS saved`,
    [id, from, until],
  );
  return counts ?? { waiting: 0, saved: 0 };
}
