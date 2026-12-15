import { sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import type { AuroraBoardName } from '@boardsesh/shared-schema';

/** Seconds within which two ticks count as the same first ascent (see below). */
const FLASH_CORRECTION_TOLERANCE_SECONDS = 60;

/**
 * Correct flash/send labels for one user on ONE board.
 *
 * A "flash" is the first-ever tick of a (climb_uuid, angle) pair, sent in a
 * single attempt. The Aurora export only gives us per-session attempt counts,
 * not first-ever-ness, so the importer writes everything as 'send' and we fix
 * things here once all their history is in the DB.
 *
 * Scoping (§work-item 8):
 *  - Board-scoped: a Kilter import must not touch the user's Tension flashes.
 *    The first-tick MIN is computed within the imported board only.
 *  - Origin guard: only native/json_import rows are relabelled. aurora_pull /
 *    kilter_pull ticks carry an upstream-authoritative status (Aurora's
 *    attempt_id / Kilter's flashed flag) — never demote or promote those. They
 *    still participate in the MIN so they can be the true first ascent that
 *    demotes a later json_import "flash".
 *  - Timestamp tolerance: only demote a flash that is more than a minute after
 *    the first ascent, so a near-duplicate log of the same session (or clock
 *    jitter) doesn't get spuriously demoted.
 *
 * Two statements because PostgreSQL's UPDATE doesn't see its own mid-statement
 * changes — the promotion must commit before the demotion's prior-tick check
 * can rely on it.
 */
export async function correctFlashStatusForUser(
  db: PgDatabase<PgQueryResultHKT, Record<string, unknown>>,
  userId: string,
  boardType: AuroraBoardName,
): Promise<void> {
  // Materialize per-(climb_uuid, angle) MIN(climbed_at) once, then drive both
  // updates off it. Cheaper than the correlated NOT EXISTS / EXISTS variant on
  // users with thousands of ticks. Same shape as migration 0108.
  await db.execute(sql`
    WITH first_ticks AS (
      SELECT climb_uuid, angle, MIN(climbed_at) AS first_climbed_at
      FROM boardsesh_ticks
      WHERE user_id = ${userId}
        AND board_type = ${boardType}
      GROUP BY climb_uuid, angle
    )
    UPDATE boardsesh_ticks t
    SET status = 'flash'
    FROM first_ticks f
    WHERE t.user_id = ${userId}
      AND t.board_type = ${boardType}
      AND t.climb_uuid = f.climb_uuid
      AND t.angle = f.angle
      AND t.climbed_at = f.first_climbed_at
      AND t.attempt_count = 1
      AND t.status = 'send'
      AND t.origin IN ('native','json_import')
  `);

  await db.execute(sql`
    WITH first_ticks AS (
      SELECT climb_uuid, angle, MIN(climbed_at) AS first_climbed_at
      FROM boardsesh_ticks
      WHERE user_id = ${userId}
        AND board_type = ${boardType}
      GROUP BY climb_uuid, angle
    )
    UPDATE boardsesh_ticks t
    SET status = 'send'
    FROM first_ticks f
    WHERE t.user_id = ${userId}
      AND t.board_type = ${boardType}
      AND t.climb_uuid = f.climb_uuid
      AND t.angle = f.angle
      AND t.climbed_at::timestamptz > f.first_climbed_at::timestamptz
                                      + make_interval(secs => ${FLASH_CORRECTION_TOLERANCE_SECONDS})
      AND t.status = 'flash'
      AND t.origin IN ('native','json_import')
  `);
}
