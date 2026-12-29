import { countOf, idsOf, type ImportRun } from '../../lib/attempts/import-pipeline/state';
import type { AttemptProject } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';

type Library = Pick<Archive, 'run' | 'catalog' | 'reviewClips'>;

export const isSameClimb = (one: AttemptProject, other: AttemptProject) =>
  one.boardName === other.boardName && one.climbUuid === other.climbUuid;

/** What a run that is over has to say to whoever added videos to one climb. */
export type ClimbAddResult = {
  /** Picked videos that did not come in. */
  missed: number;
  /** What came in, or was here already. */
  saved: number;
  /** Here already, on this climb or waiting for it. */
  repeats: number;
  /** One of the repeats is filed, so it is in the list on this climb. */
  isFiledHere: boolean;
  /** One of those belongs to another log, or to none, while the climber came from a log. */
  isOnOtherLog: boolean;
  /** The climbs that the others are on, one name for each video. A preset never overwrites one. */
  elsewhere: readonly string[];
  /** Every one of those can be moved. A posted one has to stay. */
  canMove: boolean;
  /** Copied, although the climber expected them to stay in their photos. */
  copied: number;
};

/** `isLeftOutByChoice`: they said to leave some out, so those are not news. */
export async function climbAddResult(
  library: Library,
  climb: AttemptProject,
  run: ImportRun,
  isLeftOutByChoice: boolean,
): Promise<ClimbAddResult> {
  const { videos } = run;
  const landed = new Set(idsOf(videos, 'landed'));
  // The same video twice in one pick is not one that was here before.
  const repeats = [...new Set(idsOf(videos, 'repeat'))].filter((id) => !landed.has(id));
  const waiting = repeats.length ? await library.reviewClips() : [];
  const inReview = new Map(waiting.map((clip) => [clip.id, clip.project]));
  const filedIds = repeats.filter((id) => !inReview.has(id));
  const filed = filedIds.length ? await library.run(() => library.catalog.byIds(filedIds)) : [];
  const waitingElsewhere = repeats.flatMap((id) => {
    const project = inReview.get(id);
    return project && !isSameClimb(project, climb) ? [project.climbName] : [];
  });
  const filedElsewhere = filed.filter((clip) => !isSameClimb(clip, climb));
  const elsewhere = [...filedElsewhere.map(({ climbName }) => climbName), ...waitingElsewhere];
  const missed = countOf(videos, 'failed', 'lost', ...(isLeftOutByChoice ? [] : (['left-out'] as const)));
  return {
    missed,
    saved: countOf(videos, 'landed', 'repeat'),
    repeats: repeats.length - elsewhere.length,
    isFiledHere: filed.length > filedElsewhere.length,
    isOnOtherLog:
      climb.tickUuid !== null && filed.some((clip) => isSameClimb(clip, climb) && clip.tickUuid !== climb.tickUuid),
    elsewhere,
    canMove: filedElsewhere.every(({ postId }) => postId === null),
    copied: Object.values(run.copies).reduce((sum, count) => sum + count, 0),
  };
}
