import { isBoardReadDenied, type BoardPresenceClient } from '@boardsesh/board-presence-react';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { Archive } from './archive';
import { readWallDisplays, wallSnapshot } from './match-wall';

type BackfillTarget = {
  client: BoardPresenceClient;
  boardId: number;
  board: Pick<UserBoard, 'boardId' | 'uuid' | 'boardType' | 'layoutId' | 'angle'>;
};

/**
 * One read of what the wall showed lately, kept in this login's in-memory snapshot. No clip IDs, dates or other
 * camera data are sent. A failure leaves the snapshot as it was, unless the wall refused.
 */
export async function backfillWallHistory(
  login: Pick<Archive, 'current'>,
  { client, boardId, board }: BackfillTarget,
  isCancelled: () => boolean = () => false,
): Promise<void> {
  if (!client.fetchHistoryPage || !login.current()) {
    return;
  }
  const snapshot = wallSnapshot(login);
  try {
    const { entries } = await client.fetchHistoryPage(boardId, { boardUuid: board.uuid, limit: 100 });
    if (isCancelled() || !login.current()) {
      return;
    }
    const now = Date.now();
    snapshot.add(readWallDisplays(board, entries, now), now);
  } catch (error) {
    // An explicit refusal retires the projection. A signal drop keeps it.
    if (!isCancelled() && login.current() && isBoardReadDenied(error)) {
      snapshot.forget(board.uuid);
    }
  }
}
