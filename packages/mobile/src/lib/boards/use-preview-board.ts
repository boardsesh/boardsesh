import { useCallback, useMemo } from 'react';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { BoardConfig } from '../../components/play-drawer/play-drawer-types';
import { useGymWallKeys } from '../../providers/queue/use-reachable-board-keys';
import { boardAtClimbAngle, openPreviewAtClimb, previewOnlyLooks, type TappedPreview } from './board-angle-rule';

/** `openPreviewAtClimb` for a tap, asked with the climber's own board and its gym's. */
export function usePreviewOpener(activeBoard: UserBoard | null) {
  const gymWalls = useGymWallKeys(activeBoard);
  return useCallback(
    <ListedClimb extends { uuid: string; angle: number }>(tapped: TappedPreview<ListedClimb>) =>
      openPreviewAtClimb(tapped, activeBoard, gymWalls),
    [activeBoard, gymWalls],
  );
}

/**
 * The board a preview was opened on, as it stands now. A board switch, or this
 * gym's list landing, can let its climbs go up on a wall: from then on the angle
 * it was opened at holds, as for any other preview that can.
 *
 * `reachableBoardKeys` are the gym's other boards, for the player's Put on
 * {board} (rather than Switch to {board}).
 */
export function usePreviewBoard(
  openedOn: BoardConfig | null,
  activeBoard: UserBoard | null,
): { board: BoardConfig | null; reachableBoardKeys: ReadonlySet<string> } {
  const gymWalls = useGymWallKeys(activeBoard);
  const board = useMemo(
    () =>
      openedOn && !previewOnlyLooks(openedOn, activeBoard, gymWalls) ? boardAtClimbAngle(openedOn, null) : openedOn,
    [openedOn, activeBoard, gymWalls],
  );
  return { board, reachableBoardKeys: gymWalls.keys };
}
