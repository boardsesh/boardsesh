import { z } from 'zod';
import { getBoardLayouts } from '@boardsesh/board-config';
import { pickedBand } from '../../services/board-level/level-rules';
import { BoardNameSchema } from './primitives';

export const MyBoardLevelInputSchema = z.object({
  boardType: BoardNameSchema,
  layoutId: z.number().int().positive(),
});

export const PickBoardLevelInputSchema = MyBoardLevelInputSchema.extend({
  minGrade: z.number().int(),
  maxGrade: z.number().int(),
})
  // One row per layout, so only layouts that exist. The catalogue lists no spray wall,
  // and nothing recommends climbs at a level on one.
  .refine(({ boardType, layoutId }) => getBoardLayouts(boardType).some((layout) => layout.id === layoutId), {
    message: 'Unknown board layout',
    path: ['layoutId'],
  })
  .refine(
    ({ boardType, minGrade, maxGrade }) =>
      pickedBand(boardType, { minDifficultyId: minGrade, maxDifficultyId: maxGrade }) !== null,
    { message: 'Pick a lowest and a highest grade this board has', path: ['minGrade'] },
  );
