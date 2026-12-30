import type { ClimbProject } from '@boardsesh/profile-stats';
import type { ActivityTick } from '../../db/queries/get-activity-ticks-local';
import { isHidden } from '../../lib/climb-videos/gone-videos';
import { shownRow, type ShownVideo } from '../../lib/climb-videos/shown-video';
import type { ClimbToCount, ClimbVideoCount } from '../../lib/video-post/climb-video-requests';
import { projectKey } from './use-project-climbs';

type Project = ClimbProject<ActivityTick>;

/** A project with videos by others that its climber has not watched. */
export type ProjectBeta = {
  project: Project;
  newCount: number;
  /** The newest three at most, newest first, whether they were watched or not: the server doesn't say which. */
  videos: readonly [ShownVideo, ...ShownVideo[]];
  /** Of the newest one. */
  postedAt: string;
};

/** What to ask the server about these projects. A try without a date it can read asks without `since`. */
export const climbsToCount = (projects: readonly Project[]): readonly ClimbToCount[] =>
  projects.map(({ latest: { boardType, climbUuid }, lastTriedMs }) => ({
    boardName: boardType,
    climbUuid,
    ...(lastTriedMs > 0 ? { since: new Date(lastTriedMs).toISOString() } : {}),
  }));

/**
 * How many are new. All watched is none, also when they came after the last try. Someone without a watch
 * history has watched nothing as far as the server knows, so their own mark on this phone counts then.
 */
function newOf(answer: ClimbVideoCount, posted: readonly string[], hidden: number, mark: string | undefined): number {
  const unwatched = Math.max(0, answer.unwatchedCount - hidden);
  if (mark === undefined || answer.unwatchedCount < answer.count) {
    return unwatched;
  }
  const after = posted.filter((postedAt) => Date.parse(postedAt) > Date.parse(mark)).length;
  // Only three came with their dates. When all of them are newer there can be more.
  return after < posted.length ? after : Math.min(unwatched, Math.max(after, answer.newSinceCount));
}

/** The projects with something new, the one with the newest video first. `marks` are by the climb of the project. */
export function projectsWithNewBeta(
  projects: readonly Project[],
  answers: readonly ClimbVideoCount[],
  gone: ReadonlySet<string>,
  marks: Readonly<Record<string, string>>,
): readonly ProjectBeta[] {
  const byClimb = new Map(answers.map((answer) => [projectKey(answer.boardName, answer.climbUuid), answer]));
  const found: ProjectBeta[] = [];
  for (const project of projects) {
    const { boardType, climbUuid } = project.latest;
    const answer = byClimb.get(projectKey(boardType, climbUuid));
    const rows = answer?.videos.filter((row) => !isHidden(gone, row)) ?? [];
    const [newest, ...others] = rows;
    if (!answer || !newest) {
      continue;
    }
    const newCount = newOf(
      answer,
      rows.map(({ postedAt }) => postedAt),
      answer.videos.length - rows.length,
      marks[climbUuid],
    );
    if (newCount > 0) {
      found.push({
        project,
        newCount,
        videos: [shownRow(newest), ...others.map(shownRow)],
        postedAt: newest.postedAt,
      });
    }
  }
  found.sort((one, other) => Date.parse(other.postedAt) - Date.parse(one.postedAt));
  // Two projects can be one climb by now, when the board merged them.
  const shown = new Set<string>();
  return found.filter(({ videos: [{ id }] }) => !shown.has(id) && shown.add(id));
}
