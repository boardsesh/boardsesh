import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { boardseshTicks as ticks } from '../../schema/app/ascents';
import {
  boardClimbAliases as aliases,
  boardClimbRatings as opinions,
  type NewBoardClimbRating,
} from '../../schema/boards/unified';
import { resolvedAliasUuid } from '../aliases';
import { climbOpinionWritesEnabled } from '../climb-opinion-rollout';
import { buildClimbOpinionValues, climbOpinionConflict, withdrawClimbOpinionIfNoTicks } from './index';

type ImportDb = Pick<PgDatabase<PgQueryResultHKT, Record<string, unknown>>, 'select' | 'insert'>;
type PreviousKey = { climbUuid: string; angle: number };

/** The caller holds the user's tick lock. Read only accepted provider-owned ticks,
 * excluding quarantined input, unrelated accounts and claimed native history. */
export async function syncImportedTickOpinions(
  tx: ImportDb,
  userId: string,
  boardType: string,
  source: 'aurora_pull' | 'json_import' | 'moonboard_import' | 'moonboard_csv',
  ids: readonly string[],
  vacated: readonly PreviousKey[] = [],
) {
  if (!climbOpinionWritesEnabled()) {
    return [];
  }
  const origin = source === 'moonboard_csv' ? 'moonboard_import' : source;
  const moon = origin === 'moonboard_import';
  const target = moon ? resolvedAliasUuid : aliases.canonicalUuid;
  const changed: { boardType: string; climbUuid: string; angle: number }[] = [];
  for (let start = 0; start < ids.length; start += 500) {
    const rows = await tx
      .select({
        climbUuid: sql<
          string | null
        >`CASE WHEN ${aliases.aliasUuid} IS NULL THEN ${ticks.climbUuid} ELSE ${target} END`,
        angle: ticks.angle,
        status: ticks.status,
        origin: ticks.origin,
        boardId: ticks.boardId,
        sourceTickUuid: ticks.uuid,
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
          // A live pull can adopt the Aurora id of a JSON-imported tick.
          // Keep its stored provenance and exclude claimed native history.
          source === 'aurora_pull' ? inArray(ticks.origin, ['aurora_pull', 'json_import']) : eq(ticks.origin, origin),
          isNull(ticks.kilterDetachedAt),
          inArray(moon ? ticks.uuid : ticks.auroraId, ids.slice(start, start + 500)),
        ),
      )
      .orderBy(asc(ticks.climbedAt), asc(ticks.uuid));
    const batch = new Map<string, NewBoardClimbRating>();
    for (const { quality, difficulty, decidedAt, climbUuid, ...tick } of rows) {
      if (!climbUuid) {
        continue;
      }
      const patch = buildClimbOpinionValues({
        climbUuid,
        ...tick,
        userId,
        boardType,
        decidedAt: new Date(decidedAt * 1000),
        rating: quality ?? undefined,
        // CSV grade identifies the catalogue problem. Connected logbooks
        // have a separate, explicitly personal userGrade.
        difficulty: source === 'moonboard_csv' ? undefined : (difficulty ?? undefined),
      });
      if (!patch.ratingUpdatedAt && !patch.difficultyUpdatedAt) {
        continue;
      }
      const key = JSON.stringify([climbUuid, tick.angle]);
      batch.set(key, { ...batch.get(key), ...patch });
    }
    if (batch.size) {
      changed.push(
        ...(await tx
          .insert(opinions)
          .values([...batch.values()])
          .onConflictDoUpdate(climbOpinionConflict({ providerCorrection: true }))
          .returning({ boardType: opinions.boardType, climbUuid: opinions.climbUuid, angle: opinions.angle })),
      );
    }
  }
  // Re-check old keys only after all writes on this page, including moves
  // into another tick's old angle. Retired UUIDs share a vote and a stats key.
  const seen = new Set<string>();
  for (let start = 0; start < vacated.length; start += 500) {
    const batch = vacated.slice(start, start + 500);
    const linked = await tx
      .select({ alias: aliases.aliasUuid, canonical: target })
      .from(aliases)
      .where(
        and(
          eq(aliases.boardType, boardType),
          inArray(
            aliases.aliasUuid,
            batch.map((key) => key.climbUuid),
          ),
        ),
      );
    const canonical = new Map(linked.map((row) => [row.alias, row.canonical]));
    for (const previous of batch) {
      const targetUuid = canonical.get(previous.climbUuid);
      if (targetUuid === null) {
        continue;
      }
      const climbUuid = targetUuid ?? previous.climbUuid;
      const identity = JSON.stringify([climbUuid, previous.angle]);
      if (seen.has(identity)) {
        continue;
      }
      seen.add(identity);
      const key = { boardType, climbUuid, angle: previous.angle };
      if (await withdrawClimbOpinionIfNoTicks(tx, { ...key, userId })) {
        changed.push(key);
      }
    }
  }
  return changed;
}
