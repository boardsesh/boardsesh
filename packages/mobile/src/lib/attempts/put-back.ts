import type { Archive } from './archive';
import { parseRow, storedClip, type CatalogDb, type ClipRow } from './catalog';
import { bringInto } from './review-session';
import type { ReviewClip } from './review';

/**
 * - `posted`: its post is on the climb.
 * - `edited`: somebody changed it since, here or in their photos.
 * - `stored`: their personal storage has it, or is getting it. Only a removal there takes it out again.
 * - `deleted`: it is no longer in the library.
 */
export type PutBackRefusal = 'posted' | 'edited' | 'stored' | 'deleted';

type StoredReview = Omit<
  ReviewClip,
  'project' | 'missing' | 'link' | 'version' | 'sourceRevision' | 'needsConfirmation' | 'isPutBack'
> & { project: string | null; isTurn: number; isPutBack: number };
/** A video in review as it is stored, with the state of its copy: all there is to bring back. */
export type ReviewRecord = StoredReview & { copy: string | null };

const columns = ['id', 'filmedMs', 'addedAt', 'durationMs', 'width', 'height', 'bytes', 'outcome', 'project'] as const;

/** Null when it is not there to be sorted. */
export const readReviewRecord = (db: CatalogDb, id: string) =>
  db.getFirstAsync<ReviewRecord>(
    `SELECT ${columns.join(',')},(SELECT copy FROM sources WHERE id=review.id) AS copy,
      EXISTS(SELECT 1 FROM review_turns WHERE id=review.id) AS isTurn,
      EXISTS(SELECT 1 FROM review_put_back WHERE id=review.id) AS isPutBack
     FROM review WHERE id=? AND state IN ('ready','missing')`,
    [id],
  );

export type Filed = {
  /** The row in review that it was filed from. */
  before: ReviewRecord;
  /** The payload that filing wrote. */
  payload: string;
};

/** Null when putting it back brings back exactly what was there. */
export function putBackRefusal(row: ClipRow | null, { before, payload }: Filed): PutBackRefusal | null {
  if (!row || row.state === 'removing' || row.state === 'importing') {
    return 'deleted';
  }
  if (parseRow(row).postId) {
    return 'posted';
  }
  if (row.digest !== null || row.synced !== null) {
    return 'stored';
  }
  return row.payload === payload && (row.copy ?? null) === before.copy ? null : 'edited';
}

/**
 * The inverse of `fileReview`, inside a transaction. The movie, the link and its picture stay where they are, because
 * both tables go by the same id. From now on only the climber can settle it (`isPutBack`).
 */
export async function putBack({ catalog }: Archive, filed: Filed): Promise<PutBackRefusal | null> {
  const { db } = catalog;
  const { before } = filed;
  const row = await catalog.find(before.id);
  const refusal = putBackRefusal(row, filed);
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
  // The session it was imported from is only in memory while it is in review.
  const sessionId = storedClip(row).undated?.sessionId;
  if (sessionId) {
    bringInto(sessionId, before.id);
  }
  return null;
}
