import { moonFrameRanking, type LightSignal, type PixelImage } from '@boardsesh/active-holds';
import { MOONBOARD_GRID } from '@boardsesh/board-config';
import { isSound, isLinedUp, spotsInFrame, spotsOf, type LineUp, type Point } from './board-line-up';
import type { LitHoldTarget } from './lit-targets';
import { scanPause } from './scan-pause';

export function supportsMoonFrame(target: LitHoldTarget) {
  const { boardName, layoutId } = target.board.config;
  return boardName === 'moonboard' && !!target.rows && layoutId >= 2 && layoutId <= 7;
}

/** Use the same projection as the rings. The chosen handles may be inside
 * the panel on a cropped frame. Even an empty corner on a Mini is part of
 * the lattice, though only installed, visible positions can earn weight. */
export async function readMoonFrame(
  frame: PixelImage,
  target: LitHoldTarget,
  lineUp: LineUp,
  signals: readonly LightSignal[],
  signal: AbortSignal,
) {
  if (!target.rows || !supportsMoonFrame(target) || signal.aborted || !isLinedUp(lineUp)) {
    return null;
  }
  const columns = MOONBOARD_GRID.numColumns;
  const total = target.rows * columns;
  const corners: Point[] = [];
  const spots = spotsInFrame(lineUp, spotsOf(target.lattice));
  for (const index of [total - columns, total - 1, columns - 1, 0]) {
    const at = 3 * index;
    if (!(spots[at + 2] > 0)) {
      return null;
    }
    corners.push([spots[at], spots[at + 1]]);
  }
  if (!isSound(corners, 1)) {
    return null;
  }
  return moonFrameRanking(frame, target.rows, corners, signals, scanPause(signal));
}
