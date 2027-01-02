import type { UserBoard } from '@boardsesh/shared-schema';
import { homeBoardSummary, sizeNameOf } from '../board-pill/home-board-summary';

export type SwitcherBoard = {
  board: UserBoard;
  name: string;
  /** Where it is, or what tells it from a board of the same name. May be cut short. */
  place: string | null;
  /** "40°", what a switch sets it to. Never cut. */
  angle: string | null;
  isCurrent: boolean;
};

export type SwitcherBoards = {
  /** This gym's boards, the one the sheet opened on first. Null with one board there, or none. */
  gym: { name: string | null; boards: SwitcherBoard[]; isLoading: boolean } | null;
  /** The climber's own boards, without the ones in `gym`. Without `gym` the current one leads. */
  own: SwitcherBoard[];
};

export type SwitcherBoardsInput = {
  /** The board the sheet opened on. It decides the gym and the order, so nothing moves under a pick. */
  anchor: UserBoard;
  currentUuid: string;
  /** What the current board is set to now. */
  currentAngle: number | null;
  /** Undefined while the gym's list has not answered. */
  gymBoards: readonly UserBoard[] | undefined;
  isGymLoading: boolean;
  ownBoards: readonly UserBoard[];
  /** What each board was last set to on this phone. */
  rememberedAngles: Readonly<Record<string, number>>;
  /** Boards the climber may be standing at, at another gym, the best fit first. `gymBoards` is that gym's then. */
  matches?: { gymName: string | null; boards: readonly UserBoard[] } | null;
};

const hasText = (text: string | null | undefined): text is string => !!text?.trim();

/** In the order they came, each once. The first copy of a board is the one that stays. */
function eachOnce(boards: readonly UserBoard[]): UserBoard[] {
  const byUuid = new Map<string, UserBoard>();
  for (const board of boards) {
    if (!byUuid.has(board.uuid)) {
      byUuid.set(board.uuid, board);
    }
  }
  return [...byUuid.values()];
}

/** Boards that would read the same get their size behind the place. */
function tellApart(boards: SwitcherBoard[]): SwitcherBoard[] {
  const keyOf = ({ name, place }: SwitcherBoard) => `${name}\n${place ?? ''}`;
  const counts = new Map<string, number>();
  for (const each of boards) {
    counts.set(keyOf(each), (counts.get(keyOf(each)) ?? 0) + 1);
  }
  return boards.map((each) => {
    const size = (counts.get(keyOf(each)) ?? 0) > 1 ? sizeNameOf(each.board) : null;
    return size && size !== each.place ? { ...each, place: [each.place, size].filter(Boolean).join(' · ') } : each;
  });
}

type Current = { uuid: string; angle: number | null };

function describe(
  board: UserBoard,
  {
    current,
    rememberedAngles,
    isInGymRow,
  }: { current: Current | null; rememberedAngles: Readonly<Record<string, number>>; isInGymRow: boolean },
): SwitcherBoard {
  const isCurrent = board.uuid === current?.uuid;
  const resolveAngle = () => {
    if (isCurrent) {
      return current?.angle ?? board.angle;
    }
    // A wall that can't move has nothing to remember, as in `resolveBoardAngle`.
    return board.isAngleAdjustable === false ? board.angle : (rememberedAngles[board.uuid] ?? board.angle);
  };
  const { name, place, angle } = homeBoardSummary({ ...board, angle: resolveAngle() });
  const resolvePlace = () => {
    if (isInGymRow) {
      return null;
    }
    return !hasText(board.gymName) && hasText(board.locationName) ? board.locationName.trim() : place;
  };
  return { board, name, place: resolvePlace(), angle, isCurrent };
}

/** Boards at one gym under its name, at what a switch sets them to. None of them is the one they're on. */
export const describeGymBoards = (
  boards: readonly UserBoard[],
  rememberedAngles: Readonly<Record<string, number>>,
): SwitcherBoard[] =>
  tellApart(boards.map((board) => describe(board, { current: null, rememberedAngles, isInGymRow: true })));

/** What the sheet lists: this gym's boards, then the climber's other ones. */
export function homeSwitcherBoards({
  anchor,
  currentUuid,
  currentAngle,
  gymBoards,
  isGymLoading,
  ownBoards,
  rememberedAngles,
  matches = null,
}: SwitcherBoardsInput): SwitcherBoards {
  const current = { uuid: currentUuid, angle: currentAngle };
  // Found at another gym: that gym leads, and what fits leads it. The board they're on heads the others.
  const atGym = matches
    ? eachOnce([...matches.boards, ...(gymBoards ?? [])])
    : eachOnce([anchor, ...(gymBoards ?? [])]);
  const hasGymRow = matches !== null || isGymLoading || atGym.length > 1;
  const inGymRow = new Set(hasGymRow ? atGym.map(({ uuid }) => uuid) : []);
  const isAnchorListed = hasGymRow && inGymRow.has(anchor.uuid);
  const own = eachOnce(isAnchorListed ? ownBoards : [anchor, ...ownBoards]).filter(({ uuid }) => !inGymRow.has(uuid));
  const gymName = matches?.gymName ?? atGym.find((board) => hasText(board.gymName))?.gymName?.trim() ?? null;
  return {
    gym: hasGymRow
      ? {
          name: gymName,
          boards: tellApart(atGym.map((board) => describe(board, { current, rememberedAngles, isInGymRow: true }))),
          isLoading: isGymLoading,
        }
      : null,
    own: tellApart(own.map((board) => describe(board, { current, rememberedAngles, isInGymRow: false }))),
  };
}
