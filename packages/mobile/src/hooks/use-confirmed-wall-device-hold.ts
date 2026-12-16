import { useContext } from 'react';
import {
  BoardPresenceClientContext,
  BoardPresenceCurrentContext,
  useBoardConnectionHolder,
} from '@boardsesh/board-presence-react';
import { useBoardConnectionState } from '../components/ble/use-board-connection-state';
import { useBoardPresenceControls } from '../providers/board-presence-provider';
import { useActiveBoard } from '../lib/graphql/use-active-board';
import { useIsAppBackgrounded } from '../lib/app-visibility';
import { selectEffectiveOffline, useConnectivityField } from '../lib/connectivity/use-connectivity';
import { subscribeWsConnectionEnded } from '../lib/graphql/ws-client-lifecycle';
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
  const client = useContext(BoardPresenceClientContext)?.client ?? null;
  const backgrounded = useIsAppBackgrounded();
  const offline = useConnectivityField(selectEffectiveOffline);
  const candidate = isConfirmedWallDeviceHold({
    wallDevice: boardConnection.bluetooth?.wallDevice === true,
    wallHeldLocally: boardConnection.wallHeldLocally,
    wallHeldByOtherUser: boardConnection.wallHeldByOtherUser,
    presenceLive: presence?.isLive === true,
    boardMatches:
      binding.boardId !== null &&
      !!binding.boardUuid &&
      binding.boardUuid === activeBoard?.uuid &&
      binding.boardUuid === boardConnection.bluetooth?.reportedVirtualBoardUuid &&
      isBoardSelectionCurrent(),
    holderUserId: presence?.holder?.userId ?? null,
    viewerUserId: isAuthenticated ? viewerUserId : null,
  });

  // Presence keeps the previous holder visible during catch-up. Only a
  // paired, local driver needs a fresh read scoped to this take and socket.
  const enabled =
    candidate &&
    !!activeBoard?.timerName?.trim() &&
    boardConnection.inAppBoardConnection === 'connectedByMe' &&
    !boardConnection.localConnected &&
    !backgrounded &&
    !offline;
  const { holder, confirmed } = useBoardConnectionHolder({
    boardId: binding.boardId,
    boardUuid: binding.boardUuid,
    client,
    enabled,
    subscribeInvalidation: subscribeWsConnectionEnded,
  });
  return enabled && confirmed && holder?.userId === viewerUserId;
}
