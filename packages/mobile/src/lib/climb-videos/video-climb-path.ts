import { buildReadableClimbViewPath } from '@boardsesh/play-view/readable-url-utils';
import { getBoardConfigForClimb } from '../playlists/board-details-for-playlist';
import { SPRAY_BOARD_NAME } from '../spray/spray-wall-registry';
import type { ClimbVideo } from '../video-post/climb-video-requests';

/**
 * The app path of the climb a video is of, at the video's angle, on the largest size of its layout: the same
 * readable URL a shared climb has, which the browser app resolves to the climb. Null where the layout alone can't
 * name the board, as on a spray wall or on Woods without a size, so nothing offers to open a different climb.
 */
export function videoClimbPath({
  boardName,
  layoutId,
  angle,
  climbUuid,
  climbName,
}: Pick<ClimbVideo, 'boardName' | 'layoutId' | 'angle' | 'climbUuid' | 'climbName'>): string | null {
  // A spray wall's layout is a wall of its own, and its page needs the wall's slug, which a video doesn't carry.
  if (boardName === SPRAY_BOARD_NAME || layoutId === null || layoutId === undefined || climbUuid === '') {
    return null;
  }
  const board = getBoardConfigForClimb(boardName, layoutId, null);
  if (!board) {
    return null;
  }
  return buildReadableClimbViewPath({
    boardName: board.boardName,
    layoutId: board.layoutId,
    sizeId: board.sizeId,
    setIds: board.setIds.join(','),
    angle,
    climbUuid,
    climbName,
  });
}
