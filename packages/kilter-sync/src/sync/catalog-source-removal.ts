import { and, eq, ne, notExists, sql } from 'drizzle-orm';
import { boardClimbAliases, boardClimbs, kilterCatalogSourceStats } from '@boardsesh/db/schema';

import { canonicalAngleKey, recomputeFromCache, type CatalogSourceStatsResult } from './catalog-source-stats';
import type { CatalogWriteRunner } from './catalog-sync';

type CatalogDatabase = Parameters<Parameters<CatalogWriteRunner>[0]>[0];

const KILTER = 'kilter';
/** Rows per write transaction. */
const WRITE_BATCH = 2000;
const SCAN_PAGE = 5000;
/** Above both, a shortfall looks like a bad response rather than deleted climbs. */
const MISSING_SOURCES_FLOOR = 1000;
const MISSING_SOURCES_SHARE = 0.05;

type SourceKey = { sourceUuid: string; angle: number };
const hasAscents = sql`(${kilterCatalogSourceStats.payload}->>'ascentCount')::bigint > 0`;

/** Take these contributions out of the totals; the caller recomputes them. */
async function zeroContributions(transaction: CatalogDatabase, sources: SourceKey[]): Promise<void> {
  const keys = JSON.stringify(sources.map(({ sourceUuid, angle }) => ({ source_uuid: sourceUuid, angle })));
  await transaction
    .update(kilterCatalogSourceStats)
    .set({
      payload: sql`jsonb_set(${kilterCatalogSourceStats.payload}, '{ascentCount}', '0')`,
      updatedAt: sql`clock_timestamp()`,
    })
    .from(sql`jsonb_to_recordset(${keys}::jsonb) AS gone(source_uuid text, angle integer)`)
    .where(
      and(
        sql`${kilterCatalogSourceStats.sourceUuid} = gone.source_uuid`,
        sql`${kilterCatalogSourceStats.angle} = gone.angle`,
      ),
    );
}

/**
 * Take out duplicates that no longer belong to the climb they counted towards:
 * a deletion at Kilter removes the alias, and nothing else would look at the
 * ascents saved under it. Only the few thousand folded sources are checked.
 */
export async function dropUnlinkedSources(
  db: CatalogDatabase,
  write: CatalogWriteRunner,
): Promise<CatalogSourceStatsResult> {
  const storedCasings = sql`(${kilterCatalogSourceStats.sourceUuid}, upper(${kilterCatalogSourceStats.sourceUuid}))`;
  const unlinked = await db
    .select({
      sourceUuid: kilterCatalogSourceStats.sourceUuid,
      angle: kilterCatalogSourceStats.angle,
      canonicalUuid: kilterCatalogSourceStats.canonicalUuid,
    })
    .from(kilterCatalogSourceStats)
    .where(
      and(
        ne(kilterCatalogSourceStats.sourceUuid, sql`lower(${kilterCatalogSourceStats.canonicalUuid})`),
        hasAscents,
        notExists(
          db
            .select({ uuid: boardClimbAliases.aliasUuid })
            .from(boardClimbAliases)
            .where(
              and(eq(boardClimbAliases.boardType, KILTER), sql`${boardClimbAliases.aliasUuid} IN ${storedCasings}`),
            ),
        ),
        notExists(
          db
            .select({ uuid: boardClimbs.uuid })
            .from(boardClimbs)
            .where(and(eq(boardClimbs.boardType, KILTER), sql`${boardClimbs.uuid} IN ${storedCasings}`)),
        ),
      ),
    );
  const result: CatalogSourceStatsResult = { sent: 0, written: 0 };
  for (let start = 0; start < unlinked.length; start += WRITE_BATCH) {
    const chunk = unlinked.slice(start, start + WRITE_BATCH);
    const outcome = await write(async (transaction) => {
      await zeroContributions(transaction, chunk);
      const affected = new Map(chunk.map((entry) => [canonicalAngleKey(entry.canonicalUuid, entry.angle), entry]));
      return recomputeFromCache(transaction, affected, { policy: 'authoritative', confirmedAt: null });
    });
    result.sent += outcome.sent;
    result.written += outcome.written;
  }
  return result;
}

/**
 * Zero the saved contributions Kilter stopped serving. `readClimbs` are the
 * climbs a full import got back along with their layout's statistics: for any
 * other climb a missing statistic says nothing, because its layout was not read,
 * was unlisted, or answered without statistics. The caller replays all totals
 * afterwards. Too many missing means a short response: nothing is touched and
 * `refused` is set.
 */
export async function zeroMissingSources(
  db: CatalogDatabase,
  write: CatalogWriteRunner,
  answered: { servedKeys: ReadonlySet<string>; readClimbs: ReadonlySet<string> },
): Promise<{ missing: number; counted: number; refused: boolean }> {
  const missing: SourceKey[] = [];
  let counted = 0;
  let cursor: SourceKey | null = null;
  for (;;) {
    const page: SourceKey[] = await db
      .select({ sourceUuid: kilterCatalogSourceStats.sourceUuid, angle: kilterCatalogSourceStats.angle })
      .from(kilterCatalogSourceStats)
      .where(
        and(
          hasAscents,
          cursor
            ? sql`(${kilterCatalogSourceStats.sourceUuid}, ${kilterCatalogSourceStats.angle}) > (${cursor.sourceUuid}, ${cursor.angle}::integer)`
            : undefined,
        ),
      )
      .orderBy(kilterCatalogSourceStats.sourceUuid, kilterCatalogSourceStats.angle)
      .limit(SCAN_PAGE);
    counted += page.length;
    missing.push(
      ...page.filter(
        (row) => answered.readClimbs.has(row.sourceUuid) && !answered.servedKeys.has(`${row.sourceUuid}|${row.angle}`),
      ),
    );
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
    await write((transaction) => zeroContributions(transaction, chunk));
  }
  return { missing: missing.length, counted, refused: false };
}
