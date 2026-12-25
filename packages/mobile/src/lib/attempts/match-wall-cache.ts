import { useContext, useEffect } from 'react';
import { BoardPresenceClientContext, BoardPresenceFeedContext } from '@boardsesh/board-presence-react';
import { selectOfflineMode, useConnectivityField } from '../connectivity/use-connectivity';
import { useActiveBoard } from '../graphql/use-active-board';
import { isBoundWall, readWallDisplays, wallSnapshot } from './match-wall';
import { useArchive } from './use-archive';

/** Reuse the app's existing subscription. No additional connection or background request. */
export function ReviewWallCache() {
  const archive = useArchive();
  const offlineMode = useConnectivityField(selectOfflineMode);
  const { data: board } = useActiveBoard();
  const binding = useContext(BoardPresenceClientContext);
  const history = useContext(BoardPresenceFeedContext)?.history;
  useEffect(() => {
    if (!archive?.current() || !board || !binding || !isBoundWall(board, binding)) {
      return;
    }
    // The provider retires its client on a denied read and in deliberate offline mode.
    if (!binding.client) {
      if (!offlineMode) {
        wallSnapshot(archive).forget(board.uuid);
      }
      return;
    }
    if (!history?.length) {
      return;
    }
    const now = Date.now();
    wallSnapshot(archive).add(readWallDisplays(board, history, now), now);
  }, [archive, board, binding, history, offlineMode]);
  return null;
}
