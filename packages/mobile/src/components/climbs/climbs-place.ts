// What the place row at the top of Climbs says: "TB2 · TOOLBOX Climbing". Pure,
// so every kind of board is tested without drawing one.

import { boardAtGymLabel, type PlaceBoard } from '../gym-page/board-at-gym-label';
import type { BoardGymLink } from '../gym-page/board-gym-link';

export type ClimbsPlace = {
  /** The board without its gym's name in front: "TB2", not "TOOLBOX Climbing - TB2". */
  boardLabel: string;
  /** The gym the row names and opens, or null for a home wall or an unlisted gym (`boardGymLink`). */
  gym: BoardGymLink | null;
};

/** From this text size the row may take a second line instead of cutting the gym short. */
const TWO_LINE_FONT_SCALE = 1.3;
/** A board name past this length, at the default size, leaves the gym no room beside it. */
const LONG_BOARD_LABEL = 28;

export function resolveClimbsPlace(
  board: PlaceBoard | null | undefined,
  { gym, sprayKindLabel }: { gym: BoardGymLink | null; sprayKindLabel?: string },
): ClimbsPlace | null {
  if (!board) {
    return null;
  }
  const boardLabel = boardAtGymLabel(board, gym, { includeAngle: false, sprayKindLabel });
  return boardLabel ? { boardLabel, gym } : null;
}

/**
 * One line, cut at the end so the gym's name gives way first. Large text and a
 * long board name get a second line, so the board's own name is not what is cut.
 */
export function climbsPlaceLineLimit(boardLabel: string, fontScale: number): 1 | 2 {
  return fontScale >= TWO_LINE_FONT_SCALE || boardLabel.length * fontScale > LONG_BOARD_LABEL ? 2 : 1;
}
