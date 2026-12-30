import type { Archive } from './archive';
import { parseRow, storedClip, type CatalogDb, type ClipRow } from './catalog';
import { bringInto } from './review-session';
import type { ReviewClip } from './review';

/**
 * - `posted`: its post is on the climb.
 * - `posting`: a post of it is made ready or on its way.
 * - `edited`: somebody changed it since, here or in their photos.
 * - `stored`: their personal storage has it, and it can't be taken out there now: it is not connected, it refuses, or it
 *   has the only copy.
 * - `deleted`: it is no longer in the library.
 */
export type PutBackRefusal = 'posted' | 'posting' | 'edited' | 'stored' | 'deleted';

type StoredReview = Omit<
  ReviewClip,
  'project' | 'missing' | 'link' | 'version' | 'sourceRevision' | 'needsConfirmation' | 'isPutBack'
> & { project: string | null; isTurn: number; isPutBack: number };
/** A video in review as it is stored, with the state of its copy: all there is to bring back. */
export type ReviewRecord = StoredReview & { copy: string | null; ending: StoredEnding | null };
/** What a check found about how it ends, and the video that it is about. Filing drops it from its own table. */
type StoredEnding = {
  reading: string;
  isTrimUsed: number | null;
  link: string | null;
  version: string | null;
  copy: string | null;
};

const columns = ['id', 'filmedMs', 'addedAt', 'durationMs', 'width', 'height', 'bytes', 'outcome', 'project'] as const;

/** Null when it is not there to be sorted. */
export async function readReviewRecord(db: CatalogDb, id: string): Promise<ReviewRecord | null> {
  const row = await db.getFirstAsync<Omit<ReviewRecord, 'ending'>>(
    `SELECT ${columns.join(',')},(SELECT copy FROM sources WHERE id=review.id) AS copy,
      EXISTS(SELECT 1 FROM review_turns WHERE id=review.id) AS isTurn,
      EXISTS(SELECT 1 FROM review_put_back WHERE id=review.id) AS isPutBack
     FROM review WHERE id=? AND state IN ('ready','missing')`,
    [id],
  );
  const ending = await db.getFirstAsync<StoredEnding>(
    `SELECT reading,isTrimUsed,link,version,copy FROM review_endings LEFT JOIN sources ON sources.id=review_endings.id
     WHERE review_endings.id=?`,
    [id],
  );
  return row && { ...row, ending };
}

export type Filed = {
  /** The row in review that it was filed from. */
  before: ReviewRecord;
  /** The payload that filing wrote. */
  payload: string;
};

/** Null when putting it back brings back exactly what was there. `stored` comes last: only that one can be helped. */
export function putBackRefusal(
  row: ClipRow | null,
  { before, payload }: Filed,
  isPosting = false,
): PutBackRefusal | null {
  if (!row || row.state === 'removing' || row.state === 'importing') {
    return 'deleted';
  }
  if (parseRow(row).postId) {
    return 'posted';
  }
  if (isPosting) {
    return 'posting';
  }
  if (row.payload !== payload || (row.copy ?? null) !== before.copy) {
    return 'edited';
  }
  return row.digest !== null || row.synced !== null ? 'stored' : null;
}

/**
 * The inverse of `fileReview`, inside a transaction. The movie, the link and its picture stay where they are, because
 * both tables go by the same id. From now on only the climber can settle it (`isPutBack`).
 */
export async function putBack({ catalog }: Archive, filed: Filed, isPosting = false): Promise<PutBackRefusal | null> {
  const { db } = catalog;
  const { before } = filed;
  const row = await catalog.find(before.id);
  const refusal = putBackRefusal(row, filed, isPosting);
  if (refusal || !row) {
    return refusal ?? 'deleted';
  }
  // A database trigger keeps one id from being in both places.
  await db.runAsync('DELETE FROM clips WHERE id=?', [before.id]);
  await db.runAsync(`INSERT INTO review(${columns.join(',')},state) VALUES (${columns.map(() => '?').join(',')},?)`, [
    ...columns.map((column) => before[column]),
    row.state === 'missing' ? 'missing' : 'ready',
  ]);
  if (before.isTurn) {
    await db.runAsync('INSERT OR IGNORE INTO review_turns(id) VALUES (?)', [before.id]);
  }
  await db.runAsync('INSERT INTO review_put_back(id) VALUES (?)', [before.id]);
  if (before.ending) {
    // Only for the same video: one that was edited in their photos is read again.
    const { reading, isTrimUsed, link, version, copy } = before.ending;
    await db.runAsync(
      `INSERT OR REPLACE INTO review_endings(id,reading,isTrimUsed)
       SELECT review.id,?,? FROM review LEFT JOIN sources ON sources.id=review.id
       WHERE review.id=? AND link IS ? AND version IS ? AND copy IS ?`,
      [reading, isTrimUsed, before.id, link, version, copy],
    );
  }
  // The session it was imported from is only in memory while it is in review.
  const sessionId = storedClip(row).undated?.sessionId;
  if (sessionId) {
    bringInto(sessionId, before.id);
  }
  return null;
}
