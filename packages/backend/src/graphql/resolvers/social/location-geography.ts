import { sql } from 'drizzle-orm';
import { db } from '../../../db/client';
import { logger } from '../../../utils/logger';
import { getPostgresErrorCode } from '../../../utils/postgres-errors';

export type LocationGeographyTable = 'user_boards' | 'gyms';

type SyncLocationGeographyArgs = {
  table: LocationGeographyTable;
  id: number;
  latitude: number | null;
  longitude: number | null;
  /** Resolver name, for log correlation. */
  operation: string;
};

/**
 * Populate (or clear) the PostGIS `location` column for a gym or board row.
 *
 * These columns are denormalizations used by proximity search. Each attempt
 * runs in its own transaction, or a savepoint inside a delegated MCP write.
 * Catch outside that boundary so a missing column or PostGIS extension cannot
 * abort the caller's board/gym mutation and receipt. The worst case is a null
 * `location` that a backfill can repair; the row id is logged for that repair.
 *
 * On a migrated PostGIS database this write is a backstop anyway: migration
 * 0127 installs `gyms_set_location` / `user_boards_set_location` BEFORE INSERT
 * OR UPDATE OF latitude, longitude triggers that already derive the geography
 * from the lat/lng columns, so failing this statement is never load-bearing.
 */
export async function syncLocationGeography({
  table,
  id,
  latitude,
  longitude,
  operation,
}: SyncLocationGeographyArgs): Promise<void> {
  const hasCoordinates = latitude != null && longitude != null;

  try {
    await db.transaction(async (transaction) => {
      // The table name is never interpolated — each branch is a hard-coded
      // statement so no caller can steer the SQL.
      if (table === 'gyms') {
        await transaction.execute(
          hasCoordinates
            ? sql`UPDATE gyms SET location = ST_MakePoint(${longitude}, ${latitude})::geography WHERE id = ${id}`
            : sql`UPDATE gyms SET location = NULL WHERE id = ${id}`,
        );
      } else {
        await transaction.execute(
          // Derive from the locked current row rather
          // than resurrecting coordinates captured before a concurrent deletion.
          sql`UPDATE user_boards SET location = CASE
          WHEN deleted_at IS NULL AND latitude IS NOT NULL AND longitude IS NOT NULL
          THEN ST_MakePoint(longitude, latitude)::geography
          ELSE NULL END WHERE id = ${id}`,
        );
      }
    });
  } catch (error) {
    logger.warn('Failed to sync location geography; leaving the column as-is', {
      table,
      id,
      operation,
      code: getPostgresErrorCode(error),
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
