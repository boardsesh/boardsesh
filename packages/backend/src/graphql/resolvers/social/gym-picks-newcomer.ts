import { sql } from 'drizzle-orm';
import { rowsFromResult } from '@boardsesh/db/client';
import * as dbSchema from '@boardsesh/db/schema';
import { tickDay } from '../ticks/profile-summary/tick-facts';
import type { GymReportingTransaction } from './gym-reporting';

/**
 * Gym picks are for climbers new to the gym (docs/product/gym-picks.md#new-climbers-only).
 * A climber with ticks on the gym's boards on this many distinct days stops
 * getting its picks, so a newcomer keeps them through their first sessions and
 * a regular never sees them.
 */
export const GYM_PICKS_FAMILIAR_DAYS = 3;

/**
 * How far one step of the day walk reads into a climber's ticks at the gym. A
 * climber with at least this many ticks there counts as a regular however few
 * days they span, which keeps every read bounded.
 */
export const GYM_PICKS_TICK_PROBE = 200;

/**
 * The most boards of one gym the walk looks at, oldest first. Each board is one
 * descent of `boardsesh_ticks_board_user_idx`; no gym comes near this.
 */
export const GYM_PICKS_BOARD_SCAN = 50;

type Executor = Pick<GymReportingTransaction, 'execute'>;

const ticks = dbSchema.boardseshTicks;
const boards = dbSchema.userBoards;

/**
 * Whether the viewer is already a regular at this gym: ticks on its boards on
 * GYM_PICKS_FAMILIAR_DAYS distinct days, or GYM_PICKS_TICK_PROBE ticks there.
 *
 * A tick is at the gym when its `board_id` is a board now on the gym and not
 * deleted. A board merge moves the merged-away board's ticks to the survivor,
 * so they still count.
 * Ticks elsewhere and imports without a board do not count. One statement: it
 * walks `boardsesh_ticks_board_user_idx` (board_id, user_id) over at most
 * GYM_PICKS_BOARD_SCAN boards. Each step takes the first tick on a day not yet
 * found, at most GYM_PICKS_FAMILIAR_DAYS steps, each reading at most
 * GYM_PICKS_TICK_PROBE entries. Only a climber whose walk stops short checks the
 * count: one probe of the same index at offset GYM_PICKS_TICK_PROBE - 1.
 */
export async function readIsGymRegular(executor: Executor, viewerId: string, gymId: number): Promise<boolean> {
  const atGym = sql`${ticks.userId} = ${viewerId} AND ${ticks.boardId} IN (SELECT id FROM gym_boards)`;
  const result = await executor.execute(sql`
    WITH RECURSIVE gym_boards AS MATERIALIZED (
      SELECT ${boards.id} AS id FROM ${boards}
      WHERE ${boards.gymId} = ${gymId} AND ${boards.deletedAt} IS NULL
      ORDER BY ${boards.id}
      LIMIT ${GYM_PICKS_BOARD_SCAN}
    ),
    walk (days) AS (
      SELECT ARRAY[]::date[]
      UNION ALL
      SELECT walk.days || next_day.day
      FROM walk
      CROSS JOIN LATERAL (
        SELECT probe.day FROM (
          SELECT ${tickDay} AS day FROM ${ticks}
          WHERE ${atGym}
          LIMIT ${GYM_PICKS_TICK_PROBE}
        ) probe
        WHERE probe.day <> ALL (walk.days)
        LIMIT 1
      ) next_day
      WHERE cardinality(walk.days) < ${GYM_PICKS_FAMILIAR_DAYS}
    )
    SELECT (
      (SELECT max(cardinality(days)) FROM walk) >= ${GYM_PICKS_FAMILIAR_DAYS}
      OR EXISTS (
        SELECT 1 FROM ${ticks}
        WHERE ${atGym}
        OFFSET ${GYM_PICKS_TICK_PROBE - 1} LIMIT 1
      )
    ) AS "isRegular"
  `);
  return rowsFromResult<{ isRegular: boolean }>(result)[0]?.isRegular === true;
}
