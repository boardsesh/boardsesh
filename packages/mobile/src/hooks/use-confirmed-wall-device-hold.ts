import { useContext } from 'react';
import { BoardPresenceCurrentContext } from '@boardsesh/board-presence-react';
import { useBoardConnectionState } from '../components/ble/use-board-connection-state';
import { useBoardPresenceControls } from '../providers/board-presence-provider';
import { useActiveBoard } from '../lib/graphql/use-active-board';
import { isConfirmedWallDeviceHold } from '../lib/session-timer/driver-rule';
import { useViewerUserId } from './use-viewer-user-id';
import { useAuth } from '../providers/auth-provider';

// Only the gym timer needs this stronger proof of virtual ownership.
export function useConfirmedWallDeviceHold(): boolean {
  const boardConnection = useBoardConnectionState();
  const presence = useContext(BoardPresenceCurrentContext);
  const binding = useBoardPresenceControls();
  const { data: activeBoard, isBoardSelectionCurrent } = useActiveBoard();
  const { isAuthenticated } = useAuth();
  const viewerUserId = useViewerUserId();
  return isConfirmedWallDeviceHold({
    wallDevice: boardConnection.bluetooth?.wallDevice === true,
    wallHeldLocally: boardConnection.wallHeldLocally,
    wallHeldByOtherUser: boardConnection.wallHeldByOtherUser,
    presenceLive: presence?.isLive === true,
    boardMatches:
      binding.boardId !== null &&
      !!binding.boardUuid &&
      binding.boardUuid === activeBoard?.uuid &&
      isBoardSelectionCurrent(),
    holderUserId: presence?.holder?.userId ?? null,
    viewerUserId: isAuthenticated ? viewerUserId : null,
  });
}
