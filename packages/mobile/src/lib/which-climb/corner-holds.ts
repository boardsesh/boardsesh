import type { BoardName } from '@boardsesh/shared-schema';
import type { CreateBoardHolds } from '../create-board-holds';
import { isSound, type LineUp, type Point } from './board-line-up';

/** Which way each corner is, from the top left on: 0 for left or up, 1 for right or down. */
const CORNERS: readonly Point[] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];
/**
 * How far in from the corner to look for a hold, across and down. The corner itself first, and after that what is
 * likely to be in the picture when the corner isn't: down the side, along the edge, and further in.
 */
const PLACES: readonly Point[] = [
  [0, 0],
  [0, 1 / 3],
  [1 / 3, 0],
  [1 / 4, 1 / 4],
];

/**
 * The holds on the kickboard, up to this height in the board's own units. A kickboard hangs at another angle than the
 * wall, so a corner on it would put the whole wall next to its holds. Only the boards whose catalogue says so.
 */
const KICKBOARD_TOPS: Partial<Record<BoardName, Record<number, number>>> = {
  kilter: { 1: 12, 8: 0 },
  tension: { 9: 8 },
};

export function mainPanelHeight(board: CreateBoardHolds, boardName: BoardName, layoutId: number) {
  const { boardHeight, edgeTop, edgeBottom } = board;
  const top = KICKBOARD_TOPS[boardName]?.[layoutId];
  if (top === undefined || top <= edgeBottom) {
    return boardHeight;
  }
  return (boardHeight * (edgeTop - top)) / (edgeTop - edgeBottom);
}

export type CornerHolds = {
  /** What to tap for each corner, the best one first. */
  choices: readonly (readonly Point[])[];
  boardWidth: number;
  /** The bottom corners are above it. */
  hasKickboard: boolean;
};

/** The holds that a board can be lined up by. */
export function cornerHolds(board: CreateBoardHolds, boardName: BoardName, layoutId: number): CornerHolds {
  const { holdTargets, boardWidth, boardHeight } = board;
  const wallBottom = mainPanelHeight(board, boardName, layoutId);
  const onWall = holdTargets.filter(({ cy }) => wallBottom === boardHeight || cy < wallBottom);
  const across = onWall.map(({ cx }) => cx);
  const down = onWall.map(({ cy }) => cy);
  const left = Math.min(...across);
  const top = Math.min(...down);
  const width = Math.max(...across) - left;
  const height = Math.max(...down) - top;
  const choices = CORNERS.map(([toRight, toBottom]) => {
    const own = PLACES.map(([inward, further]): Point => {
      const x = left + width * Math.abs(toRight - inward);
      const y = top + height * Math.abs(toBottom - further);
      let closest = Infinity;
      let found: Point = [x, y];
      for (const { cx, cy } of onWall) {
        const away = Math.hypot(cx - x, cy - y);
        if (away < closest) {
          closest = away;
          found = [cx, cy];
        }
      }
      return found;
    });
    return own.filter(([x, y], index) => own.findIndex((other) => other[0] === x && other[1] === y) === index);
  });
  const firsts = choices.map(([first]) => first);
  if (onWall.length > 0 && isSound(firsts, boardWidth)) {
    return { choices, boardWidth, hasKickboard: onWall.length < holdTargets.length };
  }
  // A Spraywall with next to nothing on it. The corners of its picture will have to do.
  const ends = CORNERS.map(([toRight, toBottom]): Point[] => [[toRight * boardWidth, toBottom * boardHeight]]);
  return { choices: ends, boardWidth, hasKickboard: false };
}

export type CornerToTap = {
  /** 0 to 3, from the top left on. */
  corner: number;
  hold: Point;
  /** It is the corner's own hold, and not one to use when that isn't in the picture. */
  isOutermost: boolean;
  /** There is another one for when they can't see it. */
  hasOthers: boolean;
};

/** The hold to tap next, or null when all four are there. `passed` is how many they couldn't see for this corner. */
export function cornerToTap({ choices, boardWidth }: CornerHolds, { board }: LineUp, passed: number) {
  const corner = board.length;
  if (corner >= choices.length) {
    return null;
  }
  const [outermost] = choices[corner];
  const later = choices.slice(corner + 1).map(([first]) => first);
  // Together with the others it still has to be a shape with four corners.
  const usable = choices[corner].filter((hold) => isSound([...board, hold, ...later], boardWidth));
  const hold = usable[passed % usable.length] ?? outermost;
  return { corner, hold, isOutermost: hold === outermost, hasOthers: usable.length > 1 } satisfies CornerToTap;
}
