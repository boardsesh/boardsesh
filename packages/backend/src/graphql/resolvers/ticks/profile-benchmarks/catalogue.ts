import { and, eq, isNotNull, ne, not, notExists, sql } from 'drizzle-orm';
import { realBenchmarkCondition, unavailableCatalogClimbCondition } from '@boardsesh/db/queries';
import * as dbSchema from '@boardsesh/db/schema';
import type { BenchmarkListEntry } from '@boardsesh/profile-stats';
import { db } from '../../../../db/client';
import { BoundedTtlCache } from '../../../../utils/bounded-ttl-cache';
import { singleFlight } from '../../../../utils/single-flight';

/**
 * How long one process keeps a board's benchmark list. The lists change when a
 * catalogue sync or import runs (nightly or less often), and a climb a
 * moderator hides leaves both the denominator and the climber's count when the
 * entry is replaced, so the two never disagree while it waits.
 */
export const BENCHMARK_LIST_TTL_MS = 30 * 60 * 1000;

// Every board's list together is about 7,100 entries on the dev database, whose
// Kilter list holds 627 of the roughly 5,000 Verified climbs new-benchmarks.md
// counts: a few MB at most (docs/data/benchmark-completion.md). The bounds only
// guard a pathological list.
const listCache = new BoundedTtlCache<BenchmarkListEntry[]>({ maxEntries: 32, maxBytes: 32 * 1024 * 1024 });

const stats = dbSchema.boardClimbStats;
const climbs = dbSchema.boardClimbs;
const aliases = dbSchema.boardClimbAliases;

/**
 * Every current benchmark of one board: a real mark (`realBenchmarkCondition`,
 * so NaN never counts) on a listed, published, unhidden climb that is not a
 * withdrawn catalogue climb on a board that hides those. Read through the
 * partial `board_climb_stats_real_benchmark_idx` (a few thousand rows a board)
 * and one `board_climbs` primary-key probe per mark.
 *
 * A mark on a climb merged into another (`board_climb_aliases`, a real alias,
 * not the identity rows) is left out: the nightly diff moves the mark to the
 * canonical climb, and every tick on either climb resolves to the canonical
 * one, so the merged copy could never be counted as sent.
 */
async function readBenchmarkList(boardType: string): Promise<BenchmarkListEntry[]> {
  if (boardType === 'spray') {
    return [];
  }
  const rows = await db
    .select({
      climbUuid: stats.climbUuid,
      layoutId: climbs.layoutId,
      angle: stats.angle,
      difficulty: sql<number>`ROUND(${stats.benchmarkDifficulty}::numeric)::int`,
      compatibleSizeIds: climbs.compatibleSizeIds,
      requiredSetIds: climbs.requiredSetIds,
    })
    .from(stats)
    .innerJoin(climbs, and(eq(climbs.uuid, stats.climbUuid), eq(climbs.boardType, stats.boardType)))
    .where(
      and(
        eq(stats.boardType, boardType),
        realBenchmarkCondition(stats.benchmarkDifficulty),
        isNotNull(climbs.layoutId),
        eq(climbs.isListed, true),
        eq(climbs.isDraft, false),
        eq(climbs.isHidden, false),
        not(unavailableCatalogClimbCondition()),
        notExists(
          db
            .select({ one: sql`1` })
            .from(aliases)
            .where(
              and(
                eq(aliases.boardType, stats.boardType),
                eq(aliases.aliasUuid, stats.climbUuid),
                ne(aliases.canonicalUuid, aliases.aliasUuid),
              ),
            ),
        ),
      ),
    );
  return rows.map((row) => ({
    climbUuid: row.climbUuid,
    layoutId: Number(row.layoutId),
    angle: row.angle,
    difficulty: Number(row.difficulty),
    compatibleSizeIds: row.compatibleSizeIds ?? null,
    requiredSetIds: row.requiredSetIds ?? null,
  }));
}

/**
 * One board's list, from this process's cache when it is younger than
 * `BENCHMARK_LIST_TTL_MS`. Concurrent misses share one read, and a failed read
 * is not kept: the next request asks again. The list is the same for every
 * climber, so a request never counts a denominator itself.
 */
export async function loadBenchmarkList(boardType: string): Promise<BenchmarkListEntry[]> {
  const key = `profile-benchmarks:list:${boardType}`;
  const cached = listCache.get(key);
  if (cached) {
    return cached;
  }
  return singleFlight(key, async () => {
    const list = await readBenchmarkList(boardType);
    listCache.set(key, list, BENCHMARK_LIST_TTL_MS);
    return list;
  });
}

/** Every listed board type's list, by board type. */
export async function loadBenchmarkLists(boardTypes: readonly string[]): Promise<Map<string, BenchmarkListEntry[]>> {
  const unique = [...new Set(boardTypes)];
  const lists = await Promise.all(unique.map((boardType) => loadBenchmarkList(boardType)));
  return new Map(unique.map((boardType, index) => [boardType, lists[index]]));
}

/** For tests: drop every cached list so the next request reads the database. */
export function resetBenchmarkListsForTests(): void {
  listCache.clear();
}
