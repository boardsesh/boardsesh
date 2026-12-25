import type { Climb } from '@boardsesh/shared-schema';
import type { ClimbLaterTarget } from './climb-later-session';

/**
 * What a climb's menu saves: the climb on its own board, at the angle and in the
 * direction it had where the menu was opened. `isMirrored` is the player's, whose
 * mirror toggle is not on the climb.
 */
export function climbLaterTargetOf(
  climb: Pick<Climb, 'uuid' | 'boardType' | 'mirrored'>,
  board: { boardName: string; angle: number },
  isMirrored = climb.mirrored === true,
): ClimbLaterTarget {
  return {
    boardType: climb.boardType ?? board.boardName,
    climbUuid: climb.uuid,
    angle: board.angle,
    isMirror: isMirrored,
  };
}
