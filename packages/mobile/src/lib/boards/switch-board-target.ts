// Where the player's switch goes for a climb on another board (#8510).
//
// The wall button's Switch to {board} state names its target from this, and
// the drawer host's switch handler goes where it says. Both must land on the
// same board and name it the same way, so the rule lives here and not inline
// in the drawer host.

import { fitsSharedClimb, sameWall, sharedBoardConfig } from './shared-climb';
import type { Climb, UserBoard } from '@boardsesh/shared-schema';
import type { BoardVisibilityConfig } from '@boardsesh/board-config/visibility';
import type { BoardConfig } from '../../providers/drawer-host-provider';
import { boardLooselyMatches } from './board-matches';
import { formatRenderBoardLabel } from './climb-render-board';
import { findGymBoardForClimb, gymBoardButtonName } from './gym-board-for-climb';

/**
 * - `gym` — another board at the active board's gym draws the climb: a walk.
 * - `owned` — one of the climber's own boards elsewhere draws it.
 * - `picker` — neither: the board picker, so the climber can choose or add one.
 *
 * `name` is what a label says for the target: the gym board's name as Put on
 * {board} says it, the climber's own name for their board, or the climb's board
 * model for the picker.
 */
export type SwitchBoardTarget =
  | { via: 'gym'; board: UserBoard; name: string }
  | { via: 'owned'; board: UserBoard; name: string }
  | { via: 'picker'; name: string };

export type SwitchBoardTargetInput = {
  /** The board the climb on screen is drawn on, or the opener's override. */
  climbBoard: BoardConfig | null | undefined;
  /** The climber's active board. */
  activeBoard: UserBoard | null | undefined;
  /** The boards at the active board's gym. */
  gymBoards: ReadonlyArray<UserBoard> | null | undefined;
  /** The climber's own boards. */
  ownedBoards: ReadonlyArray<UserBoard> | null | undefined;
  /** Whether this build lists the climb's board at all (launch flags). */
  isBoardVisible: (config: BoardVisibilityConfig) => boolean;
  /**
   * A spray wall's name in the climber's language ("Spraywall"), for `name`.
   * Without it a spray wall reads as `formatBoardDisplayName`'s English.
   */
  sprayKindLabel?: string;
  sharedClimb?: Climb;
  sharedBoard?: UserBoard;
};

/** The words `name` needs from the caller's catalogue. */
export type SwitchBoardLabels = Pick<SwitchBoardTargetInput, 'sprayKindLabel'>;

/**
 * Size and hold sets are the same as the active board's. Angle is left out:
 * the switch lands on the board's remembered angle, so the climb's angle can't
 * make a board the climber is already on into somewhere to go.
 */
function isActiveBoardArt(board: UserBoard, activeBoard: UserBoard | null | undefined): boolean {
  if (!activeBoard) {
    return false;
  }
  return (
    board.boardType === activeBoard.boardType &&
    board.layoutId === activeBoard.layoutId &&
    board.sizeId === activeBoard.sizeId &&
    board.setIds === activeBoard.setIds
  );
}

/**
 * Where Switch board goes for `climbBoard`, or null when there is nothing to
 * switch to: no board offered, or a board this build hides.
 *
 * A board at this gym wins over one of the climber's own: it is the one they
 * can walk to. Owned boards match on board name and layout only, so the match
 * can be the board already active (a same-layout climb on a bigger wall).
 * Switching there would change nothing and leave the prompt up, so that case
 * gets the picker instead.
 */
export function resolveSwitchBoardTarget({
  climbBoard,
  activeBoard,
  gymBoards,
  ownedBoards,
  isBoardVisible,
  sprayKindLabel,
  sharedClimb,
  sharedBoard,
}: SwitchBoardTargetInput): SwitchBoardTarget | null {
  if (!climbBoard || !isBoardVisible(climbBoard)) {
    return null;
  }

  if (sharedClimb) {
    const matches = (board: UserBoard) => {
      const config = sharedBoardConfig(board);
      return (
        board.uuid !== activeBoard?.uuid &&
        sameWall(config, climbBoard) &&
        isBoardVisible(config) &&
        fitsSharedClimb(sharedClimb, config)
      );
    };
    // A named link can identify a particular accessible wall. Positional
    // links carry only geometry, never another climber's device identity.
    const linked = sharedBoard && matches(sharedBoard) ? sharedBoard : undefined;
    const gym = linked ? gymBoards?.find((board) => board.uuid === linked.uuid) : gymBoards?.find(matches);
    const destination = linked ?? gym ?? ownedBoards?.find(matches);
    const label = formatRenderBoardLabel(climbBoard, sprayKindLabel);
    if (!destination) {
      return { via: 'picker', name: label };
    }
    return { via: gym ? 'gym' : 'owned', board: destination, name: destination.name.trim() || label };
  }

  const gymBoard = findGymBoardForClimb(climbBoard, activeBoard?.uuid, gymBoards);
  if (gymBoard) {
    return { via: 'gym', board: gymBoard, name: gymBoardButtonName(gymBoard, gymBoards, sprayKindLabel) };
  }

  const climbBoardLabel = formatRenderBoardLabel(climbBoard, sprayKindLabel);
  const ownedBoard = ownedBoards?.find((board) =>
    boardLooselyMatches({ boardName: board.boardType, layoutId: board.layoutId }, climbBoard),
  );
  if (ownedBoard && !isActiveBoardArt(ownedBoard, activeBoard)) {
    return { via: 'owned', board: ownedBoard, name: ownedBoard.name.trim() || climbBoardLabel };
  }
  return { via: 'picker', name: climbBoardLabel };
}
