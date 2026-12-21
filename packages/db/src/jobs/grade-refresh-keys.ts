import { sql } from 'drizzle-orm';
import { nightlyGradeOwnership } from '../queries/grade-model/ownership';
import { rowsOf } from '../queries/util/rows';
import type { JobDatabase } from './types';

const REFRESH_KEY_BATCH = 5000;

export async function createRefreshKeyTable(db: JobDatabase): Promise<void> {
  await db.execute(sql`
    CREATE TEMP TABLE IF NOT EXISTS boardsesh_grade_refresh_keys (
      board_type text NOT NULL,
      climb_uuid text NOT NULL,
      angle integer NOT NULL,
      PRIMARY KEY (board_type, climb_uuid, angle)
    ) ON COMMIT DROP
  `);
  await db.execute(sql`TRUNCATE TABLE pg_temp.boardsesh_grade_refresh_keys`);
}

export async function insertRefreshKeys(
  db: JobDatabase,
  boardType: string,
  computed: readonly { climbUuid: string; angle: number }[],
): Promise<void> {
  for (let start = 0; start < computed.length; start += REFRESH_KEY_BATCH) {
    const batch = computed.slice(start, start + REFRESH_KEY_BATCH);
    const valueRows = batch.map((row) => sql`(${boardType}, ${row.climbUuid}, ${row.angle})`);
    await db.execute(sql`
      INSERT INTO pg_temp.boardsesh_grade_refresh_keys (board_type, climb_uuid, angle)
      VALUES ${sql.join(valueRows, sql`, `)}
      ON CONFLICT DO NOTHING
    `);
  }
}

/**
 * Reaps only rows this pipeline published, including its previous model versions.
 *
 * MoonBoard shares `board_climb_grades` with two other, independent jobs —
 * moonboard-angle-model.ts (`moonboard-angle-v1`, transposes between 25°/40°)
 * and moonboard-wide-angle-model.ts (`moonboard-wide-angle-v1`, borrowed-shape
 * estimates outside 25°/40°) — each covering angles this pipeline never
 * computes a row for (see the CROWD_MEAN_BOARDS comment). Before this scope
 * was added, running this job deleted both of their tiers wholesale as
 * "stale", because the un-scoped query only knew about rows this job itself
 * had just recomputed. Every board's rows already carry their producing
 * job's own `model_version` stamp, so scoping here is safe for every board,
 * not just MoonBoard's three-way split.
 */
export async function deleteStaleGrades(db: JobDatabase, boardType: string): Promise<number> {
  const rows = rowsOf<{ deleted: number }>(
    await db.execute(sql`
      WITH deleted AS (
        DELETE FROM board_climb_grades g
        WHERE g.board_type = ${boardType}
          AND ${nightlyGradeOwnership(sql`g.model_version`)}
          AND NOT EXISTS (
            SELECT 1
            FROM pg_temp.boardsesh_grade_refresh_keys k
            WHERE k.board_type = g.board_type
              AND k.climb_uuid = g.climb_uuid
              AND k.angle = g.angle
          )
        RETURNING 1
      )
      SELECT COUNT(*)::int AS deleted FROM deleted
    `),
  );
  return rows[0]?.deleted ?? 0;
}
