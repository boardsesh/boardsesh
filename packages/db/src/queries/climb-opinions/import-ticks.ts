import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { boardseshTicks as ticks } from '../../schema/app/ascents';
import {
  boardClimbAliases as aliases,
  boardClimbRatings as opinions,
  type NewBoardClimbRating,
} from '../../schema/boards/unified';
import { climbOpinionWritesEnabled } from '../climb-opinion-rollout';
import { buildClimbOpinionValues, climbOpinionConflict } from './index';

type ImportDb = Pick<PgDatabase<PgQueryResultHKT, Record<string, unknown>>, 'select' | 'insert'>;

/** The caller holds the user's tick lock. Read only accepted provider-owned ticks,
 * excluding quarantined input, unrelated accounts and claimed native history. */
export async function syncImportedTickOpinions(
  tx: ImportDb,
  userId: string,
  boardType: string,
  source: 'aurora_pull' | 'json_import' | 'moonboard_import' | 'moonboard_csv',
  ids: readonly string[],
) {
  if (!climbOpinionWritesEnabled()) {
    return [];
  }
  const origin = source === 'moonboard_csv' ? 'moonboard_import' : source;
  const moon = origin === 'moonboard_import';
  const changed: { boardType: string; climbUuid: string; angle: number }[] = [];
  for (let start = 0; start < ids.length; start += 500) {
    const rows = await tx
      .select({
        climbUuid: sql<string>`COALESCE(${aliases.canonicalUuid}, ${ticks.climbUuid})`,
        angle: ticks.angle,
        status: ticks.status,
        boardId: ticks.boardId,
        quality: ticks.quality,
        difficulty: ticks.difficulty,
        // MoonBoard supplies a calendar day. The neutral noon stored on the tick
        // is not evidence that the vote postdates a morning edit on the same day.
        decidedAt:
          sql<number>`EXTRACT(EPOCH FROM ${moon ? sql`date_trunc('day', ${ticks.climbedAt})` : ticks.climbedAt})`.mapWith(
            Number,
          ),
      })
      .from(ticks)
      .leftJoin(aliases, and(eq(aliases.boardType, ticks.boardType), eq(aliases.aliasUuid, ticks.climbUuid)))
      .where(
        and(
          eq(ticks.userId, userId),
          eq(ticks.boardType, boardType),
          eq(ticks.origin, origin),
          isNull(ticks.kilterDetachedAt),
          inArray(moon ? ticks.uuid : ticks.auroraId, ids.slice(start, start + 500)),
        ),
      )
      .orderBy(asc(ticks.climbedAt), asc(ticks.uuid));
    const batch = new Map<string, NewBoardClimbRating>();
    for (const { quality, difficulty, decidedAt, ...tick } of rows) {
      const patch = buildClimbOpinionValues({
        ...tick,
        userId,
        boardType,
        origin,
        decidedAt: new Date(decidedAt * 1000),
        rating: quality ?? undefined,
        // CSV grade identifies the catalogue problem. Connected logbooks
        // have a separate, explicitly personal userGrade.
        difficulty: source === 'moonboard_csv' ? undefined : (difficulty ?? undefined),
      });
      if (!patch.ratingUpdatedAt && !patch.difficultyUpdatedAt) {
        continue;
      }
      const key = JSON.stringify([tick.climbUuid, tick.angle]);
      batch.set(key, { ...batch.get(key), ...patch });
    }
    if (batch.size) {
      changed.push(
        ...(await tx
          .insert(opinions)
          .values([...batch.values()])
          .onConflictDoUpdate(climbOpinionConflict())
          .returning({ boardType: opinions.boardType, climbUuid: opinions.climbUuid, angle: opinions.angle })),
      );
    }
  }
  return changed;
}
