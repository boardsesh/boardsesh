import type { Archive } from '../archive';
import { notifyArchive } from '../changes';
import { importPipeline } from '../import-pipeline/pipeline';
import { takeOutOfStorage } from '../import-pipeline/filings';
import { putBack, readReviewRecord, type Filed, type PutBackRefusal } from '../put-back';
import { editReview, type ReviewClip, type ReviewSave } from '../review';
import { withoutTrim } from '../trim-to-file';
import { videoPosts } from '../../video-post/video-posts';
import { refusalKey, type RefusalKey } from './filed-videos';

/** What this screen filed because of one answer, each with how it was right before that. */
export type FiledHere = Map<string, Filed>;

export type Refused = { id: string; reason: RefusalKey };

/** Files what an answer settled and no run files, and keeps the way back. */
export async function fileHere(
  archive: Archive,
  accepted: ReadonlyMap<string, ReviewSave>,
  filed: FiledHere,
): Promise<void> {
  const { db } = archive.catalog;
  const ids = [...accepted.keys()];
  const before = await archive.run(async () => {
    const records = [];
    for (const id of ids) {
      records.push(await readReviewRecord(db, id));
    }
    return records.flatMap((record) => record ?? []);
  });
  try {
    await archive.finishReview(ids, accepted);
  } catch (failure) {
    if (![...accepted.values()].some(({ trim }) => trim)) {
      throw failure;
    }
    // Nobody can say now that a cut is still about the same video, so all of it goes in.
    await archive.finishReview(ids, new Map([...accepted].map(([id, save]) => [id, withoutTrim(save)])));
  }
  await archive.run(async () => {
    for (const record of before) {
      const row = await archive.catalog.find(record.id);
      if (row) {
        filed.set(record.id, { before: record, payload: row.payload });
      }
    }
  });
}

/** Back in review from Your videos. Null once it is. */
async function outOfLibrary(archive: Archive, filed: Filed): Promise<PutBackRefusal | null> {
  const { id } = filed.before;
  const attempt = () =>
    archive.run(async () => {
      let refusal: PutBackRefusal | null = null;
      await archive.transaction(async () => {
        refusal = await putBack(archive, filed, videoPosts.isPosting(id));
      });
      return refusal;
    });
  const refusal = await attempt();
  if (refusal !== 'stored') {
    return refusal;
  }
  const letInAgain = await takeOutOfStorage(archive, id);
  try {
    return await attempt();
  } finally {
    await letInAgain();
  }
}

/**
 * The climb and the result of before the answer. False when it is not in review. `isOurs`: this Undo put it back in
 * review itself, just now.
 */
function restore(archive: Archive, clip: ReviewClip, isOurs = false): Promise<boolean> {
  const { id, project, outcome } = clip;
  const { db } = archive.catalog;
  return archive.run(async () => {
    const now = await readReviewRecord(db, id);
    if (!now) {
      return false;
    }
    // Undo of what was filed leaves it to the climber alone (`put-back.ts`). This brings back the one question that was
    // answered, so what this Undo put back is as it was. What they took back themselves on Done stays theirs.
    const isPutBack = clip.isPutBack || (!isOurs && !!now.isPutBack);
    await archive.transaction(async () => {
      await editReview(db, id, { project, outcome });
      await db.runAsync(
        isPutBack ? 'INSERT OR IGNORE INTO review_put_back(id) VALUES (?)' : 'DELETE FROM review_put_back WHERE id=?',
        [id],
      );
    });
    return true;
  });
}

/**
 * Takes one answer back: every video that it changed or settled is in review again, exactly as it was. `clips` are
 * those videos from before the answer, and `filed` what this screen filed by it. A run files its own, so those go
 * through its Undo. Answers why some stay where they are.
 */
export async function takeBackAnswer(
  archive: Archive,
  clips: readonly ReviewClip[],
  filed: FiledHere,
): Promise<Refused[]> {
  importPipeline.unsettle(new Set(clips.map(({ id }) => id)));
  const refused: Refused[] = [];
  for (const clip of clips) {
    if (await restore(archive, clip)) {
      continue;
    }
    const here = filed.get(clip.id);
    let refusal: string | null;
    if (here) {
      refusal = await outOfLibrary(archive, here);
    } else {
      const result = await importPipeline.undo(clip.id);
      refusal = result.isUndone ? null : result.reason;
    }
    if (refusal !== null) {
      refused.push({ id: clip.id, reason: refusalKey(refusal) });
    } else {
      await restore(archive, clip, true);
    }
  }
  notifyArchive();
  return refused;
}
