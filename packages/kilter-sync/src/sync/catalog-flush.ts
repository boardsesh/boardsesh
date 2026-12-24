import { and, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { boardClimbAliases, boardClimbHolds, boardClimbs, type NewBoardClimb } from '@boardsesh/db/schema';
import { mergeCatalogCharacteristicsSql, populateDenormalizedColumns } from '@boardsesh/db/queries';
import { CLIMB_CHARACTERISTICS } from '@boardsesh/shared-schema';

type DrizzleDb = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

const KILTER = 'kilter';
const BATCH = 1000;

async function processBatches<T>(rows: T[], fn: (chunk: T[]) => Promise<void>): Promise<void> {
  for (let i = 0; i < rows.length; i += BATCH) {
    await fn(rows.slice(i, i + BATCH));
  }
}

// Derived from the schema (not hand-written) so a column added to or widened on
// board_climb_holds / board_climb_aliases is a compile error at this API
// boundary instead of silent drift — matching how NewBoardClimb is imported.
export type NewHoldRow = typeof boardClimbHolds.$inferInsert;
export type NewAliasRow = typeof boardClimbAliases.$inferInsert;

/**
 * One alias chunk as unnest() arrays, so every chunk shares one statement text
 * (and one pg_stat_statements entry) whatever its size. Drizzle's
 * insert().select(sql) inserts into EVERY board_climb_aliases column in table
 * order, so this SELECT lists them all: board_type, alias_uuid, canonical_uuid,
 * source, first_seen_at, last_seen_at.
 */
function aliasUpsertSelect(rows: NewAliasRow[]): SQL {
  return sql`SELECT incoming.board_type, incoming.alias_uuid, incoming.canonical_uuid, incoming.source, now(), now()
    FROM unnest(
      ${sql.param(rows.map((row) => row.boardType))}::text[],
      ${sql.param(rows.map((row) => row.aliasUuid))}::text[],
      ${sql.param(rows.map((row) => row.canonicalUuid))}::text[],
      ${sql.param(rows.map((row) => row.source))}::text[]
    ) AS incoming(board_type, alias_uuid, canonical_uuid, source)`;
}

/**
 * Flush one Grips layout's new-canonical batch (climbs + holds + aliases +
 * denormalized columns) as a single atomic unit.
 *
 * Prior to #3538 these four steps ran as separate autocommit statement
 * groups. A process kill between the climbs insert and any later step left
 * `board_climbs` rows committed (is_listed=true, hold_fingerprint set) with
 * no `board_climb_holds` rows and NULL `required_set_ids`/`compatible_size_ids`.
 * The next cycle sees a matching fingerprint, so it cannot detect those
 * missing derived rows. Wrapping the whole flush in one transaction makes
 * it all-or-nothing: either every row for this batch lands, or none does and
 * the climb is re-attempted (and re-derived from scratch) on the next cycle.
 *
 * Mirrors the pattern already used by aurora-sync's shared-sync.ts (`db.transaction`
 * passing `tx` into every per-table upsert helper, no cast needed).
 *
 * Scope trade-off: the transaction spans a whole Grips layout, not a
 * `processBatches` chunk (`BATCH` caps each statement, not the transaction). In
 * steady state `newClimbInserts` is ~0 so this costs nothing. On a first bulk
 * ingest or a large decoder-backlog recovery it can hold tens of thousands of
 * `board_climbs` rows (and ~10x that in holds) plus the three
 * `populateDenormalizedColumns` UPDATEs open in one transaction: a bigger
 * snapshot, and a failure near the end retries the whole layout next cycle
 * instead of keeping partial progress. That is the deliberate price of the
 * all-or-nothing guarantee — a partially-flushed layout is unrecoverable
 * (see the UUID short-circuit above), a retried one is not.
 */
export async function flushKilterLayoutBatch(
  db: DrizzleDb,
  newClimbInserts: NewBoardClimb[],
  newHoldRows: NewHoldRow[],
  aliasRows: NewAliasRow[],
): Promise<void> {
  if (newClimbInserts.length === 0 && newHoldRows.length === 0 && aliasRows.length === 0) {
    return;
  }

  await db.transaction(async (tx) => {
    if (newClimbInserts.length > 0) {
      await processBatches(newClimbInserts, async (chunk) => {
        await tx
          .insert(boardClimbs)
          .values(chunk)
          .onConflictDoUpdate({
            target: [boardClimbs.uuid],
            // Never overwrite a user-authored climb on a UUID collision — the
            // catalog sync only owns Kilter-synced rows (user_id IS NULL).
            setWhere: isNull(boardClimbs.userId),
            set: {
              holdFingerprint: sql`COALESCE(${boardClimbs.holdFingerprint}, excluded.hold_fingerprint)`,
              frames: sql`COALESCE(${boardClimbs.frames}, excluded.frames)`,
              // Aurora owns no_match; preserve rules authored in Boardsesh.
              characteristics: mergeCatalogCharacteristicsSql(
                boardClimbs.characteristics,
                sql`excluded.characteristics`,
                [CLIMB_CHARACTERISTICS.NO_MATCH],
              ),
            },
          });
      });
    }
    if (newHoldRows.length > 0) {
      await processBatches(newHoldRows, async (chunk) => {
        await tx.insert(boardClimbHolds).values(chunk).onConflictDoNothing();
      });
    }
    if (aliasRows.length > 0) {
      // One statement cannot update the same alias twice.
      const byAlias = new Map(aliasRows.map((row) => [row.aliasUuid, row]));
      await processBatches([...byAlias.values()], async (chunk) => {
        await tx
          .insert(boardClimbAliases)
          .select(aliasUpsertSelect(chunk))
          .onConflictDoUpdate({
            target: [boardClimbAliases.boardType, boardClimbAliases.aliasUuid],
            set: {
              // A duplicate moves when its holds stop matching the climb it was
              // saved under; staging keeps the saved one until then.
              canonicalUuid: sql`excluded.canonical_uuid`,
              lastSeenAt: sql`now()`,
              source: sql`excluded.source`,
            },
            // The fold path stages every known pure alias again on every run.
            // Rewriting one only moved last_seen_at, so skip it unless the
            // canonical or the source changes (a non-kilter alias is re-claimed as kilter, which
            // is what lets deletion reconciliation remove it) or last_seen_at
            // is a day old. last_seen_at therefore means "confirmed within the
            // last day", not "confirmed this run".
            setWhere: sql`${boardClimbAliases.source} IS DISTINCT FROM excluded.source
              OR ${boardClimbAliases.canonicalUuid} <> excluded.canonical_uuid
              OR ${boardClimbAliases.lastSeenAt} < now() - interval '24 hours'`,
          });
      });
    }
    if (newClimbInserts.length > 0) {
      await populateDenormalizedColumns(
        tx,
        KILTER,
        newClimbInserts.map((climb) => climb.uuid),
      );
    }
  });
}

/**
 * Re-list synced canonicals that the current catalog pull proves are on the
 * wall. The isNull(userId) + is_listed guards belt-and-suspenders the
 * classifier, so a user-authored or already-listed row is never touched.
 * Returns how many canonicals were requested.
 */
export async function relistCanonicals(db: DrizzleDb, canonicalUuids: string[]): Promise<number> {
  await processBatches(canonicalUuids, async (chunk) => {
    await db
      .update(boardClimbs)
      .set({ isListed: true })
      .where(
        and(
          eq(boardClimbs.boardType, KILTER),
          isNull(boardClimbs.userId),
          eq(boardClimbs.isBoardseshAuthored, false),
          sql`${boardClimbs.isDraft} IS NOT TRUE`,
          // IS NOT TRUE, not `= false`: is_listed is nullable and search filters
          // on `is_listed = true`, so a NULL row is just as invisible as a false
          // one. shouldRelistFoldedCanonical classifies NULL as re-listable; a
          // strict `= false` here would silently skip those rows.
          sql`${boardClimbs.isListed} IS NOT TRUE`,
          inArray(boardClimbs.uuid, chunk),
        ),
      );
  });
  return canonicalUuids.length;
}
