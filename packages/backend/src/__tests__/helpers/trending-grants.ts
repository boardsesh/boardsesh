import { eq, sql } from 'drizzle-orm';
import type { JobDatabase } from '@boardsesh/db/jobs';
import * as dbSchema from '@boardsesh/db/schema';
import type { BackgroundJobContext } from '../../workers/families';
import { refreshClimbTrendingFamily } from '../../workers/families/refresh-climb-trending';

/**
 * Run the trending family on `context.database`, a login with only the batch
 * grants, and return Kilter's run mark. The owner first marks Kilter's counts as
 * just synced, or the job would leave its app counts alone. Rows leave its tables only on some
 * nights, so the two DELETE grants are tried separately. What the job computes
 * is covered in climb-trending.test.ts.
 */
export async function runTrendingUnderBatchGrants(context: BackgroundJobContext, ownerDatabase: JobDatabase) {
  const { database } = context;
  await ownerDatabase
    .update(dbSchema.boardClimbStats)
    .set({ upstreamSyncedAt: sql`now()`, updatedAt: sql`now()` })
    .where(eq(dbSchema.boardClimbStats.boardType, 'kilter'));
  await refreshClimbTrendingFamily.execute(context, {});
  await database.delete(dbSchema.boardClimbTrending).where(sql`false`);
  await database.delete(dbSchema.boardClimbAscentDays).where(sql`false`);
  const [mark] = await database
    .select()
    .from(dbSchema.boardClimbTrendingRuns)
    .where(eq(dbSchema.boardClimbTrendingRuns.boardType, 'kilter'));
  return mark;
}
