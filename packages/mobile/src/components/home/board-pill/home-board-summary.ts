import { formatBoardDisplayName, playlistBoardLabel, stripGymNamePrefix, toBoardName } from '@boardsesh/board-config';
import { getLayoutName, getProductSize } from '@boardsesh/board-constants';
import type { UserBoard } from '@boardsesh/shared-schema';

/** What Home says about the board you're on. `place` may be cut short where room runs out; `angle` never is. */
export type HomeBoardSummary = {
  /** Without the gym in front of it: "Kilter Original", not "Blochaus - Kilter Board Original". */
  name: string;
  /** The gym, or the size on a wall with no gym ("12 x 10"). */
  place: string | null;
  /** "40°" */
  angle: string | null;
};

type SummaryBoard = Pick<
  UserBoard,
  'name' | 'boardType' | 'gymName' | 'layoutId' | 'layoutName' | 'sizeId' | 'sizeName' | 'angle'
>;

/** The server sends no `sizeName`, so the size comes from the board table in the app. */
export function sizeNameOf({
  boardType,
  sizeId,
  sizeName,
}: Pick<SummaryBoard, 'boardType' | 'sizeId' | 'sizeName'>): string | null {
  const boardName = toBoardName(boardType);
  return sizeName || (boardName && getProductSize(boardName, sizeId)?.name) || null;
}

/**
 * "Kilter Board Original" as climbers say it, when that is all the name says. A name of its own stays as it is, and so
 * does the 2 of a Tension Board 2, which tells it from the first one.
 */
function shortName(name: string, board: SummaryBoard): string {
  const boardName = toBoardName(board.boardType);
  const layoutName = board.layoutName || (boardName && getLayoutName(boardName, board.layoutId));
  if (layoutName?.toLowerCase() !== name.toLowerCase()) {
    return name;
  }
  // "Tension Board 2 Mirror" is "Tension 2 Mirror". "Original Layout" has no make in it, so it gets one.
  const withoutBoard = name.replace(/\s+Board\b/i, '');
  return withoutBoard === name ? playlistBoardLabel(board) : withoutBoard;
}

/**
 * The stored board can lack its name and gym (a cold start reads a trimmed
 * copy), so they come from the climber's own boards when those are known.
 */
export function withKnownPlace(board: UserBoard, boards: readonly UserBoard[]): UserBoard {
  if (board.name.trim() && board.gymName) {
    return board;
  }
  const known = boards.find(({ uuid }) => uuid === board.uuid);
  return known ? { ...board, name: board.name.trim() || known.name, gymName: board.gymName ?? known.gymName } : board;
}

export function homeBoardSummary(board: SummaryBoard): HomeBoardSummary {
  const ownName = board.name.trim();
  const gymName = board.gymName?.trim();
  return {
    name: ownName ? shortName(stripGymNamePrefix(ownName, gymName), board) : formatBoardDisplayName(board.boardType),
    // A gym board is often named after its gym; the size says more than the name twice.
    place: gymName && gymName !== ownName ? gymName : sizeNameOf(board),
    angle: board.angle == null ? null : `${board.angle}°`,
  };
}
