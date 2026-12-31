import { and, count, eq, inArray } from 'drizzle-orm';
import { getBoardSizesForLayoutId, setupSizeLabel, toBoardName } from '@boardsesh/board-config';
import { boardClimbs, boardseshTicks as ticks, type HostedBetaRow } from '@boardsesh/db/schema';
import type { ClimbVideoWallSize } from '@boardsesh/shared-schema/generated';
import { db } from '../../../db/client';
import type { ClimbTarget } from '../../../services/hosted-beta/admission';

/** The columns of `board_climbs` that say which walls a climb is for. */
export const climbSetupFields = { layoutId: boardClimbs.layoutId, compatibleSizeIds: boardClimbs.compatibleSizeIds };
export type ClimbSetup = { layoutId: number; compatibleSizeIds: number[] | null };

/** In the order of the catalogue. None for a Spraywall, where the layout is the wall. */
function catalogueSizes(boardType: string, layoutId: number): ClimbVideoWallSize[] {
  const boardName = toBoardName(boardType);
  const sizes = boardName ? getBoardSizesForLayoutId(boardName, layoutId) : [];
  return sizes.map((size) => ({ id: size.id, label: setupSizeLabel(size) }));
}

/** Null for a size that the catalogue doesn't have on this layout. */
export const describeWallSize = (boardType: string, layoutId: number, sizeId: number): ClimbVideoWallSize | null =>
  catalogueSizes(boardType, layoutId).find(({ id }) => id === sizeId) ?? null;

/** What a video says instead of a board. With a board it says nothing: that size could give a hidden board away. */
export function wallSizeOnVideo(
  { boardName, boardId, sizeId }: Pick<HostedBetaRow, 'boardName' | 'boardId' | 'sizeId'>,
  layoutId: number | null,
): ClimbVideoWallSize | null {
  return boardId === null && sizeId !== null && layoutId !== null
    ? describeWallSize(boardName, layoutId, sizeId)
    : null;
}

/**
 * The sizes of the climb's layout that it fits on. None when the layout has only one, because
 * then there is nothing to say. A climb that was never measured fits on all of them.
 */
export function sizesThatFit(boardType: string, { layoutId, compatibleSizeIds }: ClimbSetup): ClimbVideoWallSize[] {
  const sizes = catalogueSizes(boardType, layoutId);
  if (sizes.length < 2) {
    return [];
  }
  return compatibleSizeIds?.length ? sizes.filter(({ id }) => compatibleSizeIds.includes(id)) : sizes;
}

/** The size as it can go on a video of this climb, or null. */
export async function findFittingSize(
  sizeId: number | null,
  { boardName, climbUuid }: ClimbTarget,
): Promise<number | null> {
  if (sizeId === null) {
    return null;
  }
  const [setup] = await db
    .select(climbSetupFields)
    .from(boardClimbs)
    .where(and(eq(boardClimbs.boardType, boardName), eq(boardClimbs.uuid, climbUuid)));
  return setup && sizesThatFit(boardName, setup).some(({ id }) => id === sizeId) ? sizeId : null;
}

type UsedBoard = { id: number; sizeId: number };

/** How many logs the climber has on each of these boards. It reads only `boardsesh_ticks_board_user_idx`. */
async function logsOnBoards(boards: UsedBoard[], userId: string): Promise<Map<number, number>> {
  const boardIds = boards.map(({ id }) => id);
  const counted = await db
    .select({ boardId: ticks.boardId, logs: count() })
    .from(ticks)
    .where(and(inArray(ticks.boardId, boardIds), eq(ticks.userId, userId)))
    .groupBy(ticks.boardId);
  return new Map(counted.flatMap(({ boardId, logs }) => (boardId === null ? [] : [[boardId, logs]])));
}

/**
 * The sizes this climber logs on most, then those of their other boards, then the rest as the
 * catalogue has them. `boards` are theirs, the last used first. Boards of one size need no query.
 */
export async function usedMostFirst(
  sizes: ClimbVideoWallSize[],
  boards: UsedBoard[],
  userId: string,
): Promise<ClimbVideoWallSize[]> {
  const lastUsedFirst = [...new Set(boards.map(({ sizeId }) => sizeId))];
  const logs = lastUsedFirst.length > 1 ? await logsOnBoards(boards, userId) : new Map<number, number>();
  const logsOnSize = new Map<number, number>();
  for (const { id, sizeId } of boards) {
    logsOnSize.set(sizeId, (logsOnSize.get(sizeId) ?? 0) + (logs.get(id) ?? 0));
  }
  const place = ({ id }: ClimbVideoWallSize) => {
    const found = lastUsedFirst.indexOf(id);
    return found === -1 ? lastUsedFirst.length : found;
  };
  return [...sizes].sort(
    (left, right) => (logsOnSize.get(right.id) ?? 0) - (logsOnSize.get(left.id) ?? 0) || place(left) - place(right),
  );
}
