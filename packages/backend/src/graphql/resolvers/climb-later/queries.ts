import { sql } from 'drizzle-orm';
import type { ClimbLaterEntry, ConnectionContext } from '@boardsesh/shared-schema';
import { executeRows } from '@boardsesh/db/client';
import { withSerialPlan } from '@boardsesh/db/queries';
import { db } from '../../../db/client';
import { applyRateLimit, requireAuthenticated } from '../shared/helpers';
import { climbLaterOrder, openClimbLaterSql, savedAtIsoSql } from './open-list';

/** The most entries `myClimbLater` returns. */
export const CLIMB_LATER_LIMIT = 2_000;

type EntryRow = { board_type: string; climb_uuid: string; angle: number | null; is_mirror: boolean; saved_at: string };

/** The status read: which climbs are saved, exported for the EXPLAIN check. */
export function climbLaterEntriesSql(userId: string) {
  return sql`
    SELECT entries.board_type, entries.climb_uuid, entries.angle, entries.is_mirror,
      ${savedAtIsoSql(sql`entries.saved_at`)} AS saved_at
    FROM (${openClimbLaterSql(userId)}) entries
    ORDER BY ${climbLaterOrder('entries')}
    LIMIT ${CLIMB_LATER_LIMIT}`;
}

export const climbLaterQueries = {
  /** The caller's own list. There is no way to name another climber. */
  myClimbLater: async (_: unknown, __: unknown, ctx: ConnectionContext): Promise<ClimbLaterEntry[]> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 60, 'myClimbLater');
    // Joins the catalogue and the logbook, so it takes the serial plan the smart
    // lists take: a burst of these must not exhaust Postgres's shared memory.
    const rows = await withSerialPlan(db, (tx) => executeRows<EntryRow>(tx, climbLaterEntriesSql(ctx.userId!)));
    return rows.map((row) => ({
      boardType: row.board_type,
      climbUuid: row.climb_uuid,
      angle: row.angle,
      isMirror: row.is_mirror,
      savedAt: row.saved_at,
    }));
  },
};
