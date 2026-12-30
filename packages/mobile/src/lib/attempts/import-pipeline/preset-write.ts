import type { Archive } from '../archive';
import { notifyArchive } from '../changes';
import { editReview, type ReviewClip } from '../review';
import type { ClimbPreset } from './state';

type Answers = { project: string | null; outcome: ReviewClip['outcome'] };

/**
 * Puts the preset on these videos the way a tap in the review would. A climb or a label that somebody gave one of them
 * stays, so writing again changes nothing. One that is not in review is left alone. A video is sure only with a
 * result, which a preset without `outcome` never gives.
 */
export async function writePreset(archive: Archive, ids: Iterable<string>, { climb, outcome }: ClimbPreset) {
  const { db } = archive.catalog;
  const written = new Set<string>();
  const sure = new Set<string>();
  const needLook = new Set<string>();
  await archive.run(async () => {
    await archive.transaction(async () => {
      for (const id of ids) {
        const answers = await db.getFirstAsync<Answers>(
          "SELECT project,outcome FROM review WHERE id=? AND state IN ('ready','missing')",
          [id],
        );
        if (!answers) {
          continue;
        }
        const label = answers.outcome ?? (answers.project === null ? (outcome ?? null) : null);
        if (answers.project === null) {
          await editReview(db, id, { project: climb, outcome: label });
          written.add(id);
        }
        (label ? sure : needLook).add(id);
      }
    });
  });
  if (written.size) {
    notifyArchive();
  }
  return { written, sure, needLook };
}
