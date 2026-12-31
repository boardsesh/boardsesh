import type { ClimbSearchInput, UserBoard } from '@boardsesh/shared-schema';
import { isWallUuidParam } from './use-spray-wall-link';

type ActiveBoard = Pick<UserBoard, 'boardType' | 'layoutId' | 'uuid'> | null | undefined;

// The board UUID is also the wall's link. It survives a cold launch even
// when the registry is empty and the stored board has no visibility flags.
// The server still checks the current audience and the UUID/layout pair.
export function activeSprayWallUuid(board: ActiveBoard, layoutId: number): string | undefined {
  return board?.boardType === 'spray' && board.layoutId === layoutId && isWallUuidParam(board.uuid)
    ? board.uuid
    : undefined;
}

/** Add the link only to the query input. Search filters also travel in URLs. */
export function withActiveSprayWall(input: ClimbSearchInput, board: ActiveBoard): ClimbSearchInput {
  if (input.boardName !== 'spray' || input.sprayWallUuid != null) {
    return input;
  }
  const sprayWallUuid = activeSprayWallUuid(board, input.layoutId);
  return sprayWallUuid ? { ...input, sprayWallUuid } : input;
}
