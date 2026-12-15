import { and, eq, inArray } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { userDeletedUpstreamTicks, type UpstreamTickSource } from '../../schema/app/deleted-upstream-ticks';

type TickDb = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

/**
 * Call inside the pull transaction after acquiring the user's tick lock.
 * Check each flush independently: a local delete can land between flushes.
 */
export async function selectDeletedUpstreamTickIds(
  tx: TickDb,
  userId: string,
  boardType: string,
  upstreamSource: UpstreamTickSource,
  upstreamIds: string[],
): Promise<Set<string>> {
  const deleted = new Set<string>();
  const batchSize = 500;
  for (let offset = 0; offset < upstreamIds.length; offset += batchSize) {
    const rows = await tx
      .select({ upstreamId: userDeletedUpstreamTicks.upstreamId })
      .from(userDeletedUpstreamTicks)
      .where(
        and(
          eq(userDeletedUpstreamTicks.userId, userId),
          eq(userDeletedUpstreamTicks.boardType, boardType),
          eq(userDeletedUpstreamTicks.upstreamSource, upstreamSource),
          inArray(userDeletedUpstreamTicks.upstreamId, upstreamIds.slice(offset, offset + batchSize)),
        ),
      );
    for (const row of rows) {
      deleted.add(row.upstreamId);
    }
  }
  return deleted;
}
