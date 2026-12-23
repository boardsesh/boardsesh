import { inArray } from 'drizzle-orm';
import { userBoards } from '@boardsesh/db/schema';
import { SETUP_SOURCE_BY_CODE } from '@boardsesh/gym-finder';
import type { BoardSetupSource, UserBoard } from '@boardsesh/shared-schema';
import { db } from '../../../db/client';
import { boardSetupSourceColumns, classifyBoardSetupSource } from '../../../lib/board-setup-source';
import { batchedLookup, type PendingLookups } from '../../../services/batched-lookup';

// The answer depends on the board alone, never on the viewer, so one batch key
// serves every board resolved in the same pass.
const pendingSetupSources: PendingLookups<ReadonlyMap<string, BoardSetupSource>> = new Map();

/** One statement for every board in the batch: the same joins the gym map snapshot runs. */
async function setupSourcesByBoardUuid(boardUuids: string[]): Promise<ReadonlyMap<string, BoardSetupSource>> {
  if (boardUuids.length === 0) {
    return new Map();
  }
  const rows = await db
    .select({ uuid: userBoards.uuid, ...boardSetupSourceColumns() })
    .from(userBoards)
    .where(inArray(userBoards.uuid, boardUuids));
  return new Map(rows.map((row) => [row.uuid, SETUP_SOURCE_BY_CODE[classifyBoardSetupSource(row)]]));
}

/**
 * `UserBoard.setupSource`. Only boards a resolver already let the viewer see
 * reach a field resolver, and the value names a provenance, never a person.
 */
export const userBoardSetupSourceResolvers = {
  setupSource: async (board: Pick<UserBoard, 'uuid'>): Promise<BoardSetupSource | null> => {
    if (!board.uuid) {
      return null;
    }
    const sources = await batchedLookup(pendingSetupSources, 'setup-source', [board.uuid], setupSourcesByBoardUuid);
    return sources.get(board.uuid) ?? null;
  },
};
