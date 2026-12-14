import { sql, type SQL } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { executeRows } from '../client/postgres.js';
import { populateMoonBoardRequiredSetIds } from '../queries/climbs/moonboard-set-ids.js';
import type { CatalogImportLogger } from './logger.js';
import { resolveExplicitDatabaseTarget } from './database-url.js';

// =============================================================================
// Backfill required_set_ids on MoonBoard board_climbs
// =============================================================================
// MoonBoard climbs are imported with NULL required_set_ids. This derives the set
// each climb needs from the grid cells its holds occupy (the cell -> set map in
// @boardsesh/board-config) so the search set filter can exclude climbs that use
// holds the user doesn't own (e.g. wooden holds). Idempotent — safe to re-run,
// and intended to run after a MoonBoard catalog import: over every MoonBoard
// climb, or only over the climbs a run inserted (`climbUuids`).
// =============================================================================

export type MoonBoardSetIdBackfillOptions = {
  /**
   * The backfill opens and closes its own single connection. A caller's
   * client is not accepted: Drizzle rewrites a borrowed client's codecs in
   * place, and an open transaction on it would be committed or rolled back.
   */
  /** Must name its host and database (port defaults to 5432); a missing, blank or partial URL is rejected. */
  databaseUrl: string;
  /** Passed to postgres.js as is (the URL's `sslmode` works too). */
  ssl?: postgres.Options<Record<string, never>>['ssl'];
  /** Recompute only these climbs. Omit to recompute every MoonBoard climb. */
  climbUuids?: readonly string[];
  /** Climbs per UPDATE: a positive integer, at most 10,000. Default 5000. */
  batchSize?: number;
  /** Count the eligible climbs and stop. */
  dryRun?: boolean;
  /** Defaults to `console`. */
  logger?: CatalogImportLogger;
};

export type MoonBoardSetIdBackfillResult = {
  /** MoonBoard climbs with holds (non-empty frames) in scope. */
  eligible: number;
  /** Climbs recomputed. 0 on a dry run. */
  processed: number;
  /** Climbs in scope by required_set_ids state after the run; empty on a dry run. */
  breakdown: { state: string; count: number }[];
};

const DEFAULT_BATCH_SIZE = 5000;
// Every uuid in a batch is one bind parameter of the recompute UPDATE, and
// postgres.js refuses a statement with more than 65,535. Scoped counts and the
// breakdown use the same bound.
const MAX_BATCH_SIZE = 10_000;

const ELIGIBLE = sql`board_type = 'moonboard' AND frames IS NOT NULL AND frames != ''`;

function uuidScope(uuids: readonly string[] | undefined): SQL {
  if (uuids === undefined) {
    return sql``;
  }
  return sql`AND uuid = ANY(ARRAY[${sql.join(
    uuids.map((uuid) => sql`${uuid}`),
    sql`, `,
  )}]::text[])`;
}

type BackfillDb = ReturnType<typeof drizzle>;

async function countEligible(db: BackfillDb, uuids?: readonly string[]): Promise<number> {
  const [{ total }] = await executeRows<{ total: string }>(
    db,
    sql`SELECT COUNT(*) AS total FROM board_climbs WHERE ${ELIGIBLE} ${uuidScope(uuids)}`,
  );
  return Number(total);
}

/**
 * Data-quality breakdown. A real climb should map to at least its base sets;
 * an empty array means every hold landed on an uncovered cell (suspicious —
 * worth investigating the art/map), and NULL means the climb was skipped.
 */
async function stateBreakdown(db: BackfillDb, uuids?: readonly string[]): Promise<Map<string, number>> {
  const rows = await executeRows<{ state: string; count: string }>(
    db,
    sql`
      SELECT
        CASE
          WHEN required_set_ids IS NULL THEN 'null'
          WHEN cardinality(required_set_ids) = 0 THEN 'empty (all cells uncovered)'
          ELSE 'populated'
        END AS state,
        COUNT(*) AS count
      FROM board_climbs
      WHERE ${ELIGIBLE} ${uuidScope(uuids)}
      GROUP BY state
      ORDER BY state
    `,
  );
  return new Map(rows.map((row) => [row.state, Number(row.count)]));
}

function chunked<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let start = 0; start < items.length; start += size) {
    chunks.push(items.slice(start, start + size));
  }
  return chunks;
}

/** Every eligible MoonBoard climb, by keyset pagination on uuid. */
async function* allEligibleBatches(db: BackfillDb, batchSize: number): AsyncGenerator<string[]> {
  // The helper recomputes required_set_ids for the given batch, so there is no
  // shrinking predicate — advance the cursor each batch through the whole
  // table in stable order.
  let cursor = '';
  while (true) {
    const batchRows = await executeRows<{ uuid: string }>(
      db,
      sql`
        SELECT uuid
        FROM board_climbs
        WHERE ${ELIGIBLE} AND uuid > ${cursor}
        ORDER BY uuid
        LIMIT ${batchSize}
      `,
    );
    const uuids = batchRows.map((row) => row.uuid);
    if (uuids.length === 0) {
      return;
    }
    yield uuids;
    cursor = uuids[uuids.length - 1];
    if (uuids.length < batchSize) {
      return;
    }
  }
}

export async function backfillMoonBoardRequiredSetIds(
  options: MoonBoardSetIdBackfillOptions,
): Promise<MoonBoardSetIdBackfillResult> {
  const logger = options.logger ?? console;
  const batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;
  // Before anything else: never fall back to the ambient PG* database.
  const { databaseUrl, port } = resolveExplicitDatabaseTarget(options.databaseUrl);
  const client = postgres(databaseUrl, {
    port,
    max: 1,
    ...(options.ssl === undefined ? {} : { ssl: options.ssl }),
  });
  const db = drizzle(client);
  const scopedUuids = options.climbUuids === undefined ? undefined : [...new Set(options.climbUuids)];
  // Counting a scoped run never puts more than MAX_BATCH_SIZE uuids in one statement.
  const scopes = scopedUuids === undefined ? undefined : chunked(scopedUuids, MAX_BATCH_SIZE);

  try {
    let eligible = 0;
    for (const scope of scopes ?? [undefined]) {
      eligible += await countEligible(db, scope);
    }
    logger.info(`MoonBoard climbs eligible for backfill: ${eligible.toLocaleString()}`);

    if (options.dryRun) {
      logger.info('Dry run — no changes will be made.');
      return { eligible, processed: 0, breakdown: [] };
    }
    if (eligible === 0) {
      logger.info('Nothing to do.');
      return { eligible, processed: 0, breakdown: [] };
    }

    // Checked only once there is something to write, so a dry run behaves as
    // the script always has. Zero would LIMIT 0 and report success with every
    // eligible climb left untouched.
    if (!Number.isInteger(batchSize) || batchSize <= 0 || batchSize > MAX_BATCH_SIZE) {
      throw new Error(`batchSize must be an integer from 1 to ${MAX_BATCH_SIZE}, got ${batchSize}`);
    }

    let processed = 0;
    const recompute = async (uuids: string[], climbsInBatch: number) => {
      await populateMoonBoardRequiredSetIds(db, uuids);
      processed += climbsInBatch;
      const pct = eligible > 0 ? ((processed / eligible) * 100).toFixed(1) : '100';
      logger.info(`  ${processed.toLocaleString()} / ${eligible.toLocaleString()} (${pct}%)`);
    };
    if (scopedUuids === undefined) {
      for await (const uuids of allEligibleBatches(db, batchSize)) {
        await recompute(uuids, uuids.length);
      }
    } else {
      for (const scope of chunked(scopedUuids, batchSize)) {
        // populateMoonBoardRequiredSetIds skips holdless and non-MoonBoard
        // uuids itself; count only the eligible ones so progress adds up.
        await recompute(scope, await countEligible(db, scope));
      }
    }

    logger.info('\nVerification:');
    const counts = new Map<string, number>();
    for (const scope of scopes ?? [undefined]) {
      for (const [state, count] of await stateBreakdown(db, scope)) {
        counts.set(state, (counts.get(state) ?? 0) + count);
      }
    }
    const breakdown = [...counts]
      .map(([state, count]) => ({ state, count }))
      .sort((left, right) => left.state.localeCompare(right.state));
    for (const row of breakdown) {
      logger.info(`  ${row.state}: ${row.count.toLocaleString()}`);
    }
    logger.info(`\nDone — ${processed.toLocaleString()} MoonBoard climbs recomputed.`);
    return { eligible, processed, breakdown };
  } finally {
    await client.end();
  }
}
