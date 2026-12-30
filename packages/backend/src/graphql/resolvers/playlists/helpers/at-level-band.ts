import type { BoardTarget, SerialPlanDb } from '@boardsesh/db/queries';
import { levelForBoard } from '../../../../services/board-level/level-for-board';
import { withGradeAbove, type DifficultyBand } from '../../../../services/board-level/level-rules';
import { resolveGradeBand } from './recommendation-refs';

/**
 * The grades behind "At your level", or null when there is no list to show.
 *
 * With a board the climber selected: their level on it and one grade up, so a steady
 * V5 climber sees V6 too. Without one, the band from their hardest send on any board,
 * because installed apps select no board and their list must not change.
 *
 * Read it once per request and hand it to the page and to the counts. It reads the
 * climber's "Only me" logs, so `userId` has to be the climber who is asking.
 */
export async function resolveAtLevelBand(
  userId: string,
  target: BoardTarget,
  boardUuid: string | null | undefined,
  executor: SerialPlanDb,
): Promise<DifficultyBand | null> {
  if (!boardUuid) {
    return resolveGradeBand(userId, executor);
  }
  const level = await levelForBoard(userId, target, executor);
  return level && withGradeAbove(target.boardType, level);
}
