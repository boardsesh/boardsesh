import type { ClimbProject } from '@boardsesh/profile-stats';
import type { ActivityTick } from '../../db/queries/get-activity-ticks-local';
import { isHidden } from '../../lib/climb-videos/gone-videos';
import { shownRow, type ShownVideo } from '../../lib/climb-videos/shown-video';
import type { ClimbToCount, ClimbVideo, ClimbVideoCount } from '../../lib/video-post/climb-video-requests';
import { projectKey } from './use-project-climbs';

type Project = ClimbProject<ActivityTick>;

/** A project with videos by others that its climber has not watched. */
export type ProjectBeta = {
  project: Project;
  newCount: number;
  /** Three at most: those they didn't watch first, then the rest, each newest first. */
  videos: readonly [ShownVideo, ...ShownVideo[]];
  /** Of the first one. */
  postedAt: string;
};

type Marks = Readonly<Record<string, string>>;

/** The later of their last try and their mark on this phone. Null without either. */
function sinceOf({ latest, lastTriedMs }: Project, marks: Marks): string | null {
  const latestMs = Math.max(lastTriedMs, Date.parse(marks[latest.climbUuid] ?? '') || 0);
  return latestMs > 0 ? new Date(latestMs).toISOString() : null;
}

/** What to ask the server about these projects. `marks` are by the climb of the project. */
export const climbsToCount = (projects: readonly Project[], marks: Marks): readonly ClimbToCount[] =>
  projects.map((project) => {
    const { boardType, climbUuid } = project.latest;
    const since = sinceOf(project, marks);
    return { boardName: boardType, climbUuid, ...(since === null ? {} : { since }) };
  });

/** The server knows of a video they watched on this project, so their history is on. */
export const isWatchKnown = ({ latest }: Project, answers: readonly ClimbVideoCount[]): boolean =>
  answers.some(
    ({ boardName, climbUuid, unwatchedCount, count }) =>
      boardName === latest.boardType && climbUuid === latest.climbUuid && unwatchedCount < count,
  );

/**
 * How many are new. All watched is none, also when they came after the last try. Someone without a watch
 * history has watched nothing as far as the server knows, so their own mark on this phone counts then.
 */
function newOf(answer: ClimbVideoCount, isGone: (row: ClimbVideo) => boolean, since: string | null, mark?: string) {
  const { count, unwatchedCount, newSinceCount, videos } = answer;
  // The unwatched ones are in front. One that they watched is not in the number to begin with.
  const unwatched = unwatchedCount - videos.slice(0, unwatchedCount).filter(isGone).length;
  if (mark === undefined || unwatchedCount < count) {
    return unwatched;
  }
  const isAfter = (time: string) => (row: ClimbVideo) => Date.parse(row.postedAt) > Date.parse(time);
  const shown = videos.filter((row) => !isGone(row));
  const afterMark = shown.filter(isAfter(mark)).length;
  if (afterMark < shown.length) {
    return afterMark;
  }
  // Only three came with their dates, and there can be more.
  const goneSince = since === null ? 0 : videos.filter(isGone).filter(isAfter(since)).length;
  return Math.max(afterMark, newSinceCount - goneSince);
}

/** Every project with something new, the one with the newest unwatched video first. */
export function projectsWithNewBeta(
  projects: readonly Project[],
  answers: readonly ClimbVideoCount[],
  gone: ReadonlySet<string>,
  marks: Marks,
): readonly ProjectBeta[] {
  const byClimb = new Map(answers.map((answer) => [projectKey(answer.boardName, answer.climbUuid), answer]));
  const isGone = (row: ClimbVideo) => isHidden(gone, row);
  const found: ProjectBeta[] = [];
  for (const project of projects) {
    const { boardType, climbUuid } = project.latest;
    const answer = byClimb.get(projectKey(boardType, climbUuid));
    const [first, ...others] = answer?.videos.filter((row) => !isGone(row)) ?? [];
    if (!answer || !first) {
      continue;
    }
    const newCount = newOf(answer, isGone, sinceOf(project, marks), marks[climbUuid]);
    if (newCount > 0) {
      found.push({ project, newCount, videos: [shownRow(first), ...others.map(shownRow)], postedAt: first.postedAt });
    }
  }
  return found.sort((one, other) => Date.parse(other.postedAt) - Date.parse(one.postedAt));
}

/** Two projects can be one climb by now, when the board merged them. Its videos show once. */
export function withoutTwins(beta: readonly ProjectBeta[]): readonly ProjectBeta[] {
  const shown = new Set<string>();
  return beta.filter(({ videos: [{ id }] }) => !shown.has(id) && shown.add(id));
}

/** By `projectKey`, with both uuids of a merged climb. */
export const newBetaKeys = (beta: readonly ProjectBeta[]): ReadonlySet<string> =>
  new Set(beta.map(({ project: { latest } }) => projectKey(latest.boardType, latest.climbUuid)));
