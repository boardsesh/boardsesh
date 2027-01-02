import type { UserBoard } from '@boardsesh/shared-schema';
import { homeBoardSummary, sizeNameOf } from '../home/board-pill/home-board-summary';

/** One board in the picker's row of a gym's boards. */
export type GymBoardCover = {
  board: UserBoard;
  /** Without the gym in front of it. */
  name: string;
  /** What tells it from a board of the same name at this gym. May be cut short. */
  size: string | null;
  /** "40°", what a pick sets it to. Never cut. */
  angle: string | null;
  /** The board you're on. */
  isCurrent: boolean;
};

export type GymRowInput = {
  gymUuid: string;
  /** These come first, in this order. */
  leadUuids: readonly string[];
  activeBoard: UserBoard | null;
  /** The climber's own and followed boards, anywhere. */
  ownBoards: readonly UserBoard[];
  /** Undefined while the gym's list has not answered. */
  gymBoards: readonly UserBoard[] | undefined;
};

/** By name, numbers in number order ("Wall 2" before "Wall 10"). */
function compareByName(first: GymBoardCover, second: GymBoardCover): number {
  const byName = first.name.localeCompare(second.name, undefined, { numeric: true, sensitivity: 'base' });
  return byName || first.board.uuid.localeCompare(second.board.uuid);
}

/** Boards that would read the same get their size. */
function tellApart(covers: GymBoardCover[]): GymBoardCover[] {
  const counts = new Map<string, number>();
  for (const { name } of covers) {
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return covers.map((cover) =>
    (counts.get(cover.name) ?? 0) > 1 ? { ...cover, size: sizeNameOf(cover.board) } : cover,
  );
}

/**
 * The gym's boards for the row, each once: the leading ones, then the climber's own, then the rest as the gym lists
 * them. The first two are known before the gym's list is, so its answer only adds to the end and moves no board.
 * A saved copy wins over the gym's, which is a narrower read of the same board.
 */
export function gymBoardCovers({
  gymUuid,
  leadUuids,
  activeBoard,
  ownBoards,
  gymBoards = [],
}: GymRowInput): GymBoardCover[] {
  const describe = (board: UserBoard): GymBoardCover => {
    const isCurrent = board.uuid === activeBoard?.uuid;
    const { name, angle } = homeBoardSummary(isCurrent ? { ...board, angle: activeBoard.angle } : board);
    return { board, name, size: null, angle, isCurrent };
  };

  // A cold start can read the board you're on without its gym, so a leading one counts as here.
  const known = [...ownBoards, ...(activeBoard ? [activeBoard] : []), ...gymBoards];
  const leading = leadUuids.flatMap((uuid) => known.find((board) => board.uuid === uuid) ?? []);
  const own = [...ownBoards, ...(activeBoard ? [activeBoard] : [])].filter((board) => board.gymUuid === gymUuid);

  const covers = new Map<string, GymBoardCover>();
  const add = (cover: GymBoardCover) => {
    if (!covers.has(cover.board.uuid)) {
      covers.set(cover.board.uuid, cover);
    }
  };
  leading.map(describe).forEach(add);
  own.map(describe).sort(compareByName).forEach(add);
  gymBoards.map(describe).forEach(add);
  return tellApart([...covers.values()]);
}
