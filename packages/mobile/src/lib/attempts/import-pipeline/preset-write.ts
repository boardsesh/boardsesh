import type { Archive } from '../archive';
import { notifyArchive } from '../changes';
import { editReview, type ReviewClip } from '../review';
import type { AttemptProject } from '../types';
import type { ClimbPreset, ImportRun } from './state';

type Answers = { project: string | null; outcome: ReviewClip['outcome'] };

export const isOnClimb = (project: AttemptProject | null, { climb }: ClimbPreset) =>
  project?.boardName === climb.boardName && project.climbUuid === climb.climbUuid;

/**
 * Puts the preset on these videos the way a tap in the review would, and says which ones got it. A climb or a label
 * that somebody gave one of them stays, so writing again changes nothing. One that is not in review is left alone.
 */
export async function writePreset(archive: Archive, ids: Iterable<string>, { climb, outcome }: ClimbPreset) {
  const { db } = archive.catalog;
  const written = new Set<string>();
  await archive.run(async () => {
    await archive.transaction(async () => {
      for (const id of ids) {
        const answers = await db.getFirstAsync<Answers>(
          "SELECT project,outcome FROM review WHERE id=? AND state IN ('ready','missing')",
          [id],
        );
        if (answers && answers.project === null) {
          await editReview(db, id, { project: climb, outcome: answers.outcome ?? outcome ?? null });
          written.add(id);
        }
      }
    });
  });
  if (written.size) {
    notifyArchive();
  }
  return written;
}

/**
 * Each video gets the preset's climb as it comes in, not when the run ends: a run that is stopped, fails or dies with
 * the app never gets that far. Also for a copy that lands after Stop. `archive.run` is asked at once, so whoever
 * reads the review next sees it.
 */
export class PresetOnLanding {
  /** The videos that it was written to, or is being written to. */
  private readonly seen = new Set<string>();

  constructor(
    private readonly archive: Archive,
    private readonly onWritten: (written: ReadonlySet<string>) => void,
  ) {}

  apply({ preset, videos }: Pick<ImportRun, 'preset' | 'videos'>) {
    const ids = videos.flatMap(({ state, clipId }) => {
      const isIn = state === 'landed' || state === 'repeat';
      return isIn && clipId !== null && !this.seen.has(clipId) ? [clipId] : [];
    });
    if (!preset || !ids.length) {
      return;
    }
    ids.forEach((id) => this.seen.add(id));
    void writePreset(this.archive, ids, preset)
      .then(this.onWritten)
      // The end of the run writes it again, and so does the next launch.
      .catch(() => ids.forEach((id) => this.seen.delete(id)));
  }
}
