import { GraphQLError } from 'graphql';
import { and, eq, isNull, sql } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import {
  getDefaultSizeForLayout,
  getSetsForLayoutAndSize,
  getSizesForLayoutId,
} from '@boardsesh/board-constants/product-sizes';
import { getSizeRank } from '@boardsesh/board-constants/size-comparison';
import type { BoardName } from '@boardsesh/shared-schema';
import { rowsOf, withSerialPlan, type BoardTarget, type SerialPlanDb } from '@boardsesh/db/queries';
import { db } from '../../../../db/client';
import { myBoardsMembershipCondition } from '../../social/my-boards-membership';

/** The boards we pick for a climber who selected none. */
const RECOMMENDABLE_BOARDS = new Set(['kilter', 'tension']);
/** The boards a climber can select. */
const SELECTABLE_BOARDS = new Set([...RECOMMENDABLE_BOARDS, 'moonboard']);

/** Whether every recommendation works on the board type, or only Trending and New. */
export const hasEveryRecommendation = (boardType: string): boolean => SELECTABLE_BOARDS.has(boardType);

function parseSetIds(csv: string | null | undefined): number[] | null {
  if (!csv) {
    return null;
  }
  const ids = csv
    .split(',')
    .map((part) => Number(part.trim()))
    .filter((value) => Number.isInteger(value) && value > 0);
  return ids.length > 0 ? ids : null;
}

/** Rank key: height dominates, width breaks ties (the product's "biggest"). */
const sizeRank = (boardType: string, sizeId: number): number => getSizeRank(boardType as BoardName, sizeId);

/** The user's biggest registered Kilter/Tension board, or null. Precise. */
async function resolveRegisteredTarget(userId: string, executor: SerialPlanDb): Promise<BoardTarget | null> {
  const boards = await executor
    .select({
      boardType: dbSchema.userBoards.boardType,
      layoutId: dbSchema.userBoards.layoutId,
      sizeId: dbSchema.userBoards.sizeId,
      setIds: dbSchema.userBoards.setIds,
      angle: dbSchema.userBoards.angle,
    })
    .from(dbSchema.userBoards)
    .where(and(eq(dbSchema.userBoards.ownerId, userId), isNull(dbSchema.userBoards.deletedAt)))
    // Stable order so ties in size rank resolve deterministically (lowest id).
    .orderBy(dbSchema.userBoards.id);

  const recommendable = boards.filter((board) => RECOMMENDABLE_BOARDS.has(board.boardType));
  if (recommendable.length === 0) {
    return null;
  }

  let best = recommendable[0];
  let bestRank = sizeRank(best.boardType, Number(best.sizeId));
  for (const board of recommendable.slice(1)) {
    const rank = sizeRank(board.boardType, Number(board.sizeId));
    if (rank > bestRank) {
      best = board;
      bestRank = rank;
    }
  }

  return {
    boardType: best.boardType,
    layoutId: Number(best.layoutId),
    sizeId: Number(best.sizeId),
    angle: Number(best.angle),
    setIds: parseSetIds(best.setIds),
  };
}

/**
 * Best-effort board for users with no registered board: board type + angle from
 * their send history, the dominant layout of the climbs they've ticked, and that
 * layout's canonical default size/sets. Approximate — registered boards win.
 */
async function resolveInferredTarget(userId: string, executor: SerialPlanDb): Promise<BoardTarget | null> {
  // Deterministic tie-breakers (board_type / angle / layout_id ASC) so identical
  // activity always resolves to the same inferred board across requests.
  const boardRows = rowsOf<{ board_type: string }>(
    await executor.execute(sql`
      SELECT board_type FROM boardsesh_ticks
      WHERE user_id = ${userId} AND status IN ('flash', 'send') AND board_type IN ('kilter', 'tension')
      GROUP BY board_type ORDER BY COUNT(*) DESC, board_type ASC LIMIT 1
    `),
  );
  const boardType = boardRows[0]?.board_type;
  if (!boardType) {
    return null;
  }

  // Angle and dominant layout are independent given the board type — run together.
  const [angleRows, layoutRows] = await Promise.all([
    executor.execute(sql`
      SELECT angle FROM boardsesh_ticks
      WHERE user_id = ${userId} AND status IN ('flash', 'send') AND board_type = ${boardType}
      GROUP BY angle ORDER BY COUNT(*) DESC, angle ASC LIMIT 1
    `),
    executor.execute(sql`
      SELECT bc.layout_id FROM boardsesh_ticks t
      JOIN board_climbs bc ON bc.board_type = t.board_type AND bc.uuid = t.climb_uuid
      WHERE t.user_id = ${userId} AND t.board_type = ${boardType}
      GROUP BY bc.layout_id ORDER BY COUNT(*) DESC, bc.layout_id ASC LIMIT 1
    `),
  ]);
  const angle = Number(rowsOf<{ angle: number }>(angleRows)[0]?.angle ?? 40);
  const layoutId = Number(rowsOf<{ layout_id: number }>(layoutRows)[0]?.layout_id);
  if (!Number.isInteger(layoutId)) {
    return null;
  }

  const sizeId = getDefaultSizeForLayout(boardType as BoardName, layoutId);
  if (sizeId == null) {
    return null;
  }
  const setIds = getSetsForLayoutAndSize(boardType as BoardName, layoutId, sizeId).map((set) => set.id);

  return { boardType, layoutId, sizeId, angle, setIds: setIds.length > 0 ? setIds : null };
}

/** The board the user selected, when they own it or follow it and can still open it. Null
 * if not, if it is deleted, or if it isn't a type we recommend for. */
async function resolveSelectedBoard(
  userId: string,
  boardUuid: string,
  anyCatalogueBoard: boolean,
  executor: SerialPlanDb,
): Promise<BoardTarget | null> {
  const [board] = await executor
    .select({
      boardType: dbSchema.userBoards.boardType,
      layoutId: dbSchema.userBoards.layoutId,
      sizeId: dbSchema.userBoards.sizeId,
      setIds: dbSchema.userBoards.setIds,
      angle: dbSchema.userBoards.angle,
    })
    .from(dbSchema.userBoards)
    .where(
      and(
        eq(dbSchema.userBoards.uuid, boardUuid),
        await myBoardsMembershipCondition(userId, executor),
        isNull(dbSchema.userBoards.deletedAt),
      ),
    )
    .limit(1);

  if (!board) {
    return null;
  }
  if (anyCatalogueBoard ? board.boardType === 'spray' : !hasEveryRecommendation(board.boardType)) {
    return null;
  }
  return {
    boardType: board.boardType,
    layoutId: Number(board.layoutId),
    sizeId: Number(board.sizeId),
    angle: Number(board.angle),
    setIds: parseSetIds(board.setIds),
  };
}

/** A selected board can be browsed at another size of its layout, and at no other. */
function refuseUnknownSize({ boardType, layoutId, sizeId: ownSizeId }: BoardTarget, sizeId: number): void {
  const isBoardSize =
    sizeId === ownSizeId || getSizesForLayoutId(boardType as BoardName, layoutId).some((size) => size.id === sizeId);
  if (!isBoardSize) {
    throw new GraphQLError('This board does not come in that size', { extensions: { code: 'BAD_USER_INPUT' } });
  }
}

export type BoardTargetOverride = {
  /** The board the user selected. Nothing stands in for it when it can't be used. */
  boardUuid?: string | null;
  /** Override the resolved board's size. For a selected board, only one its layout comes in. */
  sizeId?: number | null;
  /** Override the resolved board's angle. */
  angle?: number | null;
  /** Take a selected board of any type but a spray wall. For lists that every catalogue board can fill. */
  anyCatalogueBoard?: boolean;
};

/**
 * Resolve which board to recommend for: the selected one (boardUuid), or, when
 * none was selected, the biggest registered board → inferred from activity. A
 * selected board that can't be used gives null, never another board's climbs.
 * Size/angle overrides apply on top. Returns null when nothing can be determined — the
 * per-user recommendation cards are then hidden and discovery falls back to the
 * public cohort playlists.
 */
export async function resolveRecommendationBoardTarget(
  userId: string,
  override?: BoardTargetOverride,
  /**
   * An already-guarded transaction to run on. Callers that resolve a target and
   * then immediately count or rank recommendations pass their handle down so the
   * whole fan-out shares one connection with per-gather parallelism off (#4235).
   * Omit it and this opens its own guarded transaction.
   */
  executor?: SerialPlanDb,
): Promise<BoardTarget | null> {
  const resolve = async (tx: SerialPlanDb): Promise<BoardTarget | null> => {
    const base = override?.boardUuid
      ? await resolveSelectedBoard(userId, override.boardUuid, override.anyCatalogueBoard === true, tx)
      : ((await resolveRegisteredTarget(userId, tx)) ?? (await resolveInferredTarget(userId, tx)));
    if (!base) {
      return null;
    }
    if (override?.boardUuid && override.sizeId != null) {
      refuseUnknownSize(base, override.sizeId);
    }

    return {
      ...base,
      sizeId: override?.sizeId ?? base.sizeId,
      angle: override?.angle ?? base.angle,
      // Moon grades a problem for one angle, so only problems set at this one fit.
      ...(base.boardType === 'moonboard' ? { setAngleOnly: true } : {}),
    };
  };

  // The inferred-target path joins boardsesh_ticks against board_climbs for the
  // dominant layout — the hash join that exhausts /dev/shm (#4235). Never hand an
  // open transaction to withSerialPlan: it would open a savepoint just to set a GUC.
  return executor ? resolve(executor) : withSerialPlan(db, resolve);
}
