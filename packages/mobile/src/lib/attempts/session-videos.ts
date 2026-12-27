import { inScope, type CatalogDb } from './catalog';
import { visible } from './review';
import { broughtInto, isUndated, savedInSession, windowOf, type ReviewSession } from './review-session';

export type SessionVideoCounts = {
  /** Imported and not labelled yet. */
  waiting: number;
  /** As many as Your videos lists for this session. */
  saved: number;
};

/** Candidates only. The archive still needs to check linked sources and pending posts. */
export async function sessionSendIds(db: CatalogDb, session: ReviewSession) {
  const { where, params } = savedInSession(session);
  const rows = await db.getAllAsync<{ id: string }>(
    `SELECT id FROM clips WHERE state='ready' AND sent=1 AND ${where} ORDER BY ${isUndated}, filmed, id`,
    params,
  );
  return rows.map(({ id }) => id);
}

/**
 * The private videos of one session: filed under one of its logs, or filmed while it was on. One without a
 * recording time counts when it was imported from this session, also once it is saved. Older leftovers stay out, so
 * they never stand in for the session on screen.
 */
export async function sessionVideos(db: CatalogDb, session: ReviewSession): Promise<SessionVideoCounts> {
  const saved = inScope({ session });
  const counts = await db.getFirstAsync<SessionVideoCounts>(
    `SELECT
      (SELECT COUNT(*) FROM review WHERE ${visible}
        AND COALESCE(json_extract(project,'$.sessionId')=?, filmedMs BETWEEN ? AND ?,
          filmedMs IS NULL AND id IN (SELECT value FROM json_each(?)))) AS waiting,
      (SELECT COUNT(*) FROM clips WHERE ${saved.where.join(' AND ')}) AS saved`,
    [...windowOf(session), JSON.stringify(broughtInto(session.id)), ...saved.params],
  );
  return counts ?? { waiting: 0, saved: 0 };
}
