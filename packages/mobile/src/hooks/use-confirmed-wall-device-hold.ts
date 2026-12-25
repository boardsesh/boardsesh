import { useContext, useEffect, useMemo, useState } from 'react';
import {
  type BoardPresenceClient,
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

type TimerRequest = {
  client: BoardPresenceClient;
  boardId: number;
  boardUuid: string;
  viewerUserId: string;
};

// The server checks the current writer. Keep its answer local to this take,
// never in the persisted active board or a query cache shared across accounts.
function useTemporaryTimer(request: TimerRequest | null) {
  const [pairing, setPairing] = useState<{ request: TimerRequest; name: string } | null>(null);
  useEffect(() => {
    if (!request) {
      setPairing(null);
      return;
    }
    const { client, boardId, boardUuid } = request;
    let generation = 0;
    const invalidate = () => {
      generation += 1;
      setPairing(null);
    };
    const read = async () => {
      invalidate();
      const attempt = generation;
      try {
        const name = (await client.fetchWallTimerName?.(boardId, boardUuid))?.trim();
        if (name && attempt === generation) {
          setPairing({ request, name });
        }
      } catch {
        // No grant on a failed read or an older server. Try again on reconnect.
      }
    };
    const stopInvalidation = subscribeWsConnectionEnded(invalidate);
    const stopReconnect = client.onReconnect?.(() => void read());
    void read();
    return () => {
      generation += 1;
      stopInvalidation();
      stopReconnect?.();
    };
  }, [request]);
  return pairing?.request === request ? pairing.name : null;
}

// A saved name keeps working for the owner on older servers. Other holders
// need a temporary pairing and the same fresh, independent holder check.
export function useConfirmedWallDeviceHold(): { timerName: string } | null {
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
  const eligible =
    candidate &&
    boardConnection.inAppBoardConnection === 'connectedByMe' &&
    !boardConnection.localConnected &&
    !backgrounded &&
    !offline;
  const savedName = activeBoard?.timerName?.trim();
  const { boardId, boardUuid } = binding;
  const request = useMemo(() => {
    if (!eligible || savedName || !client?.fetchWallTimerName || boardId === null || !boardUuid || !viewerUserId) {
      return null;
    }
    return { client, boardId, boardUuid, viewerUserId };
  }, [eligible, savedName, client, boardId, boardUuid, viewerUserId]);
  const temporaryName = useTemporaryTimer(request);
  const timerName = savedName || temporaryName;
  const { holder, confirmed } = useBoardConnectionHolder({
    boardId,
    boardUuid,
    client,
    enabled: eligible && !!timerName,
    subscribeInvalidation: subscribeWsConnectionEnded,
  });
  if (!eligible || !timerName || !confirmed || holder?.userId !== viewerUserId) {
    return null;
  }
  return { timerName };
}
