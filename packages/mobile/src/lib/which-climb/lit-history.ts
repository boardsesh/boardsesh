import type { ReviewCandidate, ReviewMatch } from '../attempts/match-clips';
import type { SearchedBoard } from './searched-boards';

type Hint = { source: 'log' | 'display'; bonus: number };
export type LitHistory = ReadonlyMap<string, Hint>;

/** Only this recording's evidence can relax the scan. Recents, previous
 * choices and the nearest log from another day are deliberately excluded. */
export function litHistory(
  match: ReviewMatch | undefined,
  board: SearchedBoard,
  confirmedWallUuid?: string,
  otherKits?: ReadonlySet<number>,
): LitHistory {
  const hints = new Map<string, Hint>();
  if (!match) {
    return hints;
  }
  const { boardName, layoutId } = board.config;
  const include = (
    { project, boardId }: Pick<ReviewCandidate, 'project' | 'boardId'>,
    source: Hint['source'],
    bonus: number,
  ) => {
    if (boardId && otherKits?.has(boardId)) {
      return;
    }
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
  for (const candidate of match.dayLogs ?? []) {
    include(candidate, 'log', 3);
  }
  for (const candidate of match.session ?? []) {
    include(candidate, 'log', 6);
  }
  for (const candidate of [match.suggested, ...match.candidates]) {
    if (candidate && candidate.tickAt !== null) {
      include(candidate, 'log', 10);
    }
  }
  if (confirmedWallUuid && confirmedWallUuid === match.wallUuid) {
    for (const project of match.displayed ?? []) {
      include({ project }, 'display', 7);
    }
  }
  return hints;
}

/** Multiple boards in a day's logbook don't identify where this clip was filmed. */
export function loggedLayout(match?: ReviewMatch) {
  const logs = match?.session?.length ? match.session : match?.dayLogs;
  const first = logs?.[0]?.project;
  return first &&
    logs.every(({ project }) => project.boardName === first.boardName && project.layoutId === first.layoutId)
    ? first
    : undefined;
}

/** Only a single board ID identifies the physical kit. */
export function loggedBoardId(match?: ReviewMatch) {
  return match?.loggedBoardIds?.length === 1 ? match.loggedBoardIds[0] : undefined;
}
