// Puts the climber on the board they were found at. Not `useSwitchBoard`: nobody
// tapped a board, so nothing buzzes and nothing is followed.
//
// Nothing gives way to this write. A pick or a session join already on its way
// stops it, and so does one that starts while it is under way. `mayWrite` is asked
// again at the last moment, and once more before the change shows: the finding is
// seconds old by then, and a session or a board link may have started since.

import type { UserBoard } from '@boardsesh/shared-schema';
import { resolveBoardAngle } from '../boards/board-angle-store';
import { getActiveBoardWriteGeneration, hasPendingActiveBoardWrites } from '../graphql/use-active-board';

/** `useSetActiveBoard`'s setter. It puts the old board back when `isStillAllowed` says no half way. */
type WriteBoard = (board: UserBoard, isStillAllowed: () => boolean) => Promise<boolean>;

/** True once the board has changed. */
export async function applyArrivalBoard({
  board,
  mayWrite,
  write,
}: {
  board: UserBoard;
  mayWrite: () => boolean;
  write: WriteBoard;
}): Promise<boolean> {
  if (hasPendingActiveBoardWrites() || !mayWrite()) {
    return false;
  }
  const generation = getActiveBoardWriteGeneration();
  const angle = await resolveBoardAngle(board);
  if (generation !== getActiveBoardWriteGeneration() || !mayWrite()) {
    return false;
  }
  // No await between the check and the write, which claims its turn at once. Whatever comes after it wins.
  return write({ ...board, angle }, mayWrite);
}
