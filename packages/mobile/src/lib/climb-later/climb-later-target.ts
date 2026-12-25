import type { Climb } from '@boardsesh/shared-schema';
import type { ClimbLaterTarget } from './climb-later-session';

/** What the server calls a logged climb it has no name for, in a logbook. */
const NO_NAME = 'Unknown Climb';

/**
 * What the bookmark on a logged climb saves: the climb as that climber did it,
 * angle and direction. Null for a climb the server has no record of, which comes
 * without a name: the Climb later list would never show it.
 */
export function climbLaterTargetOfTick(tick: {
  boardType: string;
  climbUuid: string;
  climbName?: string | null;
  frames?: string | null;
  angle: number;
  isMirror: boolean;
}): ClimbLaterTarget | null {
  if (!tick.climbName || (tick.climbName === NO_NAME && !tick.frames)) {
    return null;
  }
  return { boardType: tick.boardType, climbUuid: tick.climbUuid, angle: tick.angle, isMirror: tick.isMirror };
}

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
