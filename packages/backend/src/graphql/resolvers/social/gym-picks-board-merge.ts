import { and, asc, eq, inArray } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import type { DbTransaction } from '../../../db/after-commit';

/**
 * The board merge tool's hand-off (merge-duplicate-boards.ts), done the way it
 * carries the grade comparison collection over: this gym's picks on a merged-away
 * board move to the surviving board, keeping their place in the order. A list
 * the survivor already carries is not doubled. Every other pick row of the
 * merged-away boards goes, since those boards never come back.
 *
 * A survivor can end up with more than 2 picks; staff see them all, and their
 * next save has to come back under the cap.
 */
export async function moveGymPicksToMergedBoard(
  tx: DbTransaction,
  gymId: number,
  mergedBoardIds: number[],
  survivorBoardId: number,
): Promise<void> {
  if (mergedBoardIds.length === 0) {
    return;
  }
  const picks = dbSchema.gymFeaturedPlaylists;
  const rows = await tx
    .select()
    .from(picks)
    .where(and(eq(picks.gymId, gymId), inArray(picks.boardId, [survivorBoardId, ...mergedBoardIds])))
    .orderBy(asc(picks.position))
    .for('update');
  const survivorLists = new Set(
    rows.filter((row) => row.boardId === survivorBoardId).map((row) => row.playlistId.toString()),
  );
  for (const row of rows) {
    if (row.boardId === survivorBoardId || survivorLists.has(row.playlistId.toString())) {
      continue;
    }
    survivorLists.add(row.playlistId.toString());
    await tx
      .update(picks)
      .set({ boardId: survivorBoardId })
      .where(and(eq(picks.gymId, gymId), eq(picks.boardId, row.boardId), eq(picks.playlistId, row.playlistId)));
  }
  await tx.delete(picks).where(inArray(picks.boardId, mergedBoardIds));
}
