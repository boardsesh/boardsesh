import { sql } from 'drizzle-orm';
import { bigserial, boolean, check, index, integer, pgTable, text, timestamp, unique } from 'drizzle-orm/pg-core';

/** The lists a mark can come from. v1 only writes `official` (docs/data/new-benchmarks.md). */
export const BENCHMARK_MARK_KINDS = ['official', 'community', 'classic'] as const;
export type BenchmarkMarkKind = (typeof BENCHMARK_MARK_KINDS)[number];

/**
 * When each climb-angle first became a benchmark: the ledger behind "new
 * benchmarks".
 *
 * `board_climb_stats.benchmark_difficulty` says whether a climb is a benchmark
 * today, never since when, and at least eight code paths write it. So nothing
 * hooks those writers: the nightly `refresh-recommendations` job diffs the
 * current real benchmarks against this table (`planBenchmarkMarkDiff`) and
 * records what changed.
 *
 * - `first_marked_at` is set once, when the mark is first seen, and never moves.
 *   A mark that is cleared and later relisted keeps it, so it is never announced
 *   as new twice.
 * - `cleared_at` is set while the climb is off the list, NULL while it is on it.
 * - `is_baseline` marks rows that were already benchmarks when the ledger
 *   started (a board's first run), or that arrived in a batch big enough to
 *   trip the circuit breaker. Baseline rows are never shown as new.
 *
 * `angle` is nullable because a future community or classic list may mark a
 * climb at every angle; official marks always carry one. No foreign keys, like
 * `kilter_aurora_benchmarks`: a climb's record outlives the climb.
 * See docs/data/new-benchmarks.md.
 */
export const boardBenchmarkMarks = pgTable(
  'board_benchmark_marks',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    boardType: text('board_type').notNull(),
    climbUuid: text('climb_uuid').notNull(),
    angle: integer('angle'),
    /** `official` | `community` | `classic`. */
    kind: text('kind').notNull(),
    firstMarkedAt: timestamp('first_marked_at', { withTimezone: true }).notNull(),
    clearedAt: timestamp('cleared_at', { withTimezone: true }),
    isBaseline: boolean('is_baseline').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // One row per climb-angle and list. NULLS NOT DISTINCT so an angle-less
    // mark is still unique.
    unique('board_benchmark_marks_mark_key')
      .on(table.boardType, table.climbUuid, table.angle, table.kind)
      .nullsNotDistinct(),
    // The playlist and Home reads: the newest marks still on the list, per board.
    index('board_benchmark_marks_new_idx')
      .on(table.boardType, table.kind, table.firstMarkedAt.desc().nullsFirst())
      .where(sql`${table.isBaseline} = false AND ${table.clearedAt} IS NULL`),
    check('board_benchmark_marks_kind_check', sql`${table.kind} IN ('official', 'community', 'classic')`),
  ],
);

export type BoardBenchmarkMark = typeof boardBenchmarkMarks.$inferSelect;
export type NewBoardBenchmarkMark = typeof boardBenchmarkMarks.$inferInsert;
