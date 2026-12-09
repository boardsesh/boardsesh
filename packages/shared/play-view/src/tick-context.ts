import { canAttributeTickToBoard, type TickClimbIdentity } from '@boardsesh/board-config';
import { configKey, isClimbOnReachableBoard } from '@boardsesh/queue';

export type TickContextBoard = {
  uuid?: string;
  boardName: string;
  layoutId: number;
  sizeId: number;
  setIds: string;
};

export type TickBoardContextOptions = {
  /**
   * `configKey`s of the other walls at the active board's gym. A tick on one of
   * them was climbed in the room the session is held in. `null` while the gym's
   * roster is not known (loading, offline, refused): a tick only leaves the
   * session when its board is KNOWN to be elsewhere. Left out, the active board
   * has no other walls.
   */
  reachableConfigKeys?: ReadonlySet<string> | null;
  /**
   * The uuid of the one physical wall a board model is, or undefined. Only a
   * spray layout is a single wall, and the app's wall registry knows its uuid, so
   * the lookup is injected.
   */
  wallUuidFor?: (boardName: string, layoutId: number) => string | undefined;
};

/**
 * Whether a tick on this board model was climbed where the session is held: on
 * the active board's model, or on another wall at its gym. A board model is board
 * name + layout. With no active board, no layout or no known gym roster there is
 * nothing to compare against, so the session stays: dropping it is permanent.
 */
function tickJoinsSession(
  tickBoard: { boardName: string; layoutId?: number },
  activeBoard: TickContextBoard | null,
  reachableConfigKeys: ReadonlySet<string> | null | undefined,
): boolean {
  if (!activeBoard || tickBoard.layoutId == null) return true;
  const tickBoardKey = configKey({ boardName: tickBoard.boardName, layoutId: tickBoard.layoutId });
  if (tickBoardKey === configKey(activeBoard)) return true;
  if (reachableConfigKeys === null) return true;
  return isClimbOnReachableBoard({ boardType: tickBoard.boardName, layoutId: tickBoard.layoutId }, reachableConfigKeys);
}

/** A render fallback is not evidence of which physical wall was climbed.
 * Omit size/sets on a mismatch so legacy server resolution cannot guess one.
 * A layout that is one physical wall (spray) still names that wall: its uuid is
 * the capability the server asks for before it accepts a tick on an unlisted
 * wall. `joinsSession` is false for a board in another building, whose tick
 * must not land in the session held on this one. */
export function resolveTickBoardContext(
  climb: TickClimbIdentity | undefined,
  formBoard: { boardName: string; layoutId?: number; sizeId?: number; setIds?: string },
  activeBoard: TickContextBoard | null,
  presenceBoardId: number | null,
  { reachableConfigKeys, wallUuidFor }: TickBoardContextOptions = {},
) {
  const boardName = climb?.boardType ?? formBoard.boardName;
  const layoutId = climb?.layoutId ?? formBoard.layoutId;
  const identity = { ...climb, boardType: boardName, layoutId };
  const joinsSession = tickJoinsSession({ boardName, layoutId }, activeBoard, reachableConfigKeys);
  const compatible =
    activeBoard &&
    canAttributeTickToBoard(identity, {
      ...activeBoard,
      boardType: activeBoard.boardName,
    });
  if (!compatible) {
    const wallUuid = layoutId != null ? wallUuidFor?.(boardName, layoutId) : undefined;
    return { boardName, layoutId, joinsSession, ...(wallUuid ? { boardUuid: wallUuid } : {}) };
  }
  return {
    boardName,
    layoutId,
    joinsSession,
    sizeId: activeBoard.sizeId,
    setIds: activeBoard.setIds,
    // A selected wall takes precedence over a shared configuration feed.
    ...(activeBoard.uuid ? { boardUuid: activeBoard.uuid } : {}),
    ...(presenceBoardId != null ? { boardId: presenceBoardId } : {}),
  };
}
