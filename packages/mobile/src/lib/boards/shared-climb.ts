import { canAddClimbToBoard, parseClimbFrameHoldIds } from '@boardsesh/board-config';
import type { Climb, UserBoard } from '@boardsesh/shared-schema';
import type { BoardConfig } from '../../providers/drawer-host-provider';
import { getPlaylistRenderBoardTarget } from '../playlists/playlist-climb-render-board';

export function sharedBoardConfig(board: UserBoard): BoardConfig {
  return {
    boardName: board.boardType,
    layoutId: board.layoutId,
    sizeId: board.sizeId,
    setIds: board.setIds,
    angle: board.angle,
  };
}

// Rendering can fall back to a larger board. A wall action needs positive
// evidence for the physical wall, including each placement and installed set.
export function fitsSharedClimb(climb: Climb, board: BoardConfig): boolean {
  if (climb.boardType !== board.boardName || climb.layoutId !== board.layoutId || (climb.missingHoldCount ?? 0) > 0) {
    return false;
  }
  const target = getPlaylistRenderBoardTarget(board);
  return (
    !!target.holdsData?.length &&
    parseClimbFrameHoldIds(climb.frames).length > 0 &&
    canAddClimbToBoard(climb, target).ok
  );
}

function sortedSets(sets: string) {
  return sets
    .split(',')
    .map((id) => id.trim())
    .sort()
    .join(',');
}

export function sameWall(left: BoardConfig, right: BoardConfig): boolean {
  return (
    left.boardName === right.boardName &&
    left.layoutId === right.layoutId &&
    left.sizeId === right.sizeId &&
    sortedSets(left.setIds) === sortedSets(right.setIds)
  );
}

export type SharedClimbAction = 'show' | 'switch' | 'put';

export function sharedClimbAction(climb: Climb, preview: BoardConfig, active: BoardConfig | null): SharedClimbAction {
  if (!active || !fitsSharedClimb(climb, active)) {
    return 'switch';
  }
  return sameWall(preview, active) && preview.angle === active.angle ? 'put' : 'show';
}
