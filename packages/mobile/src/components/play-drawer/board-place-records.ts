import type { BoardPlaceRecord } from '@boardsesh/play-view';
import type { UserBoard } from '@boardsesh/shared-schema';
import { sprayWallWhereabouts } from '../../lib/spray/spray-wall-registry';

/**
 * The records the app holds for boards of one model, as evidence of where a
 * tick's board is: the climber's own and followed boards of that model and, on
 * a spray layout, the wall's own record from the registry.
 *
 * The climber's boards are `myBoards`' first page only (20, pinned and recently
 * opened first). A board past it is no evidence either way: a home board there
 * keeps the session, and a followed wall at this gym there cannot keep it.
 */
export function boardRecordsOfModel(
  boardName: string,
  layoutId: number,
  climberBoards: readonly UserBoard[],
): BoardPlaceRecord[] {
  const records: BoardPlaceRecord[] = climberBoards.filter(
    (board) => board.boardType === boardName && board.layoutId === layoutId,
  );
  const wallWhereabouts = sprayWallWhereabouts(boardName, layoutId);
  if (wallWhereabouts) {
    records.push(wallWhereabouts);
  }
  return records;
}
