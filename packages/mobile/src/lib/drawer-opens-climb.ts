import type { Climb } from '@boardsesh/shared-schema';
import type { BoardVisibilityConfig } from '@boardsesh/board-config/visibility';
import { boardHidesWithdrawnClimbs } from '@boardsesh/offline-sync/withdrawn-climb';
import { isClimbWithdrawn } from '../db/queries/withdrawn-climb';
import type { BoardConfig } from '../providers/drawer-host-provider';
import { isClimbBoardAvailable } from './boards/climb-render-board';

/**
 * Whether the play drawer opens this climb. `openPlayDrawer` asks it and says nothing when the answer is no, so
 * a page that closes itself first asks before it does. Only a board that hides withdrawn climbs has to look
 * them up on this phone. Every other answer is there at once, so a tap opens the drawer in the same turn.
 */
export function drawerOpensClimb(
  climb: Climb,
  board: BoardConfig | null,
  isBoardVisible: (config: BoardVisibilityConfig) => boolean,
): boolean | Promise<boolean> {
  if (!isClimbBoardAvailable(climb, board, isBoardVisible)) {
    return false;
  }
  if (!boardHidesWithdrawnClimbs(climb.boardType) && !boardHidesWithdrawnClimbs(board?.boardName)) {
    return true;
  }
  return isClimbWithdrawn(climb.uuid).then(
    (isWithdrawn) => !isWithdrawn,
    // A failed local read must not surface a potentially withdrawn cached route.
    () => false,
  );
}
