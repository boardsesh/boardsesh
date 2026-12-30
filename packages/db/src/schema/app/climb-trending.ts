import { bigint, date, doublePrecision, integer, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';

/**
 * Climbs rising on their board, written by the nightly `refresh-climb-trending`
 * job (docs/data/trending.md). A board is board type + layout. One row per
 * climb and window; a climb that stopped rising has no row.
 *
 * A side table and never columns on `board_climbs`, for the same reason as
 * `board_climb_popularity`: that table's trigger bumps `sync_seq`, so a nightly
 * change would make every device re-pull the climb.
 *
 * Whoever reads this checks `board_climb_trending_runs.computed_at` first (no
 * value means the board was never computed, not that nothing is rising), and
 * joins the live climb: one hidden or unlisted today keeps its row until
 * tonight.
 */
export const boardClimbTrending = pgTable(
  'board_climb_trending',
  {
    boardType: text('board_type').notNull(),
    layoutId: integer('layout_id').notNull(),
    /** 7 (against the 4 weeks before) or 28 (against the 8 weeks before). */
    windowDays: integer('window_days').notNull(),
    climbUuid: text('climb_uuid').notNull(),
    /** The larger of the two counts; see `source`. */
    climbers: integer('climbers').notNull(),
    /** What the climb's share of the board over the weeks before predicts, to 2 decimals. */
    expected: doublePrecision('expected').notNull(),
    /** `app`: the rise in `ascensionist_count`. `boardsesh`: distinct climbers who logged it here. */
    source: text('source').$type<'app' | 'boardsesh'>().notNull(),
    /** Climbers who sent it. Every app ascent is a send, so on `app` this equals `climbers`. */
    sends: integer('sends').notNull(),
    /** UTC days with a public Boardsesh log in the window; 0 when only the apps saw it. */
    days: integer('days').notNull(),
    /** The angle most of the counted climbers were on. */
    topAngle: integer('top_angle').notNull(),
    /** When this row last changed. The board's last run is in `board_climb_trending_runs`. */
    computedAt: timestamp('computed_at').notNull(),
  },
  (table) => ({
    // The reader's prefix is (board, layout, window): a few hundred rows to sort.
    pk: primaryKey({
      name: 'board_climb_trending_pk',
      columns: [table.boardType, table.layoutId, table.windowDays, table.climbUuid],
    }),
  }),
);

/**
 * `board_climb_stats.ascensionist_count` by day, kept only for the days it
 * changed, on the boards whose app counts stay in sync. The weekly
 * `board_climb_stats_history` is too coarse for a 7-day window.
 *
 * `gained` is the change since the key's previous row, so a window is a plain
 * sum. A key's newest row is kept however old it is: tomorrow's count is
 * compared with it.
 */
export const boardClimbAscentDays = pgTable(
  'board_climb_ascent_days',
  {
    boardType: text('board_type').notNull(),
    climbUuid: text('climb_uuid').notNull(),
    angle: integer('angle').notNull(),
    /** UTC day of the run (or history snapshot) that saw the count. */
    day: date('day', { mode: 'string' }).notNull(),
    ascensionistCount: bigint('ascensionist_count', { mode: 'number' }).notNull(),
    /** 0 on the first row of a climb: a count seen for the first time is not a rise. */
    gained: integer('gained').notNull(),
  },
  (table) => ({
    pk: primaryKey({
      name: 'board_climb_ascent_days_pk',
      columns: [table.boardType, table.climbUuid, table.angle, table.day],
    }),
  }),
);

/** One row per board type: how far the job has read, and whether `board_climb_trending` can be trusted. */
export const boardClimbTrendingRuns = pgTable('board_climb_trending_runs', {
  boardType: text('board_type').primaryKey().notNull(),
  /**
   * Newest `board_climb_stats.updated_at` folded into `board_climb_ascent_days`.
   * NULL until the backfill and the first full read are done, and always NULL
   * on a board that only counts Boardsesh logs.
   */
  statsUpdatedThrough: timestamp('stats_updated_through', { mode: 'string' }),
  /** Last finished computation of both windows. NULL: not built yet. */
  computedAt: timestamp('computed_at'),
});

export type BoardClimbTrending = typeof boardClimbTrending.$inferSelect;
