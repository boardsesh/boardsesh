import type { ReviewMatch } from '../attempts/match-clips';
import type { AttemptProject } from '../attempts/types';
import type { SearchedBoard } from './searched-boards';

type Hint = { source: 'log' | 'display'; bonus: number };
export type LitHistory = ReadonlyMap<string, Hint>;

/** Only this recording's evidence can relax the scan. Recents, previous
 * choices and the nearest log from another day are deliberately excluded. */
export function litHistory(
  match: ReviewMatch | undefined,
  board: SearchedBoard,
  confirmedWallUuid?: string,
): LitHistory {
  const hints = new Map<string, Hint>();
  if (!match) {
    return hints;
  }
  const { boardName, layoutId } = board.config;
  const include = (project: AttemptProject, source: Hint['source'], bonus: number) => {
    const { climbUuid } = project;
    if (project.boardName !== boardName || project.layoutId !== layoutId || !climbUuid) {
      return;
    }
    // Logging ten attempts on the same project should count only once.
    const previous = hints.get(climbUuid);
    if (!previous || bonus > previous.bonus) {
      hints.set(climbUuid, { source: previous?.source === 'log' ? 'log' : source, bonus });
    }
  };

  // A typical strong light contributes 7–10 points. A log from the same
  // day is a small tie breaker, a nearby tick is worth about one light.
  for (const project of match.dayLogs ?? []) {
    include(project, 'log', 3);
  }
  for (const candidate of match.session ?? []) {
    include(candidate.project, 'log', 6);
  }
  for (const candidate of [match.suggested, ...match.candidates]) {
    if (candidate && candidate.tickAt !== null) {
      include(candidate.project, 'log', 10);
    } else if (
      confirmedWallUuid &&
      confirmedWallUuid === match.wallUuid &&
      candidate &&
      candidate.wallAt !== null &&
      candidate.project.climbName.trim()
    ) {
      include(candidate.project, 'display', 7);
    }
  }
  return hints;
}

/** Multiple boards in a day's logbook don't identify where this clip was filmed. */
export function loggedLayout(match?: ReviewMatch) {
  const projects = match?.session?.length ? match.session.map(({ project }) => project) : match?.dayLogs;
  const first = projects?.[0];
  return first &&
    projects.every(({ boardName, layoutId }) => boardName === first.boardName && layoutId === first.layoutId)
    ? first
    : undefined;
}
