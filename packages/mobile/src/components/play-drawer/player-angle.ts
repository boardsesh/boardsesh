import { boardAtClimbAngle } from '../../lib/boards/board-angle-rule';
import { resolveClimbRenderBoard, type ClimbRenderBoardClimb } from '../../lib/boards/climb-render-board';
import type { BoardConfig } from './play-drawer-types';

/**
 * The board the player draws on. Only a preview follows its climbs' angles: a
 * climb from the queue keeps the board's one angle.
 */
export function resolvePlayerBoard(board: BoardConfig, isPreview: boolean): BoardConfig {
  return isPreview ? board : boardAtClimbAngle(board, null);
}

/**
 * The angle the player beside the MiniPlayer shows, for the bar's own pill and
 * sheet: the board's, or the one the previewed climb is drawn at where the
 * angle follows it, on whichever board that is.
 */
export function playerShownAngle(board: BoardConfig, previewed: ClimbRenderBoardClimb | null | undefined): number {
  const drawnOn = board.angleFollowsClimb
    ? resolveClimbRenderBoard(previewed, board, { loadMissingSpray: false })?.boardConfig
    : null;
  return (drawnOn ?? board).angle;
}

/**
 * The angle the player's angle pill shows, or `null` where it shows none: a
 * fixed-angle board, or no angle yet. The player's small row and the MiniPlayer
 * (#6940) both draw the pill on exactly this.
 */
export function resolvePlayerAngle({
  isAngleAdjustable,
  angle,
}: {
  isAngleAdjustable: boolean;
  angle: number | null | undefined;
}): number | null {
  return isAngleAdjustable && angle != null ? angle : null;
}
