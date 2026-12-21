import { sql, type SQL } from 'drizzle-orm';
import { rowsFromResult } from '@boardsesh/db/client';
import * as dbSchema from '@boardsesh/db/schema';
import { tickDay } from '../ticks/profile-summary/tick-facts';
import type { GymReportingTransaction } from './gym-reporting';

/**
 * Gym picks are for climbers new to a board (docs/product/gym-picks.md#new-climbers-only).
 * A climber with ticks on a board type on this many distinct days stops getting
 * that board type's picks, so a newcomer keeps the list through their first
 * sessions and an experienced climber never sees it.
 */
export const GYM_PICKS_FAMILIAR_DAYS = 3;

/**
 * How far one step of the day walk reads into a climber's ticks on one board
 * type. A climber with at least this many ticks there counts as familiar
 * however few days they span, which keeps every read bounded.
 */
export const GYM_PICKS_TICK_PROBE = 200;

type Executor = Pick<GymReportingTransaction, 'execute'>;

const ticks = dbSchema.boardseshTicks;

/**
 * The board types, of those given, the viewer is already familiar with.
 *
 * One statement for every board type of the request. Per board type it walks
 * `boardsesh_ticks_user_board_idx` (user_id, board_type): each step takes the
 * first tick on a day not yet found, at most GYM_PICKS_FAMILIAR_DAYS steps, each
 * reading at most GYM_PICKS_TICK_PROBE entries. A climber on one board type
 * usually turns up three days within a few ticks; a newcomer has few ticks to
 * read. Only a climber whose walk stops short checks the count: one probe of
 * the same index at offset GYM_PICKS_TICK_PROBE - 1, which stops at the
 * climber's ticks there when they are fewer. EXPLAIN on 2M synthetic ticks
 * with the production indexes: 30 buffers for a climber found familiar, 22 for
 * a newcomer.
 * Every origin counts, imports included.
 */
export async function readFamiliarBoardTypes(
  executor: Executor,
  viewerId: string,
  boardTypes: string[],
): Promise<Set<string>> {
  if (boardTypes.length === 0) {
    return new Set();
  }
  const ownTicksOn = (boardType: SQL) => sql`${ticks.userId} = ${viewerId} AND ${ticks.boardType} = ${boardType}`;
  const result = await executor.execute(sql`
    WITH RECURSIVE walk (board_type, days) AS (
      SELECT listed.board_type, ARRAY[]::date[]
      FROM unnest(ARRAY[${sql.join(
        boardTypes.map((boardType) => sql`${boardType}`),
        sql`, `,
      )}]::text[]) AS listed (board_type)
      UNION ALL
      SELECT walk.board_type, walk.days || next_day.day
      FROM walk
      CROSS JOIN LATERAL (
        SELECT probe.day FROM (
          SELECT ${tickDay} AS day FROM ${ticks}
          WHERE ${ownTicksOn(sql`walk.board_type`)}
          LIMIT ${GYM_PICKS_TICK_PROBE}
        ) probe
        WHERE probe.day <> ALL (walk.days)
        LIMIT 1
      ) next_day
      WHERE cardinality(walk.days) < ${GYM_PICKS_FAMILIAR_DAYS}
    ),
    walked AS (
      SELECT board_type, max(cardinality(days)) AS day_count FROM walk GROUP BY board_type
    )
    SELECT walked.board_type AS "boardType"
    FROM walked
    WHERE walked.day_count >= ${GYM_PICKS_FAMILIAR_DAYS}
      OR EXISTS (
        SELECT 1 FROM ${ticks}
        WHERE ${ownTicksOn(sql`walked.board_type`)}
        OFFSET ${GYM_PICKS_TICK_PROBE - 1} LIMIT 1
      )
  `);
  return new Set(rowsFromResult<{ boardType: string }>(result).map(({ boardType }) => boardType));
}
