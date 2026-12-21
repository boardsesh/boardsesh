import { and, eq, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { userLogbookImports } from '../../schema/app/logbook-imports';
import { rowsOf } from '../util/rows';
import { acquireUserTickMutationLock } from './user-tick-mutation-lock';

type FirstImportDb = Pick<PgDatabase<PgQueryResultHKT, Record<string, unknown>>, 'execute' | 'select'>;

/** Handles already known to hold the grants below. A missing grant is asked again next time. */
const writableHandles = new WeakSet<object>();

/**
 * Whether this login may run the stamp below: read and write
 * `user_logbook_imports.first_imported_at`, insert the key, touch `updated_at`.
 * A provider worker can start before the migrator has added the column or its
 * grants (docs/backend/background-workers.md), and a login outside the provider
 * roles may never get them. Either way the sync carries on without the stamp:
 * the catalog lookup cannot fail the caller's transaction the way a refused
 * statement would.
 */
async function canRecordFirstImport(db: FirstImportDb): Promise<boolean> {
  if (writableHandles.has(db)) {
    return true;
  }
  const result = await db.execute(sql`
    SELECT has_column_privilege(a.attrelid, a.attnum, 'SELECT')
      AND has_column_privilege(a.attrelid, a.attnum, 'INSERT')
      AND has_column_privilege(a.attrelid, a.attnum, 'UPDATE')
      AND has_column_privilege(a.attrelid, 'user_id', 'INSERT')
      AND has_column_privilege(a.attrelid, 'board_type', 'INSERT')
      AND has_column_privilege(a.attrelid, 'updated_at', 'UPDATE') AS writable
    FROM pg_attribute a
    WHERE a.attrelid = to_regclass('user_logbook_imports')
      AND a.attname = 'first_imported_at'
      AND NOT a.attisdropped
  `);
  const writable = rowsOf<{ writable: boolean }>(result)[0]?.writable === true;
  if (writable) {
    writableHandles.add(db);
  }
  return writable;
}

/**
 * Freeze when the climber's first imported tick of `boardType` landed, once.
 *
 * Until it is stored, the landing time is read from the ticks themselves:
 * `aurora_synced_at` for an Aurora pull or JSON import (both copy the upstream
 * `created_at`, often years old), `created_at` otherwise. That minimum only
 * moves when a writer rewrites, clears, deletes or relabels an imported row,
 * never when it inserts one (a new row lands now, after every row already
 * there). So every writer that can move an imported row calls this first,
 * inside its tick transaction: the minimum it stores is still the original.
 *
 * Bounded: one primary-key read once the value is stored; before that, one
 * aggregate over the climber's ticks of that brand through
 * `boardsesh_ticks_user_board_idx`, at most once per climber and brand.
 * Idempotent: the upsert writes only where the value is unset, so two writers
 * racing for the first stamp leave the first committed one.
 *
 * Returns the stored time, or null when there is none to read: no imported
 * tick yet, a login without the grants, or a racing writer that stamped first.
 *
 * Raw SQL: drizzle's insert-from-select names every column of the table, and
 * the provider roles hold the INSERT grant on three of them.
 */
export async function recordFirstImportedTick(
  db: FirstImportDb,
  userId: string,
  boardType: string,
): Promise<Date | null> {
  if (!(await canRecordFirstImport(db))) {
    return null;
  }
  const [stored] = await db
    .select({ firstImportedAt: userLogbookImports.firstImportedAt })
    .from(userLogbookImports)
    .where(and(eq(userLogbookImports.userId, userId), eq(userLogbookImports.boardType, boardType)))
    .limit(1);
  if (stored?.firstImportedAt) {
    return stored.firstImportedAt;
  }
  // boardsesh_ticks stores UTC wall time without a zone.
  const stamped = await db.execute(sql`
    INSERT INTO user_logbook_imports (user_id, board_type, first_imported_at)
    SELECT ${userId}, ${boardType}, min(COALESCE(t.aurora_synced_at, t.created_at)) AT TIME ZONE 'UTC'
    FROM boardsesh_ticks t
    WHERE t.user_id = ${userId} AND t.board_type = ${boardType} AND t.origin NOT IN ('native', 'comp')
    HAVING count(*) > 0
    ON CONFLICT (user_id, board_type) DO UPDATE
      SET first_imported_at = excluded.first_imported_at, updated_at = now()
      WHERE user_logbook_imports.first_imported_at IS NULL
    RETURNING extract(epoch FROM first_imported_at) * 1000 AS "firstImportedMs"
  `);
  const [row] = rowsOf<{ firstImportedMs: number | string }>(stamped);
  return row ? new Date(Number(row.firstImportedMs)) : null;
}

/**
 * The user tick lock every logbook writer takes before reading a tick, then
 * `recordFirstImportedTick` for the brand it is about to write. The lock comes
 * first, so the stamp reads the ticks no other locking writer is changing.
 */
export async function lockUserTicksForImport(db: FirstImportDb, userId: string, boardType: string): Promise<void> {
  await acquireUserTickMutationLock(db, userId);
  await recordFirstImportedTick(db, userId, boardType);
}
