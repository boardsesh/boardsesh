import { eq, sql } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import type { BackgroundJobContext } from '../../workers/families';
import { refreshClimbTrendingFamily } from '../../workers/families/refresh-climb-trending';

/**
 * Run the trending family on `context.database`, a login with only the batch
 * grants, and return Kilter's run mark. Rows leave its tables only on some
 * nights, so the two DELETE grants are tried separately. What the job computes
 * is covered in climb-trending.test.ts.
 */
export async function runTrendingUnderBatchGrants(context: BackgroundJobContext) {
  const { database } = context;
  await refreshClimbTrendingFamily.execute(context, {});
  await database.delete(dbSchema.boardClimbTrending).where(sql`false`);
  await database.delete(dbSchema.boardClimbAscentDays).where(sql`false`);
  const [mark] = await database
    .select()
    .from(dbSchema.boardClimbTrendingRuns)
    .where(eq(dbSchema.boardClimbTrendingRuns.boardType, 'kilter'));
  return mark;
}
