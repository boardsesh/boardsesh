import type { BoardTarget, SerialPlanDb } from '@boardsesh/db/queries';
import { levelForBoard } from '../../../../services/board-level/level-for-board';
import { withGradeAbove, type BoardLevel, type DifficultyBand } from '../../../../services/board-level/level-rules';
import { resolveGradeBand } from './recommendation-refs';

/** The climber's level on the board they selected, or `null` instead of this when they selected none. */
export type SelectedBoardLevel = { level: BoardLevel | null };

/**
 * Read it once per request and hand it to every list that needs a level. It reads the
 * climber's "Only me" logs, so `userId` has to be the climber who is asking.
 */
export async function selectedBoardLevel(
  userId: string,
  target: BoardTarget,
  boardUuid: string | null | undefined,
  executor: SerialPlanDb,
): Promise<SelectedBoardLevel | null> {
  return boardUuid ? { level: await levelForBoard(userId, target, executor) } : null;
}

/**
 * The grades behind "At your level", or null when there is no list to show.
 *
 * With a board the climber selected: their level on it and one grade up, so a steady
 * V5 climber sees V6 too. Without one, the band from their hardest send on any board,
 * because installed apps select no board and their list must not change.
 */
export async function resolveAtLevelBand(
  userId: string,
  target: BoardTarget,
  selected: SelectedBoardLevel | null,
  executor: SerialPlanDb,
): Promise<DifficultyBand | null> {
  if (!selected) {
    return resolveGradeBand(userId, executor);
  }
  return selected.level && withGradeAbove(target.boardType, selected.level);
}
