// React binding for the one wall-driver rule (lib/session-timer/driver-rule.ts).
// Reads crew membership and wall ownership, and hands back a value that only
// changes when the answer does.

import { useContext, useMemo } from 'react';
import { BoardPresenceCurrentContext } from '@boardsesh/board-presence-react';
import { useBoardPresenceControls } from '../providers/board-presence-provider';
import { useActiveBoard } from '../lib/graphql/use-active-board';
import { useViewerUserId } from './use-viewer-user-id';
import { useSetting } from '../settings';
import { useIsCrewSession } from '../providers/queue-provider';
import { useBoardConnectionState } from '../components/ble/use-board-connection-state';
import { deriveSessionTimerDriver, isConfirmedWallDeviceHold, type SessionTimerDriver } from '../lib/session-timer/driver-rule';

export function useSessionTimerDriver(): SessionTimerDriver {
  const isCrewSession = useIsCrewSession();
  const [personal] = useSetting('restTimerPersonal');
  const boardConnection = useBoardConnectionState();
  const { inAppBoardConnection, holderDisplayName } = boardConnection;
  const localConnected = boardConnection.localConnected;
  const presence = useContext(BoardPresenceCurrentContext);
  const binding = useBoardPresenceControls();
  const { data: activeBoard, isBoardSelectionCurrent } = useActiveBoard();
  const viewerUserId = useViewerUserId();
  const confirmedWallDeviceHold = isConfirmedWallDeviceHold({
    wallDevice: boardConnection.bluetooth?.wallDevice === true,
    wallHeldLocally: boardConnection.wallHeldLocally,
    wallHeldByOtherUser: boardConnection.wallHeldByOtherUser,
    presenceLive: presence?.isLive === true,
    boardMatches: binding.boardId !== null && !!binding.boardUuid &&
      binding.boardUuid === activeBoard?.uuid && isBoardSelectionCurrent(),
    holderUserId: presence?.holder?.userId ?? null,
    viewerUserId,
  });

  return useMemo(
    () =>
      deriveSessionTimerDriver({
        isCrewSession,
        personal,
        inAppBoardConnection,
        localBleConnected: localConnected,
        confirmedWallDeviceHold,
        holderDisplayName,
      }),
    [isCrewSession, personal, inAppBoardConnection, localConnected, confirmedWallDeviceHold, holderDisplayName],
  );
}
