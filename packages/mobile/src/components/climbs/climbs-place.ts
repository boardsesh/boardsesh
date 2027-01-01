// What the place row at the top of Climbs says: "TB2 · TOOLBOX Climbing". Pure,
// so every kind of board is tested without drawing one.

import { boardConfigLabel, stripGymNamePrefix } from '@boardsesh/board-config';
import type { UserBoard } from '@boardsesh/shared-schema';
import { formatActiveBoardLabel } from '../../lib/boards/active-board-label';
import type { BoardGymLink } from '../gym-page/board-gym-link';

export type ClimbsPlace = {
  /** The board without its gym's name in front: "TB2", not "TOOLBOX Climbing - TB2". */
  boardLabel: string;
  /** The gym the row names and opens, or null for a home wall or an unlisted gym (`boardGymLink`). */
  gym: BoardGymLink | null;
};

type PlaceBoard = Pick<UserBoard, 'name' | 'boardType' | 'sizeName' | 'layoutName' | 'layoutId' | 'sizeId' | 'gymName'>;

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
  // The board may still have the gym's old name as a prefix after a rename.
  const ownName = gym ? stripGymNamePrefix(board.name ?? '', board.gymName ?? gym.gymName).trim() : board.name;
  // A board named exactly like its gym would read "The Pump · The Pump": say what the board is instead.
  const repeatsGym =
    gym !== null &&
    (ownName?.toLowerCase() === gym.gymName.toLowerCase() ||
      ownName?.toLowerCase() === board.gymName?.trim().toLowerCase());
  const name = repeatsGym ? null : ownName?.trim();
  // Board reads usually return null size and layout names. The local catalogue knows both.
  const sizeName = name ? null : board.sizeName || boardConfigLabel(board);
  const boardLabel = formatActiveBoardLabel({ ...board, name, sizeName }, { includeAngle: false, sprayKindLabel });
  return boardLabel ? { boardLabel, gym } : null;
}

/**
 * One line, cut at the end so the gym's name gives way first. Large text and a
 * long board name get a second line, so the board's own name is not what is cut.
 */
export function climbsPlaceLineLimit(boardLabel: string, fontScale: number): 1 | 2 {
  return fontScale >= TWO_LINE_FONT_SCALE || boardLabel.length * fontScale > LONG_BOARD_LABEL ? 2 : 1;
}
