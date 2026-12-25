import { boardAtClimbAngle } from '../../lib/boards/board-angle-rule';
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
 * sheet: the board's, or the previewed climb's where the angle follows it.
 */
export function playerShownAngle(board: BoardConfig, previewed: { angle?: number | null } | null | undefined): number {
  return boardAtClimbAngle(board, previewed).angle;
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
