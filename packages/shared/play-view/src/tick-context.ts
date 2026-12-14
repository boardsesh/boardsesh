import { canAttributeTickToBoard, type TickClimbIdentity } from '@boardsesh/board-config';
import { configKey, isClimbOnReachableBoard } from '@boardsesh/queue';

/**
 * What a board record says about where the board is: its gym as the server
 * shows it to this viewer, and its owner. A `UserBoard` is one.
 */
export type BoardPlaceRecord = { gymUuid?: string | null; ownerId?: string | null };

export type TickContextBoard = BoardPlaceRecord & {
  uuid?: string;
  boardName: string;
  layoutId: number;
  sizeId: number;
  setIds: string;
};

/**
 * Where a tick's board stands against the session held on the active board:
 * climbed where it is held, known to be somewhere else, or not known. Only
 * `elsewhere` leaves the session. A tick saved without the session never joins
 * it later, so `unknown` keeps it, which is how every tick worked before #8510.
 */
export type TickSessionPlace = 'here' | 'elsewhere' | 'unknown';

export type TickBoardContextOptions = {
  /**
   * `configKey`s of the other walls listed at the active board's gym. A tick on
   * one of them was climbed in the room the session is held in. Only ever
   * evidence FOR the session: the server lists a gym's unlisted and private walls
   * (most spray walls are unlisted) to the gym's editors only, not even to the
   * wall's owner, so a board model missing here may still be a wall at this gym.
   */
  reachableConfigKeys?: ReadonlySet<string>;
  /**
   * Whether the listing behind `reachableConfigKeys` has loaded for the active
   * board's gym (or there is none to wait for: the board is at no gym). Until it
   * has, a Kilter, Tension or MoonBoard model missing from it may simply not be
   * listed yet, so nothing says the climber's own board of it elsewhere is the
   * one they climbed. Left out, it is not known.
   */
  listingKnown?: boolean;
  /**
   * The records the app holds for boards of one model: the climber's own and
   * followed boards and, on a spray layout, the wall's own record. Where they are
   * is the evidence a tick off the active board's model is judged on.
   */
  boardRecordsFor?: (boardName: string, layoutId: number) => readonly BoardPlaceRecord[];
  /** The signed-in climber. Only their own board's missing gym means "at no gym". */
  viewerUserId?: string | null;
  /**
   * The uuid of the one physical wall a board model is, or undefined. Only a
   * spray layout is a single wall, and the app's wall registry knows its uuid, so
   * the lookup is injected.
   */
  wallUuidFor?: (boardName: string, layoutId: number) => string | undefined;
};

/**
 * The gym a record places its board at for certain (`null`: at no gym), or
 * `undefined` when it cannot say. A gym uuid always places the board: the server
 * names a public gym to anybody who can open the board. No gym means "at no gym"
 * only to the board's owner, who always sees their own board's place; anybody
 * else may be reading a place its owner hid (`projectBoardLocation`).
 */
function knownGymOf(record: BoardPlaceRecord, viewerUserId: string | null | undefined): string | null | undefined {
  if (typeof record.gymUuid === 'string') {
    return record.gymUuid;
  }
  if (record.gymUuid === null && isOwnBoard(record, viewerUserId)) {
    return null;
  }
  return undefined;
}

function isOwnBoard(record: BoardPlaceRecord, viewerUserId: string | null | undefined): boolean {
  return !!viewerUserId && record.ownerId === viewerUserId;
}

/** Two boards outside any gym may share a garage, so that pair proves nothing. */
function comparePlaces(boardGym: string | null, activeBoardGym: string | null): TickSessionPlace {
  if (boardGym === null && activeBoardGym === null) {
    return 'unknown';
  }
  return boardGym === activeBoardGym ? 'here' : 'elsewhere';
}

/**
 * Where a tick on this board model was climbed, against the session. A board
 * model is board name + layout. On the active board's model or a wall listed at
 * its gym, it is here. Otherwise it leaves only on positive evidence: the active
 * board's place is known, and every record of the model that places it is
 * somewhere else. One record here keeps it. No record keeps it too, because a
 * wall the gym's listing hides from this climber is a wall at this gym.
 *
 * A spray layout is one wall, so each of its records is the wall the climb is
 * on. A catalogue model (Kilter, Tension, MoonBoard) is many boards: a record at
 * this gym says one of them is in this room, but only the climber's own board
 * somewhere else is taken to be the one they climbed on, and only once the gym's
 * listing has loaded without the model.
 */
function tickSessionPlace(
  tickBoard: { boardName: string; layoutId?: number },
  activeBoard: TickContextBoard | null,
  { reachableConfigKeys, listingKnown = false, boardRecordsFor, viewerUserId }: TickBoardContextOptions,
): TickSessionPlace {
  const { boardName, layoutId } = tickBoard;
  if (!activeBoard || layoutId == null) {
    return 'unknown';
  }
  if (configKey({ boardName, layoutId }) === configKey(activeBoard)) {
    return 'here';
  }
  if (isClimbOnReachableBoard({ boardType: boardName, layoutId }, reachableConfigKeys)) {
    return 'here';
  }
  const activeBoardGym = knownGymOf(activeBoard, viewerUserId);
  if (activeBoardGym === undefined) {
    return 'unknown';
  }
  const isOneWall = boardName === 'spray';
  const verdicts = (boardRecordsFor?.(boardName, layoutId) ?? []).flatMap((record) => {
    const boardGym = knownGymOf(record, viewerUserId);
    if (boardGym === undefined) {
      return [];
    }
    const verdict = comparePlaces(boardGym, activeBoardGym);
    const placesTheClimb = isOneWall || (listingKnown && isOwnBoard(record, viewerUserId));
    if (verdict === 'elsewhere' && !placesTheClimb) {
      return [];
    }
    return [verdict];
  });
  if (verdicts.includes('here')) {
    return 'here';
  }
  if (verdicts.length === 0 || verdicts.includes('unknown')) {
    return 'unknown';
  }
  return 'elsewhere';
}

/** A render fallback is not evidence of which physical wall was climbed.
 * Omit size/sets on a mismatch so legacy server resolution cannot guess one.
 * A layout that is one physical wall (spray) still names that wall: its uuid is
 * the capability the server asks for before it accepts a tick on an unlisted
 * wall. `sessionPlace` is `elsewhere` only for a board known to be in another
 * building, whose tick must not land in the session held on this one. */
export function resolveTickBoardContext(
  climb: TickClimbIdentity | undefined,
  formBoard: { boardName: string; layoutId?: number; sizeId?: number; setIds?: string },
  activeBoard: TickContextBoard | null,
  presenceBoardId: number | null,
  options: TickBoardContextOptions = {},
) {
  const boardName = climb?.boardType ?? formBoard.boardName;
  const layoutId = climb?.layoutId ?? formBoard.layoutId;
  const identity = { ...climb, boardType: boardName, layoutId };
  const sessionPlace = tickSessionPlace({ boardName, layoutId }, activeBoard, options);
  const compatible =
    activeBoard &&
    canAttributeTickToBoard(identity, {
      ...activeBoard,
      boardType: activeBoard.boardName,
    });
  if (!compatible) {
    const wallUuid = layoutId != null ? options.wallUuidFor?.(boardName, layoutId) : undefined;
    return { boardName, layoutId, sessionPlace, ...(wallUuid ? { boardUuid: wallUuid } : {}) };
  }
  return {
    boardName,
    layoutId,
    sessionPlace,
    sizeId: activeBoard.sizeId,
    setIds: activeBoard.setIds,
    // A selected wall takes precedence over a shared configuration feed.
    ...(activeBoard.uuid ? { boardUuid: activeBoard.uuid } : {}),
    ...(presenceBoardId != null ? { boardId: presenceBoardId } : {}),
  };
}
