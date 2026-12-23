import { and, eq, inArray } from 'drizzle-orm';
import type { JobDatabase } from '../../jobs/types';
import { boardseshTicks } from '../../schema/app/ascents';
import { boardClimbRatings } from '../../schema/boards/unified';
import { climbOpinionReadsEnabled } from '../climb-opinion-rollout';
import { recomputeClimbStatsBulk } from './recompute';

/** A full direct-Aurora import replaces upstream stats. Restore every key
 * with a send or current opinion, even if nobody has sent that angle yet. */
export async function restoreCatalogOpinions(tx: JobDatabase, boardName: string) {
  const sends = tx
    .selectDistinct({
      boardType: boardseshTicks.boardType,
      climbUuid: boardseshTicks.climbUuid,
      angle: boardseshTicks.angle,
    })
    .from(boardseshTicks)
    .where(and(eq(boardseshTicks.boardType, boardName), inArray(boardseshTicks.status, ['flash', 'send'])));
  const current = climbOpinionReadsEnabled();
  const keys = current
    ? await sends.union(
        tx
          .select({
            boardType: boardClimbRatings.boardType,
            climbUuid: boardClimbRatings.climbUuid,
            angle: boardClimbRatings.angle,
          })
          .from(boardClimbRatings)
          .where(eq(boardClimbRatings.boardType, boardName)),
      )
    : await sends;
  await recomputeClimbStatsBulk(tx, keys, current);
  return keys.length;
}
