import { useCallback, useRef } from 'react';
import type { UserBoard } from '@boardsesh/shared-schema';
import { buildSessionBoardPath } from '../lib/boards/session-board-path';
import { useQueueActions, useQueueSessionControls } from './queue-provider';

/**
 * Tells the crew which board they are on now, for `useSwitchBoard`'s `broadcastBoardPath`. Nothing without a session.
 *
 * Peers keep whatever board the session was created on unless told otherwise, so a silent hop leaves the crew
 * lighting an empty wall. The NAMED path, never the positional tuple: the tuple mints every later joiner a private
 * board row.
 *
 * Reads the session through a ref, so the callback keeps one identity and so can `switchBoard`: a handler that lists
 * it as a dependency never holds a stale one.
 */
export function useSessionBoardBroadcast(): (board: UserBoard) => void {
  const { setSessionBoardPath } = useQueueActions();
  const { sessionId } = useQueueSessionControls();
  const sessionIdRef = useRef(sessionId);
  sessionIdRef.current = sessionId;
  return useCallback(
    (board: UserBoard) => {
      if (sessionIdRef.current !== null) {
        void setSessionBoardPath(buildSessionBoardPath(board));
      }
    },
    [setSessionBoardPath],
  );
}
