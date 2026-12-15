import { CLIMB_CHARACTERISTICS, isMethodCharacteristic } from '@boardsesh/shared-schema/characteristics';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type postgres from 'postgres';
import { blendedQualityAverageSql } from '../queries/climb-stats/quality-blend.js';
import { mergeCatalogCharacteristicsSql } from '../queries/climbs/catalog-characteristics.js';
import { boardClimbAliases, boardClimbHolds, boardClimbStats, boardClimbs } from '../schema/boards/unified.js';
import type { CatalogBatchStaging } from './batch.js';
import type { DailyCatalogResult } from './daily.js';
import { buildExistingCatalogMatchIndex, catalogAliasConflictUpdate } from './catalog-helpers.js';
import type { CatalogImportLogger } from './logger.js';
import { fingerprintFromHolds } from './moonboard-2024-helpers.js';

// =============================================================================
// The catalog importer's database reads and per-board writes
// =============================================================================
// Split from the run orchestration in import.ts so each half reads on its own.
// Everything here runs on the importer's one pinned connection; see run-lock.ts
// for why that matters.
// =============================================================================

export type CatalogDb = PostgresJsDatabase<Record<string, never>>;
export type CatalogTx = Parameters<Parameters<CatalogDb['transaction']>[0]>[0];

// 2000 rows/insert keeps every table under Postgres's 65,535 bind-param limit
// (widest is board_climbs at ~24 cols) while cutting round-trips ~4× vs 500.
const BATCH_SIZE = 2000;

export type ExistingCatalogIndex = {
  index: ReturnType<typeof buildExistingCatalogMatchIndex>;
  climbUuids: Set<string>;
  unlistedClimbUuids: Set<string>;
  canonicalByAlias: Map<string, string>;
};

/**
 * Build the in-memory match index for the non-destructive merge:
 * `${layoutId}|${fingerprint}` → existing climbs with those holds.
 * Existing MoonBoard climbs predate the fingerprint column (only layout 3 has
 * it populated in prod), so we recompute every fingerprint from board_climb_holds.
 * Holds are streamed with a cursor and folded per-climb so memory stays bounded.
 *
 * Also returns every existing MoonBoard climb uuid (listed or not) and the raw
 * alias → canonical map, so the caller can spot a problem whose owned rows have
 * drifted out from under it (`existingClimbUuidsForProblem`) or would be
 * repointed by a merge (`hijackedClimbUuidsForProblem`).
 */
export async function buildExistingIndex(
  client: postgres.Sql,
  db: CatalogDb,
  logger: CatalogImportLogger,
  layoutId?: number,
): Promise<ExistingCatalogIndex> {
  logger.info('   Building match index from existing MoonBoard climbs...');
  const fingerprintByUuid = new Map<string, string>();
  let currentUuid: string | null = null;
  let currentHolds: { holdId: number; holdState: string }[] = [];
  const flush = () => {
    if (currentUuid !== null) {
      fingerprintByUuid.set(currentUuid, fingerprintFromHolds(currentHolds));
    }
  };
  const holdCursor = client<{ climb_uuid: string; hold_id: number; hold_state: string }[]>`
    SELECT climb_uuid, hold_id, hold_state
    FROM board_climb_holds
    WHERE board_type = 'moonboard'
      ${
        layoutId === undefined
          ? client``
          : client`AND climb_uuid IN (
          SELECT uuid FROM board_climbs
          WHERE board_type = 'moonboard' AND user_id IS NULL AND layout_id = ${layoutId}
        )`
      }
    ORDER BY climb_uuid
  `.cursor(50000);
  for await (const rows of holdCursor) {
    for (const row of rows) {
      if (row.climb_uuid !== currentUuid) {
        flush();
        currentUuid = row.climb_uuid;
        currentHolds = [];
      }
      currentHolds.push({ holdId: row.hold_id, holdState: row.hold_state });
    }
  }
  flush();

  // user_id IS NULL fences out Boardsesh-native user climbs, matching the
  // same fence the moonboard_angle_dedup_backfill migration (#3849) applies. Without it, a user climb that
  // happens to share holds with an incoming catalog problem could be adopted
  // as the merge target, after which the catalog import would upsert its
  // stats onto the user's climb and point the problem's aliases at it.
  const climbRows = await db
    .select({
      uuid: boardClimbs.uuid,
      layoutId: boardClimbs.layoutId,
      name: boardClimbs.name,
      isListed: boardClimbs.isListed,
    })
    .from(boardClimbs)
    .where(and(eq(boardClimbs.boardType, 'moonboard'), isNull(boardClimbs.userId)));

  const aliasRows = await db
    .select({ aliasUuid: boardClimbAliases.aliasUuid, canonicalUuid: boardClimbAliases.canonicalUuid })
    .from(boardClimbAliases)
    .where(eq(boardClimbAliases.boardType, 'moonboard'));
  const canonicalByAlias = new Map(aliasRows.map((row) => [row.aliasUuid, row.canonicalUuid]));
  const index = buildExistingCatalogMatchIndex(climbRows, fingerprintByUuid, canonicalByAlias);
  fingerprintByUuid.clear();
  logger.info(`   Indexed ${climbRows.length} existing climbs (${index.size} hold groups)`);
  return {
    index,
    climbUuids: new Set(climbRows.map((row) => row.uuid)),
    unlistedClimbUuids: new Set(climbRows.filter((row) => !row.isListed).map((row) => row.uuid)),
    canonicalByAlias,
  };
}

/**
 * Writes one board's staged rows inside the caller's transaction and returns
 * how many climbs it stopped listing. The caller owns the transaction, the
 * lock check that opens it and the dry-run rollback that closes it.
 */
export async function writeCatalogBoard(
  tx: CatalogTx,
  staging: CatalogBatchStaging,
  written?: DailyCatalogResult['written'],
): Promise<number> {
  const {
    climbs: climbRecords,
    stats: statsRecords,
    holds: holdsRecords,
    aliases: aliasRecords,
    withdrawnClimbUuids,
  } = staging;

  // Climbs — for matched rows the identity columns are already correct, so
  // refresh only the method-derived fields (characteristics/description).
  const characteristics = mergeCatalogCharacteristicsSql(
    boardClimbs.characteristics,
    sql`excluded.characteristics`,
    Object.values(CLIMB_CHARACTERISTICS).filter(isMethodCharacteristic),
  );
  for (let i = 0; i < climbRecords.length; i += BATCH_SIZE) {
    const result = await tx
      .insert(boardClimbs)
      .values(climbRecords.slice(i, i + BATCH_SIZE))
      .onConflictDoUpdate({
        target: boardClimbs.uuid,
        setWhere: and(
          isNull(boardClimbs.userId),
          written
            ? sql`
          (${boardClimbs.characteristics}, ${boardClimbs.description})
          IS DISTINCT FROM (${characteristics}, excluded.description)`
            : undefined,
        ),
        set: { characteristics, description: sql`excluded.description` },
      });
    if (written) {
      written.climbs += result.count;
    }
  }

  // Stats — monotonic merge: take the new grade/benchmark, but never null
  // out an existing grade/quality or shrink the upstream count. The total is
  // rebuilt as upstream + existing Boardsesh, so re-running the import repairs
  // any climb whose count was previously clobbered by a tick recompute without
  // dropping the ticks it has since accrued.
  //
  // The NEW upstream count this upsert resolves to: monotonic GREATEST of the
  // stored and incoming snapshot. Defined ONCE and reused for the count SET,
  // the total, AND the blend weight — a SET expression reads the OLD value of
  // a bare column, so the blend must weight by this NEW resolved count. Single
  // source keeps the three in lockstep if the count policy ever changes.
  const resolvedUpstreamAscensionistCount = sql`greatest(coalesce(excluded.upstream_ascensionist_count, 0), coalesce(${boardClimbStats.upstreamAscensionistCount}, 0))`;
  const blendedQuality = blendedQualityAverageSql({
    upstreamQualityAverage: sql`coalesce(excluded.upstream_quality_average, ${boardClimbStats.upstreamQualityAverage})`,
    upstreamAscensionistCount: resolvedUpstreamAscensionistCount,
    boardseshQualitySum: sql`${boardClimbStats.boardseshQualitySum}`,
    boardseshQualityCount: sql`${boardClimbStats.boardseshQualityCount}`,
  });
  const difficulty = sql`coalesce(excluded.display_difficulty, ${boardClimbStats.displayDifficulty})`;
  const average = sql`coalesce(excluded.difficulty_average, ${boardClimbStats.difficultyAverage})`;
  const total = sql`${resolvedUpstreamAscensionistCount} + coalesce(${boardClimbStats.boardseshAscensionistCount}, 0)`;
  const rating = sql`coalesce(excluded.upstream_quality_average, ${boardClimbStats.upstreamQualityAverage})`;
  for (let i = 0; i < statsRecords.length; i += BATCH_SIZE) {
    const result = await tx
      .insert(boardClimbStats)
      .values(statsRecords.slice(i, i + BATCH_SIZE))
      .onConflictDoUpdate({
        target: [boardClimbStats.boardType, boardClimbStats.climbUuid, boardClimbStats.angle],
        // Compare the values AFTER preserving local counts and votes. Never
        // advance upstream_synced_at just because another angle changed.
        setWhere: written
          ? sql`
          (${boardClimbStats.displayDifficulty}, ${boardClimbStats.benchmarkDifficulty}, ${boardClimbStats.difficultyAverage},
           ${boardClimbStats.upstreamAscensionistCount}, ${boardClimbStats.ascensionistCount},
           ${boardClimbStats.upstreamQualityAverage}, ${boardClimbStats.qualityAverage}, ${boardClimbStats.qualityNormalized})
          IS DISTINCT FROM
          (${difficulty}, excluded.benchmark_difficulty, ${average}, ${resolvedUpstreamAscensionistCount},
           ${total}, ${rating}, ${blendedQuality}, true)`
          : undefined,
        // Existing-side refs must be table-qualified — a bare column name is
        // ambiguous between the target row and `excluded` in ON CONFLICT.
        set: {
          displayDifficulty: difficulty,
          benchmarkDifficulty: sql`excluded.benchmark_difficulty`,
          difficultyAverage: average,
          upstreamAscensionistCount: resolvedUpstreamAscensionistCount,
          ascensionistCount: total,
          // Manufacturer average lands in upstream_quality_average; quality_average
          // is the blend of it and Boardsesh's own votes.
          upstreamQualityAverage: rating,
          qualityAverage: blendedQuality,
          qualityNormalized: sql`true`,
          upstreamSyncedAt: sql`excluded.upstream_synced_at`,
        },
      });
    if (written) {
      written.stats += result.count;
    }
  }

  for (let i = 0; i < holdsRecords.length; i += BATCH_SIZE) {
    const result = await tx
      .insert(boardClimbHolds)
      .values(holdsRecords.slice(i, i + BATCH_SIZE))
      .onConflictDoNothing();
    if (written) {
      written.holds += result.count;
    }
  }

  // Self-aliases so resolveCanonicalClimbUuid always hits, plus id-based
  // aliases (moonboard:{id}:{angle} → canonical) so problem-id lookups from
  // the logbook importer resolve merged/legacy climbs.
  for (let i = 0; i < aliasRecords.length; i += BATCH_SIZE) {
    const update = catalogAliasConflictUpdate();
    const result = await tx
      .insert(boardClimbAliases)
      .values(aliasRecords.slice(i, i + BATCH_SIZE))
      .onConflictDoUpdate({
        target: [boardClimbAliases.boardType, boardClimbAliases.aliasUuid],
        setWhere: written
          ? sql`${boardClimbAliases.canonicalUuid} IS DISTINCT FROM excluded.canonical_uuid
              OR ${boardClimbAliases.source} IS DISTINCT FROM ${update.source}`
          : undefined,
        set: update,
      });
    if (written) {
      written.aliases += result.count;
    }
  }

  // Stop listing climbs whose problem upstream has withdrawn. Rows,
  // holds, aliases, ticks and beta links all stay — the climb just leaves
  // search, matching what the MoonBoard app itself shows.
  //
  // `user_id IS NULL` is the same fence buildExistingIndex applies: a
  // Boardsesh-native climb is never collateral, even if a withdrawn
  // problem's alias chain somehow pointed at one. The IS DISTINCT FROM
  // predicate makes a re-run a no-op instead of rewriting rows that are
  // already unlisted, so the returned count is "what actually changed".
  let unlisted = 0;
  for (let i = 0; i < withdrawnClimbUuids.length; i += BATCH_SIZE) {
    const unlistedRows = await tx
      .update(boardClimbs)
      .set({ isListed: false })
      .where(
        and(
          eq(boardClimbs.boardType, 'moonboard'),
          isNull(boardClimbs.userId),
          inArray(boardClimbs.uuid, withdrawnClimbUuids.slice(i, i + BATCH_SIZE)),
          sql`${boardClimbs.isListed} IS DISTINCT FROM false`,
        ),
      )
      .returning({ uuid: boardClimbs.uuid });
    unlisted += unlistedRows.length;
  }
  return unlisted;
}
