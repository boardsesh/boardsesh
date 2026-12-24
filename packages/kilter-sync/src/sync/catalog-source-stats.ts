import { and, eq, gt, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { boardClimbStats, kilterCatalogSourceStats } from '@boardsesh/db/schema';

import type { KilterCatalogStat } from '../api/kilter-rest';
import { catalogStatSourceKey, foldCatalogStat, shouldSkipEmptyCatalogStat, type StatAccum } from './catalog-stat-fold';
import type { CatalogSourceStat, CatalogWriteRunner } from './catalog-sync';
import { upsertKilterStats, type KilterStatsUpsertRow, type KilterUpstreamCountPolicy } from './stats-upsert';

type CatalogDatabase = Parameters<Parameters<CatalogWriteRunner>[0]>[0];

/**
 * `authoritative` may lower a count, so it needs every contribution saved first.
 * `confirmedAt` is the moment Kilter vouched for them; null leaves the freshness
 * stamp alone.
 */
export type CatalogStatsWriteOptions = { policy: KilterUpstreamCountPolicy; confirmedAt: string | null };
export type CatalogSourceStatsResult = { sent: number; written: number };
type CanonicalAngle = { canonicalUuid: string; angle: number };

const KILTER = 'kilter';
/** Rows per write transaction. */
const WRITE_BATCH = 2000;
/** Rows compared with the saved copy per read, outside any transaction. */
const DIFF_BATCH = 5000;
const SCAN_PAGE = 5000;
const RESTAMP_AGE_MS = 24 * 60 * 60_000;
/** Above both, a shortfall looks like a bad response rather than deleted climbs. */
const MISSING_SOURCES_FLOOR = 1000;
const MISSING_SOURCES_SHARE = 0.05;

// Canonical uuids keep their stored casing; only Kilter's source uuids are lowered.
const canonicalAngleKey = (canonicalUuid: string, angle: number): string => `${canonicalUuid}|${angle}`;

const finiteOrNull = (candidate: number | null | undefined): number | null =>
  typeof candidate === 'number' && Number.isFinite(candidate) ? candidate : null;
const textOrNull = (candidate: string | null | undefined): string | null =>
  typeof candidate === 'string' ? candidate : null;

/** Null for a row that identifies nothing or carries an impossible count. */
function normalizeSourceStat({ stat, canonicalUuid }: CatalogSourceStat): CatalogSourceStat | null {
  const ascentCount = stat.ascentCount ?? 0;
  if (!stat.climbUuid || !Number.isSafeInteger(stat.angle) || !Number.isSafeInteger(ascentCount) || ascentCount < 0) {
    return null;
  }
  return {
    canonicalUuid,
    stat: {
      climbUuid: stat.climbUuid.toLowerCase(),
      angle: stat.angle,
      ascentCount,
      currentDifficultyId: finiteOrNull(stat.currentDifficultyId),
      difficultyAverage: finiteOrNull(stat.difficultyAverage),
      qualityAverage: finiteOrNull(stat.qualityAverage),
      faUsername: textOrNull(stat.faUsername),
      faAt: textOrNull(stat.faAt),
    },
  };
}

function sameContribution(left: KilterCatalogStat, right: KilterCatalogStat): boolean {
  return (
    left.ascentCount === right.ascentCount &&
    left.currentDifficultyId === right.currentDifficultyId &&
    left.difficultyAverage === right.difficultyAverage &&
    left.qualityAverage === right.qualityAverage &&
    left.faUsername === right.faUsername &&
    left.faAt === right.faAt
  );
}

/** Sum contributions per (canonical, angle); the canonical's own row always wins the grade. */
export function aggregateCatalogSourceStats(entries: CatalogSourceStat[]): Map<string, StatAccum> {
  const accumulated = new Map<string, StatAccum>();
  // A fixed order, so which duplicate fills a missing grade never changes between runs.
  const ordered = entries
    .map((entry) => ({ entry, sourceKey: catalogStatSourceKey(entry.stat) }))
    .sort((left, right) => (left.sourceKey < right.sourceKey ? -1 : 1));
  for (const { entry } of ordered) {
    foldCatalogStat(accumulated, entry.stat, entry.canonicalUuid);
  }
  return accumulated;
}

function toUpsertRow(accumulated: StatAccum): KilterStatsUpsertRow {
  return {
    climbUuid: accumulated.canonicalUuid,
    angle: accumulated.angle,
    displayDifficulty: accumulated.displayDifficulty,
    difficultyAverage: accumulated.difficultyAverage,
    qualityAverage: accumulated.qualityAverage,
    faUsername: accumulated.faUsername,
    faAt: accumulated.faAt,
    upstreamAscensionistCount: accumulated.kilterCount,
  };
}

function emptyAccum({ canonicalUuid, angle }: CanonicalAngle): StatAccum {
  return {
    canonicalUuid,
    angle,
    kilterCount: 0,
    displayDifficulty: null,
    difficultyAverage: null,
    qualityAverage: null,
    faUsername: null,
    faAt: null,
    hasOwnRowStats: false,
  };
}

/** Rewrite board_climb_stats for these keys from every saved contribution. */
async function recomputeFromCache(
  transaction: CatalogDatabase,
  affected: ReadonlyMap<string, CanonicalAngle>,
  options: CatalogStatsWriteOptions,
): Promise<CatalogSourceStatsResult> {
  if (affected.size === 0) {
    return { sent: 0, written: 0 };
  }
  const canonicalUuids = [...new Set([...affected.values()].map((entry) => entry.canonicalUuid))];
  const cached = await transaction
    .select({ canonicalUuid: kilterCatalogSourceStats.canonicalUuid, stat: kilterCatalogSourceStats.payload })
    .from(kilterCatalogSourceStats)
    .where(inArray(kilterCatalogSourceStats.canonicalUuid, canonicalUuids));
  const accumulated = aggregateCatalogSourceStats(
    cached.filter((entry) => affected.has(canonicalAngleKey(entry.canonicalUuid, entry.stat.angle))),
  );
  for (const [key, entry] of affected) {
    if (!accumulated.has(key)) {
      accumulated.set(key, emptyAccum(entry));
    }
  }
  // An empty row may lower an existing count to zero, but must not create a row
  // for an angle nobody has climbed.
  const existingKeys = new Set<string>();
  if ([...accumulated.values()].some(shouldSkipEmptyCatalogStat)) {
    const existing = await transaction
      .select({ canonicalUuid: boardClimbStats.climbUuid, angle: boardClimbStats.angle })
      .from(boardClimbStats)
      .where(and(eq(boardClimbStats.boardType, KILTER), inArray(boardClimbStats.climbUuid, canonicalUuids)));
    for (const entry of existing) {
      existingKeys.add(canonicalAngleKey(entry.canonicalUuid, entry.angle));
    }
  }
  const rows = [...accumulated]
    .filter(([key, entry]) => !shouldSkipEmptyCatalogStat(entry) || existingKeys.has(key))
    .map(([, entry]) => toUpsertRow(entry));
  if (rows.length === 0) {
    return { sent: 0, written: 0 };
  }
  const written = await upsertKilterStats(transaction, rows, {
    policy: options.policy,
    syncedAt: options.confirmedAt,
  });
  return { sent: rows.length, written };
}

/** Keys of the incoming empty rows that would correct a count we still show. */
async function emptyRowsWorthKeeping(transaction: CatalogDatabase, entries: CatalogSourceStat[]): Promise<Set<string>> {
  if (entries.length === 0) {
    return new Set();
  }
  const counted = await transaction
    .select({ canonicalUuid: boardClimbStats.climbUuid, angle: boardClimbStats.angle })
    .from(boardClimbStats)
    .where(
      and(
        eq(boardClimbStats.boardType, KILTER),
        gt(boardClimbStats.upstreamAscensionistCount, 0),
        inArray(boardClimbStats.climbUuid, [...new Set(entries.map((entry) => entry.canonicalUuid))]),
      ),
    );
  return new Set(counted.map((entry) => canonicalAngleKey(entry.canonicalUuid, entry.angle)));
}

type SourceStatsDiff = {
  /** New or changed contributions, without the empty ones that would add nothing. */
  writes: CatalogSourceStat[];
  /** source uuid → the climb it counts towards now, where that differs from the saved one. */
  moved: Map<string, string>;
  /** Keys a moved source leaves, and the ones it arrives at. */
  vacated: Map<string, CanonicalAngle>;
  affected: Map<string, CanonicalAngle>;
};

async function diffSourceStats(database: CatalogDatabase, entries: CatalogSourceStat[]): Promise<SourceStatsDiff> {
  const diff: SourceStatsDiff = { writes: [], moved: new Map(), vacated: new Map(), affected: new Map() };
  const incoming = new Map<string, CatalogSourceStat>();
  for (const entry of entries) {
    const normalized = normalizeSourceStat(entry);
    if (normalized) {
      incoming.set(catalogStatSourceKey(normalized.stat), normalized);
    }
  }
  if (incoming.size === 0) {
    return diff;
  }
  const canonicalBySource = new Map([...incoming.values()].map((entry) => [entry.stat.climbUuid, entry.canonicalUuid]));
  const saved = await database
    .select({
      sourceUuid: kilterCatalogSourceStats.sourceUuid,
      angle: kilterCatalogSourceStats.angle,
      canonicalUuid: kilterCatalogSourceStats.canonicalUuid,
      stat: kilterCatalogSourceStats.payload,
    })
    .from(kilterCatalogSourceStats)
    .where(inArray(kilterCatalogSourceStats.sourceUuid, [...canonicalBySource.keys()]));
  const savedStats = new Map(saved.map((row) => [catalogStatSourceKey(row.stat), row.stat]));

  // A source that now counts towards another climb moves with all its angles,
  // including any this batch does not mention.
  for (const row of saved) {
    const canonicalUuid = canonicalBySource.get(row.sourceUuid);
    if (canonicalUuid !== undefined && canonicalUuid !== row.canonicalUuid) {
      diff.moved.set(row.sourceUuid, canonicalUuid);
      diff.vacated.set(canonicalAngleKey(row.canonicalUuid, row.angle), row);
      diff.affected.set(canonicalAngleKey(canonicalUuid, row.angle), { canonicalUuid, angle: row.angle });
    }
  }

  const newEmpties: CatalogSourceStat[] = [];
  for (const [sourceKey, entry] of incoming) {
    const previous = savedStats.get(sourceKey);
    if (previous && sameContribution(previous, entry.stat)) {
      continue;
    }
    const isEmpty = [...aggregateCatalogSourceStats([entry]).values()].every(shouldSkipEmptyCatalogStat);
    (isEmpty && !previous ? newEmpties : diff.writes).push(entry);
  }
  // Kilter reports every angle a layout supports. Saving the ones nobody has
  // climbed would multiply the table for nothing.
  const countedKeys = await emptyRowsWorthKeeping(database, newEmpties);
  diff.writes.push(
    ...newEmpties.filter((entry) => countedKeys.has(canonicalAngleKey(entry.canonicalUuid, entry.stat.angle))),
  );
  for (const { canonicalUuid, stat } of diff.writes) {
    diff.affected.set(canonicalAngleKey(canonicalUuid, stat.angle), { canonicalUuid, angle: stat.angle });
  }
  return diff;
}

/**
 * Save what Kilter climbs contribute and update the climbs they count towards.
 * Runs inside the lease transaction: the saved rows and the totals derived from
 * them must commit together.
 */
export async function applyCatalogSourceStats(
  transaction: CatalogDatabase,
  entries: CatalogSourceStat[],
  options: CatalogStatsWriteOptions,
): Promise<CatalogSourceStatsResult> {
  const { writes, moved, vacated, affected } = await diffSourceStats(transaction, entries);
  for (const [sourceUuid, canonicalUuid] of moved) {
    await transaction
      .update(kilterCatalogSourceStats)
      .set({ canonicalUuid, updatedAt: sql`clock_timestamp()` })
      .where(eq(kilterCatalogSourceStats.sourceUuid, sourceUuid));
  }
  if (writes.length > 0) {
    await transaction
      .insert(kilterCatalogSourceStats)
      .values(
        writes.map((entry) => ({
          sourceUuid: entry.stat.climbUuid,
          angle: entry.stat.angle,
          canonicalUuid: entry.canonicalUuid,
          payload: entry.stat,
        })),
      )
      .onConflictDoUpdate({
        target: [kilterCatalogSourceStats.sourceUuid, kilterCatalogSourceStats.angle],
        set: {
          canonicalUuid: sql`excluded.canonical_uuid`,
          payload: sql`excluded.payload`,
          updatedAt: sql`clock_timestamp()`,
        },
      });
  }
  const applied = await recomputeFromCache(transaction, affected, options);
  // Raise-only would leave the old climb with the count that just moved away, and
  // no later run looks at a climb without contributions.
  const lowered = await recomputeFromCache(transaction, vacated, { policy: 'authoritative', confirmedAt: null });
  return { sent: applied.sent + lowered.sent, written: applied.written + lowered.written };
}

/**
 * {@link applyCatalogSourceStats} for any number of rows. Unchanged rows are
 * dropped by plain reads first, so an import that finds nothing new opens no
 * write transaction at all.
 */
export async function saveCatalogSourceStats(
  db: CatalogDatabase,
  write: CatalogWriteRunner,
  entries: CatalogSourceStat[],
  options: CatalogStatsWriteOptions,
): Promise<CatalogSourceStatsResult> {
  const pending: CatalogSourceStat[] = [];
  for (let start = 0; start < entries.length; start += DIFF_BATCH) {
    const chunk = entries.slice(start, start + DIFF_BATCH);
    const { writes, moved } = await diffSourceStats(db, chunk);
    pending.push(...writes);
    if (moved.size > 0) {
      pending.push(...chunk.filter((entry) => moved.has(entry.stat.climbUuid.toLowerCase())));
    }
  }
  const result: CatalogSourceStatsResult = { sent: 0, written: 0 };
  for (let start = 0; start < pending.length; start += WRITE_BATCH) {
    const batch = pending.slice(start, start + WRITE_BATCH);
    const outcome = await write((transaction) => applyCatalogSourceStats(transaction, batch, options));
    result.sent += outcome.sent;
    result.written += outcome.written;
  }
  return result;
}

async function recomputeCanonicals(
  write: CatalogWriteRunner,
  canonicalUuids: string[],
  confirmedAt: string,
): Promise<CatalogSourceStatsResult> {
  const result: CatalogSourceStatsResult = { sent: 0, written: 0 };
  for (let start = 0; start < canonicalUuids.length; start += WRITE_BATCH) {
    const chunk = canonicalUuids.slice(start, start + WRITE_BATCH);
    const outcome = await write(async (transaction) => {
      const keys = await transaction
        .select({ canonicalUuid: kilterCatalogSourceStats.canonicalUuid, angle: kilterCatalogSourceStats.angle })
        .from(kilterCatalogSourceStats)
        .where(inArray(kilterCatalogSourceStats.canonicalUuid, chunk));
      const affected = new Map(keys.map((entry) => [canonicalAngleKey(entry.canonicalUuid, entry.angle), entry]));
      return recomputeFromCache(transaction, affected, { policy: 'authoritative', confirmedAt });
    });
    result.sent += outcome.sent;
    result.written += outcome.written;
  }
  return result;
}

/** End of a full import: every climb's total from the saved contributions, lowering where needed. */
export async function replayAllCatalogStats(
  db: CatalogDatabase,
  write: CatalogWriteRunner,
  confirmedAt: string,
): Promise<CatalogSourceStatsResult> {
  const canonicals = await db
    .selectDistinct({ canonicalUuid: kilterCatalogSourceStats.canonicalUuid })
    .from(kilterCatalogSourceStats);
  return recomputeCanonicals(
    write,
    canonicals.map((entry) => entry.canonicalUuid),
    confirmedAt,
  );
}

/**
 * Move the freshness stamp on climbs with Boardsesh ascents that Kilter has not
 * changed for a day. The tick recompute compares against it (stats-upsert.ts).
 */
export async function restampUnchangedStats(
  db: CatalogDatabase,
  write: CatalogWriteRunner,
  confirmedAt: string,
): Promise<CatalogSourceStatsResult> {
  const staleBefore = new Date(Date.parse(confirmedAt) - RESTAMP_AGE_MS).toISOString();
  const canonicals = await db
    .selectDistinct({ canonicalUuid: boardClimbStats.climbUuid })
    .from(boardClimbStats)
    .where(
      and(
        eq(boardClimbStats.boardType, KILTER),
        gt(boardClimbStats.boardseshAscensionistCount, 0),
        or(isNull(boardClimbStats.upstreamSyncedAt), lt(boardClimbStats.upstreamSyncedAt, staleBefore)),
      ),
    );
  return recomputeCanonicals(
    write,
    canonicals.map((entry) => entry.canonicalUuid),
    confirmedAt,
  );
}

/**
 * Zero the saved contributions Kilter no longer serves, given every key a full
 * import saw. The caller replays all totals afterwards. Too many missing means a
 * short response: nothing is touched and `refused` is set.
 */
export async function zeroMissingSources(
  db: CatalogDatabase,
  write: CatalogWriteRunner,
  servedKeys: ReadonlySet<string>,
): Promise<{ missing: number; counted: number; refused: boolean }> {
  const missing: Array<{ sourceUuid: string; angle: number }> = [];
  let counted = 0;
  let cursor: { sourceUuid: string; angle: number } | null = null;
  for (;;) {
    const page: Array<{ sourceUuid: string; angle: number }> = await db
      .select({ sourceUuid: kilterCatalogSourceStats.sourceUuid, angle: kilterCatalogSourceStats.angle })
      .from(kilterCatalogSourceStats)
      .where(
        and(
          sql`(${kilterCatalogSourceStats.payload}->>'ascentCount')::bigint > 0`,
          cursor
            ? sql`(${kilterCatalogSourceStats.sourceUuid}, ${kilterCatalogSourceStats.angle}) > (${cursor.sourceUuid}, ${cursor.angle}::integer)`
            : undefined,
        ),
      )
      .orderBy(kilterCatalogSourceStats.sourceUuid, kilterCatalogSourceStats.angle)
      .limit(SCAN_PAGE);
    counted += page.length;
    missing.push(...page.filter((row) => !servedKeys.has(`${row.sourceUuid}|${row.angle}`)));
    cursor = page.at(-1) ?? null;
    if (page.length < SCAN_PAGE) {
      break;
    }
  }
  if (missing.length > Math.max(MISSING_SOURCES_FLOOR, counted * MISSING_SOURCES_SHARE)) {
    return { missing: missing.length, counted, refused: true };
  }
  for (let start = 0; start < missing.length; start += WRITE_BATCH) {
    const chunk = missing.slice(start, start + WRITE_BATCH);
    await write(async (transaction) => {
      await transaction
        .update(kilterCatalogSourceStats)
        .set({
          payload: sql`jsonb_set(${kilterCatalogSourceStats.payload}, '{ascentCount}', '0')`,
          updatedAt: sql`clock_timestamp()`,
        })
        .where(
          or(
            ...chunk.map((row) =>
              and(
                eq(kilterCatalogSourceStats.sourceUuid, row.sourceUuid),
                eq(kilterCatalogSourceStats.angle, row.angle),
              ),
            ),
          ),
        );
    });
  }
  return { missing: missing.length, counted, refused: false };
}
