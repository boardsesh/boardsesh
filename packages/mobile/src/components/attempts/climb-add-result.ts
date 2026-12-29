import { countOf, idsOf, type ImportRun } from '../../lib/attempts/import-pipeline/state';
import type { AttemptProject } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';

type Library = Pick<Archive, 'run' | 'catalog' | 'reviewClips'>;

export const isSameClimb = (one: AttemptProject, other: AttemptProject) =>
  one.boardName === other.boardName && one.climbUuid === other.climbUuid;

/** What a run that is over has to say to whoever added videos to one climb. */
export type ClimbAddResult = {
  /** Picked videos that did not come in, without the ones they chose to leave out. */
  missed: number;
  /** This run's new videos that wait on this climb for Attempt or Send. None of them is filed. */
  added: readonly string[];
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

export async function climbAddResult(library: Library, climb: AttemptProject, run: ImportRun): Promise<ClimbAddResult> {
  const { videos } = run;
  const landed = new Set(idsOf(videos, 'landed'));
  // The same video twice in one pick is not one that was here before.
  const repeats = [...new Set(idsOf(videos, 'repeat'))].filter((id) => !landed.has(id));
  const waiting = landed.size || repeats.length ? await library.reviewClips() : [];
  const inReview = new Map(waiting.map((clip) => [clip.id, clip.project]));
  const filedIds = repeats.filter((id) => !inReview.has(id));
  const filed = filedIds.length ? await library.run(() => library.catalog.byIds(filedIds)) : [];
  const waitingElsewhere = repeats.flatMap((id) => {
    const project = inReview.get(id);
    return project && !isSameClimb(project, climb) ? [project.climbName] : [];
  });
  const filedElsewhere = filed.filter((clip) => !isSameClimb(clip, climb));
  const elsewhere = [...filedElsewhere.map(({ climbName }) => climbName), ...waitingElsewhere];
  // The run remembers who left a video out, so this holds after they left the page and came back.
  const leftOut = videos.filter(({ state, provenance }) => state === 'left-out' && provenance !== 'user').length;
  return {
    missed: countOf(videos, 'failed', 'lost') + leftOut,
    added: waiting.flatMap(({ id, project }) => (landed.has(id) && project && isSameClimb(project, climb) ? [id] : [])),
    repeats: repeats.length - elsewhere.length,
    isFiledHere: filed.length > filedElsewhere.length,
    isOnOtherLog:
      climb.tickUuid !== null && filed.some((clip) => isSameClimb(clip, climb) && clip.tickUuid !== climb.tickUuid),
    elsewhere,
    canMove: filedElsewhere.every(({ postId }) => postId === null),
    copied: Object.values(run.copies).reduce((sum, count) => sum + count, 0),
  };
}
