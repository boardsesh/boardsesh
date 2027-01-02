import { toBoardName } from '@boardsesh/board-config';
import type { UserBoard } from '@boardsesh/shared-schema';
import { boardAngleToAdopt } from '../../lib/boards/board-angle-store';
import { homeBoardSummary, sizeNameOf } from '../home/board-pill/home-board-summary';

/** One board in the picker's row of a gym's boards. */
export type GymBoardCover = {
  board: UserBoard;
  /** Without the gym in front of it. */
  name: string;
  /** What tells it from a board of the same name at this gym. May be cut short. */
  size: string | null;
  /** "40°", what a pick sets it to. Null until what this phone remembers is read. Never cut. */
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
  /** What each board was last set to on this phone, by uuid. Null until it is read. */
  rememberedAngles: Readonly<Record<string, number>> | null;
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
 * A saved copy wins over the gym's, which is a narrower read of the same board. A board of a type this app doesn't know
 * is left out, as in the picker's lists (`board-items.ts`).
 */
export function gymBoardCovers({
  gymUuid,
  leadUuids,
  activeBoard,
  ownBoards,
  gymBoards = [],
  rememberedAngles,
}: GymRowInput): GymBoardCover[] {
  const describe = (board: UserBoard): GymBoardCover => {
    const isCurrent = board.uuid === activeBoard?.uuid;
    const live = isCurrent ? activeBoard.angle : boardAngleToAdopt(board, rememberedAngles?.[board.uuid]);
    const { name, angle } = homeBoardSummary({ ...board, angle: live });
    return { board, name, size: null, angle: isCurrent || rememberedAngles ? angle : null, isCurrent };
  };

  const active = activeBoard ? [activeBoard] : [];
  const known = [...ownBoards, ...active, ...gymBoards];
  const isSaved = (uuid: string) => ownBoards.some((board) => board.uuid === uuid);
  // A cold start can read the board you're on without its gym. A saved board without one was taken off the gym.
  const isHere = (uuid: string) =>
    known.some((board) => board.uuid === uuid && board.gymUuid === gymUuid) ||
    gymBoards.some((board) => board.uuid === uuid) ||
    (activeBoard?.uuid === uuid && !activeBoard.gymUuid && !isSaved(uuid));
  const leading = leadUuids.filter(isHere).flatMap((leadUuid) => known.find((board) => board.uuid === leadUuid) ?? []);
  const own = [...ownBoards, ...active].filter((board) => board.gymUuid === gymUuid);

  const covers = new Map<string, GymBoardCover>();
  const add = (cover: GymBoardCover) => {
    if (!covers.has(cover.board.uuid) && toBoardName(cover.board.boardType) !== null) {
      covers.set(cover.board.uuid, cover);
    }
  };
  leading.map(describe).forEach(add);
  own.map(describe).sort(compareByName).forEach(add);
  gymBoards.map(describe).forEach(add);
  return tellApart([...covers.values()]);
}

/**
 * The covers with the ones already on screen where they were, and new ones after them. A pick makes a board the
 * climber's own, which would move it while the picker closes.
 */
export function inShownOrder(covers: GymBoardCover[], shownUuids: readonly string[]): GymBoardCover[] {
  if (shownUuids.length === 0) {
    return covers;
  }
  const places = new Map(shownUuids.map((uuid, index) => [uuid, index]));
  const placeOf = ({ board }: GymBoardCover) => places.get(board.uuid) ?? shownUuids.length;
  return [...covers].sort((first, second) => placeOf(first) - placeOf(second));
}
