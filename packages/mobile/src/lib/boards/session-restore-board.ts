import { parseBoardPath, toBoardName } from '@boardsesh/board-config';
import { GET_SPRAY_WALL_BY_LAYOUT } from '@boardsesh/graphql/operations/spray-walls';
import type { UserBoard } from '@boardsesh/shared-schema';
import { fetchBoardByUuid } from '../graphql/hooks/fetch-board-by-uuid';
import { getHttpClient } from '../graphql/client';
import { SESSION_STATUS, type SessionStatusQueryResponse } from '../graphql/operations';

export async function readSessionRestoreBoard(sessionId: string) {
  const response = await getHttpClient().request<SessionStatusQueryResponse>(SESSION_STATUS, { sessionId });
  const parsed = response.sessionRestoreBoardPath ? parseBoardPath(response.sessionRestoreBoardPath) : null;
  return {
    status: response.sessionStatus,
    geometryPath: response.sessionRestoreBoardPath,
    board: parsed && toBoardName(parsed.boardName) ? parsed : null,
  };
}

/**
 * A spray layout identifies one physical wall. Ask for the signed-in viewer's
 * current access before fetching the complete board used for session control.
 * A session invite cannot act as a wall capability.
 */
export async function readSessionSprayBoard(layoutId: number, isCurrent: () => boolean): Promise<UserBoard | null> {
  const { sprayWallByLayout: wall } = await getHttpClient().request<{
    sprayWallByLayout: { uuid: string; layoutId: number; board: { uuid: string } } | null;
  }>(GET_SPRAY_WALL_BY_LAYOUT, { layoutId });
  if (!isCurrent() || !wall || wall.layoutId !== layoutId || wall.uuid !== wall.board.uuid) {
    return null;
  }
  const board = await fetchBoardByUuid(wall.uuid);
  if (
    !isCurrent() ||
    !board ||
    board.uuid !== wall.uuid ||
    board.boardType !== 'spray' ||
    board.layoutId !== layoutId
  ) {
    return null;
  }
  return board;
}
