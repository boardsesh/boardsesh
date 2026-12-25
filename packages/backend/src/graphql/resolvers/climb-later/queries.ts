import { sql } from 'drizzle-orm';
import type { ClimbLaterClearPreview, ClimbLaterEntry, ConnectionContext } from '@boardsesh/shared-schema';
import { executeFirstRow, executeRows } from '@boardsesh/db/client';
import { withSerialPlan } from '@boardsesh/db/queries';
import { db } from '../../../db/client';
import { applyRateLimit, requireAuthenticated } from '../shared/helpers';
import { climbLaterListSql, climbLaterOrder, isSentCondition, savedAtIsoSql } from './saved-climbs';

type EntryRow = {
  board_type: string;
  climb_uuid: string;
  angle: number | null;
  saved_at: string;
  stored_uuids: string[];
  is_sent: boolean;
};
type PreviewRow = { climb_count: number; sent_count: number; saved_before: string | null };

/** The status read: which climbs are saved, exported for the EXPLAIN check. */
export function climbLaterEntriesSql(userId: string) {
  return sql`
    SELECT entries.board_type, entries.climb_uuid, entries.angle, entries.stored_uuids,
      ${savedAtIsoSql(sql`entries.saved_at`)} AS saved_at, ${isSentCondition('entries', userId)} AS is_sent
    FROM (${climbLaterListSql(userId)}) entries
    ORDER BY ${climbLaterOrder('entries')}`;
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
      // Favourites hold no mirror. Test builds from before the change still ask.
      isMirror: false,
      savedAt: row.saved_at,
      isSent: row.is_sent,
      savedUuids: [...new Set(row.stored_uuids)].sort(),
    }));
  },

  /**
   * What the confirm of "Clear list" and "Remove sent climbs" says, and the time
   * the clear is then sent with: the newest climb counted here, to the microsecond
   * Postgres stores, so a climb saved after the count is never part of it.
   */
  climbLaterClearPreview: async (_: unknown, __: unknown, ctx: ConnectionContext): Promise<ClimbLaterClearPreview> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 60, 'climbLaterClearPreview');
    const counted = await withSerialPlan(db, (tx) =>
      executeFirstRow<PreviewRow>(
        tx,
        sql`
          SELECT count(*)::int AS climb_count,
            count(*) FILTER (WHERE ${isSentCondition('entries', ctx.userId!)})::int AS sent_count,
            to_char(max(entries.saved_at), 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS saved_before
          FROM (${climbLaterListSql(ctx.userId!)}) entries`,
      ),
    );
    return {
      climbCount: counted?.climb_count ?? 0,
      sentCount: counted?.sent_count ?? 0,
      savedBefore: counted?.saved_before ?? null,
    };
  },
};
