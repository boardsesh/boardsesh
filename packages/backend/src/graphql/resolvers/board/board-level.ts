import type { ConnectionContext } from '@boardsesh/shared-schema';
import type {
  BoardLevel,
  MutationClearBoardLevelArgs,
  PickBoardLevelInput,
  QueryMyBoardLevelArgs,
} from '@boardsesh/shared-schema/generated';
import { withSerialPlan } from '@boardsesh/db/queries';
import { db } from '../../../db/client';
import { clearPickedLevel, levelForBoard, savePickedLevel } from '../../../services/board-level/level-for-board';
import type { LevelBoard } from '../../../services/board-level/level-rules';
import { MyBoardLevelInputSchema, PickBoardLevelInputSchema } from '../../../validation/schemas';
import { applyRateLimit, requireAuthenticated, validateInput } from '../shared/helpers';

/** The caller's own level, as the API names it. No resolver here takes a user id. */
async function readLevel(userId: string, board: LevelBoard): Promise<BoardLevel | null> {
  const level = await withSerialPlan(db, (tx) => levelForBoard(userId, board, tx));
  return (
    level && {
      ...board,
      minGrade: level.minDifficultyId,
      maxGrade: level.maxDifficultyId,
      source: level.source,
      bestGrade: level.bestDifficultyId,
    }
  );
}

export const boardLevelQueries = {
  myBoardLevel: async (_: unknown, args: QueryMyBoardLevelArgs, ctx: ConnectionContext): Promise<BoardLevel | null> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 60, 'myBoardLevel');
    return readLevel(ctx.userId!, validateInput(MyBoardLevelInputSchema, args, 'args'));
  },
};

export const boardLevelMutations = {
  pickBoardLevel: async (
    _: unknown,
    { input }: { input: PickBoardLevelInput },
    ctx: ConnectionContext,
  ): Promise<BoardLevel | null> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 60, 'pickBoardLevel');
    const { boardType, layoutId, minGrade, maxGrade } = validateInput(PickBoardLevelInputSchema, input, 'input');
    const board = { boardType, layoutId };
    await savePickedLevel(ctx.userId!, board, { minDifficultyId: minGrade, maxDifficultyId: maxGrade }, db);
    return readLevel(ctx.userId!, board);
  },

  clearBoardLevel: async (
    _: unknown,
    args: MutationClearBoardLevelArgs,
    ctx: ConnectionContext,
  ): Promise<BoardLevel | null> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 60, 'clearBoardLevel');
    const board = validateInput(MyBoardLevelInputSchema, args, 'args');
    await clearPickedLevel(ctx.userId!, board, db);
    return readLevel(ctx.userId!, board);
  },
};
