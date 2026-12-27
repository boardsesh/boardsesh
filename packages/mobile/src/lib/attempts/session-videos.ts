import type { CatalogDb } from './catalog';
import { visible } from './review';
import { broughtInto, sessionMargin, type ReviewSession } from './review-session';

export type SessionVideoCounts = {
  /** Imported and not labelled yet. */
  waiting: number;
  saved: number;
};

// An explicit session takes precedence even when two recording windows overlap.
const filedHere = "COALESCE(json_extract(payload,'$.sessionId')=?1, filmed BETWEEN ?2 AND ?3)";
const windowOf = ({ id, startedAt, endedAt }: ReviewSession) => [
  id,
  startedAt === null ? null : startedAt - sessionMargin,
  endedAt === null ? null : endedAt + sessionMargin,
];

/** Candidates only. The archive still needs to check linked sources and pending posts. */
export async function sessionSendIds(db: CatalogDb, session: ReviewSession) {
  const rows = await db.getAllAsync<{ id: string }>(
    `SELECT id FROM clips WHERE state='ready' AND sent=1 AND ${filedHere} ORDER BY filmed, id`,
    windowOf(session),
  );
  return rows.map(({ id }) => id);
}

/**
 * The private videos of one session: filed under one of its logs, or filmed while it was on. One without a
 * recording time counts when it was imported from this session. Older leftovers stay out, so they never stand in for the session on screen.
 */
export async function sessionVideos(db: CatalogDb, session: ReviewSession): Promise<SessionVideoCounts> {
  const counts = await db.getFirstAsync<SessionVideoCounts>(
    `SELECT
      (SELECT COUNT(*) FROM review WHERE ${visible}
        AND COALESCE(json_extract(project,'$.sessionId')=?1, filmedMs BETWEEN ?2 AND ?3,
          filmedMs IS NULL AND id IN (SELECT value FROM json_each(?4)))) AS waiting,
      (SELECT COUNT(*) FROM clips WHERE state IN ('ready','remote','missing')
        AND ${filedHere}) AS saved`,
    [...windowOf(session), JSON.stringify(broughtInto(session.id))],
  );
  return counts ?? { waiting: 0, saved: 0 };
}
