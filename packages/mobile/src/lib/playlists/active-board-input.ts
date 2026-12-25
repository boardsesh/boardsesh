import type { SmartPlaylistActiveBoardInput } from '@boardsesh/playlists-react';
import type { UserBoard } from '@boardsesh/shared-schema';

/**
 * The active board as a list request sends it. It is in the list's query key, so
 * two screens asking for one list share its cache entry only when both build it here.
 */
export function activeBoardListInput(
  activeBoard: Pick<UserBoard, 'boardType' | 'angle' | 'layoutId' | 'sizeId' | 'setIds'> | null | undefined,
): SmartPlaylistActiveBoardInput | undefined {
  return activeBoard
    ? {
        activeBoardName: activeBoard.boardType,
        activeAngle: activeBoard.angle,
        activeLayoutId: activeBoard.layoutId,
        activeSizeId: activeBoard.sizeId,
        ...(activeBoard.setIds ? { activeSetIds: activeBoard.setIds } : {}),
      }
    : undefined;
}
