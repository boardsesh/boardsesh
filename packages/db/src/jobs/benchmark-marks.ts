/**
 * The nightly new-benchmarks diff (a step of `refresh-recommendations`): for
 * every board with benchmarks, compare today's real benchmarks in
 * `board_climb_stats` with the `board_benchmark_marks` ledger and record what
 * changed. Rules: `planBenchmarkMarkDiff`; the whole design:
 * docs/data/new-benchmarks.md.
 *
 * Reads of the current marks and of the history seeds go through `db`. Each
 * board's ledger read, plan and writes run in ONE `transact` call, so a board's
 * first run is all-or-nothing: a run cut off half way must never leave a
 * partial baseline that makes the rest of the board look new the next night.
 */
import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { boardBenchmarkMarks, type BenchmarkMarkKind } from '../schema/app/benchmark-marks';
import { boardClimbAliases, boardClimbs, boardClimbStats, boardClimbStatsHistory } from '../schema/boards/unified';
import { realBenchmarkCondition } from '../queries/climbs/benchmark';
import {
  benchmarkMarkKey,
  planBenchmarkMarkDiff,
  type BenchmarkClimbAlias,
  type BenchmarkMarkBreakerTrip,
  type CurrentBenchmarkMark,
} from '../queries/benchmark-marks/plan-diff';
import { benchmarkSeedsFromHistory, type BenchmarkHistorySummary } from '../queries/benchmark-marks/history-seeds';
import type { JobDatabase, JobLogger, JobTransact } from './types';

/** v1 diffs only the boards' own lists. */
const OFFICIAL: BenchmarkMarkKind = 'official';

/** A spray wall is one climber's own wall: it has no official list. */
const EXCLUDED_BOARD_TYPES = ['spray'];

/**
 * Boards whose first run is dated from `board_climb_stats_history` instead of
 * being a plain baseline. Kilter stays baseline: its Verified list took over
 * the column around 2026-11-09, so history would date all 5,000 as new.
 */
export const HISTORY_SEEDED_BENCHMARK_BOARDS: readonly string[] = ['tension', 'moonboard'];

/** (climb, angle) pairs per history lookup, uuids per alias lookup, and rows per ledger write statement. */
const BATCH_SIZE = 500;

export type BenchmarkMarksBoardResult = {
  board: string;
  firstRun: boolean;
  current: number;
  inserted: number;
  /** Inserted rows that are not baseline or a move: the board's new benchmarks this run. */
  newMarks: number;
  /** Inserted rows that moved from an alias source and kept its date. */
  moves: number;
  cleared: number;
  relisted: number;
  breakerTrips: BenchmarkMarkBreakerTrip[];
};

export type RefreshBenchmarkMarksOptions = {
  db: JobDatabase;
  transact: JobTransact;
  signal: AbortSignal;
  log: JobLogger;
  /** The run's clock: every mark dated this run carries it. */
  now: Date;
  /** Restrict the run to these boards (tests). Default: every board with marks, minus spray. */
  boardTypes?: readonly string[];
  /** Boards seeded from history on their first run. Default {@link HISTORY_SEEDED_BENCHMARK_BOARDS}. */
  historySeededBoards?: readonly string[];
};

/**
 * Every board with a real benchmark today or an uncleared ledger row, so a
 * board whose whole list disappears still gets its marks cleared. The first
 * half walks `board_climb_stats_real_benchmark_idx`.
 */
async function listBenchmarkBoardTypes(db: JobDatabase): Promise<string[]> {
  const [statsBoards, ledgerBoards] = await Promise.all([
    db
      .selectDistinct({ boardType: boardClimbStats.boardType })
      .from(boardClimbStats)
      .where(realBenchmarkCondition(boardClimbStats.benchmarkDifficulty)),
    db
      .selectDistinct({ boardType: boardBenchmarkMarks.boardType })
      .from(boardBenchmarkMarks)
      .where(and(eq(boardBenchmarkMarks.kind, OFFICIAL), isNull(boardBenchmarkMarks.clearedAt))),
  ]);
  const boards = new Set([...statsBoards, ...ledgerBoards].map((row) => row.boardType));
  for (const excluded of EXCLUDED_BOARD_TYPES) {
    boards.delete(excluded);
  }
  return [...boards].sort();
}

/**
 * Today's real benchmarks on one board, with each climb's layout. A LEFT join:
 * a stats row whose climb has not arrived yet is still a mark (layout null), so
 * it joins the baseline instead of turning up as "new" when the climb lands.
 */
async function readCurrentMarks(db: JobDatabase, boardType: string): Promise<CurrentBenchmarkMark[]> {
  return db
    .select({
      climbUuid: boardClimbStats.climbUuid,
      angle: boardClimbStats.angle,
      layoutId: boardClimbs.layoutId,
    })
    .from(boardClimbStats)
    .leftJoin(
      boardClimbs,
      and(eq(boardClimbs.uuid, boardClimbStats.climbUuid), eq(boardClimbs.boardType, boardClimbStats.boardType)),
    )
    .where(and(eq(boardClimbStats.boardType, boardType), realBenchmarkCondition(boardClimbStats.benchmarkDifficulty)));
}

/**
 * The history summaries for today's marks on one board, read only on a seeded
 * board's first run. Batched by marked (climb, angle) pair and matched on both
 * columns, through `board_climb_stats_history_lookup_idx` (board_type,
 * climb_uuid, angle), so it reads the marked angles' rows only: never a marked
 * climb's other angles, never the board's whole history.
 * Real-benchmark means `realBenchmarkCondition`: history holds NaN rows.
 */
async function readHistorySummaries(
  db: JobDatabase,
  boardType: string,
  current: readonly CurrentBenchmarkMark[],
  signal: AbortSignal,
): Promise<BenchmarkHistorySummary[]> {
  const pairsByKey = new Map<string, { climbUuid: string; angle: number }>();
  for (const { climbUuid, angle } of current) {
    if (angle !== null) {
      pairsByKey.set(benchmarkMarkKey({ climbUuid, angle }), { climbUuid, angle });
    }
  }
  const pairs = [...pairsByKey.values()];
  const summaries: BenchmarkHistorySummary[] = [];
  for (let start = 0; start < pairs.length; start += BATCH_SIZE) {
    signal.throwIfAborted();
    const batch = pairs.slice(start, start + BATCH_SIZE);
    // created_at is a timestamp without time zone written in UTC; epoch
    // seconds read it as UTC whatever the session's zone.
    const rows = await db
      .select({
        climbUuid: boardClimbStatsHistory.climbUuid,
        angle: boardClimbStatsHistory.angle,
        firstSeenEpoch: sql<number>`extract(epoch from min(${boardClimbStatsHistory.createdAt}))::float8`.mapWith(
          Number,
        ),
        firstRealEpoch: sql<
          number | null
        >`extract(epoch from min(${boardClimbStatsHistory.createdAt}) filter (where ${realBenchmarkCondition(boardClimbStatsHistory.benchmarkDifficulty)}))::float8`,
      })
      .from(boardClimbStatsHistory)
      .where(
        and(
          eq(boardClimbStatsHistory.boardType, boardType),
          or(
            ...batch.map(({ climbUuid, angle }) =>
              and(eq(boardClimbStatsHistory.climbUuid, climbUuid), eq(boardClimbStatsHistory.angle, angle)),
            ),
          ),
        ),
      )
      .groupBy(boardClimbStatsHistory.climbUuid, boardClimbStatsHistory.angle);
    for (const row of rows) {
      summaries.push({
        climbUuid: row.climbUuid,
        angle: row.angle,
        firstSeenAt: new Date(row.firstSeenEpoch * 1000),
        firstRealAt: row.firstRealEpoch === null ? null : new Date(Number(row.firstRealEpoch) * 1000),
      });
    }
  }
  return summaries;
}

/**
 * The alias rows pointing at `canonicalUuids` on one board, batched through
 * `board_climb_aliases_canonical_idx`. Only climbs that gained a mark this run
 * are asked about, so a quiet night reads nothing.
 */
async function readAliasesTo(
  db: JobDatabase,
  boardType: string,
  canonicalUuids: readonly string[],
): Promise<BenchmarkClimbAlias[]> {
  const aliases: BenchmarkClimbAlias[] = [];
  for (let start = 0; start < canonicalUuids.length; start += BATCH_SIZE) {
    const rows = await db
      .select({ aliasUuid: boardClimbAliases.aliasUuid, canonicalUuid: boardClimbAliases.canonicalUuid })
      .from(boardClimbAliases)
      .where(
        and(
          eq(boardClimbAliases.boardType, boardType),
          inArray(boardClimbAliases.canonicalUuid, canonicalUuids.slice(start, start + BATCH_SIZE)),
        ),
      );
    aliases.push(...rows);
  }
  return aliases;
}

async function boardHasLedgerRows(db: JobDatabase, boardType: string): Promise<boolean> {
  const rows = await db
    .select({ id: boardBenchmarkMarks.id })
    .from(boardBenchmarkMarks)
    .where(and(eq(boardBenchmarkMarks.boardType, boardType), eq(boardBenchmarkMarks.kind, OFFICIAL)))
    .limit(1);
  return rows.length > 0;
}

async function diffBoard(
  options: RefreshBenchmarkMarksOptions,
  boardType: string,
  historySeededBoards: ReadonlySet<string>,
): Promise<BenchmarkMarksBoardResult> {
  const { db, transact, signal, log, now } = options;
  const current = await readCurrentMarks(db, boardType);
  signal.throwIfAborted();
  const seeds =
    historySeededBoards.has(boardType) && !(await boardHasLedgerRows(db, boardType))
      ? benchmarkSeedsFromHistory(await readHistorySummaries(db, boardType, current, signal))
      : undefined;
  signal.throwIfAborted();

  const plan = await transact(async (transaction) => {
    // The climb's layout lets the churn guard count clears per layout. A LEFT
    // join: a cleared mark's climb may be gone.
    const ledger = await transaction
      .select({
        id: boardBenchmarkMarks.id,
        climbUuid: boardBenchmarkMarks.climbUuid,
        angle: boardBenchmarkMarks.angle,
        layoutId: boardClimbs.layoutId,
        firstMarkedAt: boardBenchmarkMarks.firstMarkedAt,
        clearedAt: boardBenchmarkMarks.clearedAt,
        isBaseline: boardBenchmarkMarks.isBaseline,
      })
      .from(boardBenchmarkMarks)
      .leftJoin(
        boardClimbs,
        and(
          eq(boardClimbs.uuid, boardBenchmarkMarks.climbUuid),
          eq(boardClimbs.boardType, boardBenchmarkMarks.boardType),
        ),
      )
      .where(and(eq(boardBenchmarkMarks.boardType, boardType), eq(boardBenchmarkMarks.kind, OFFICIAL)));
    const ledgerKeys = new Set(ledger.map(benchmarkMarkKey));
    const gainedClimbs =
      ledger.length === 0
        ? []
        : [...new Set(current.filter((mark) => !ledgerKeys.has(benchmarkMarkKey(mark))).map((mark) => mark.climbUuid))];
    const aliases = await readAliasesTo(transaction, boardType, gainedClimbs);
    const diff = planBenchmarkMarkDiff({ current, ledger, now, seeds, aliases });

    for (let start = 0; start < diff.inserts.length; start += BATCH_SIZE) {
      await transaction
        .insert(boardBenchmarkMarks)
        .values(
          diff.inserts.slice(start, start + BATCH_SIZE).map((insert) => ({
            boardType,
            climbUuid: insert.climbUuid,
            angle: insert.angle,
            kind: OFFICIAL,
            firstMarkedAt: insert.firstMarkedAt,
            isBaseline: insert.isBaseline,
          })),
        )
        .onConflictDoNothing();
    }
    for (let start = 0; start < diff.clearIds.length; start += BATCH_SIZE) {
      await transaction
        .update(boardBenchmarkMarks)
        .set({ clearedAt: now, updatedAt: now })
        .where(inArray(boardBenchmarkMarks.id, diff.clearIds.slice(start, start + BATCH_SIZE)));
    }
    for (let start = 0; start < diff.relistIds.length; start += BATCH_SIZE) {
      // Only the clear moves; first_marked_at and is_baseline stay as they were.
      await transaction
        .update(boardBenchmarkMarks)
        .set({ clearedAt: null, updatedAt: now })
        .where(inArray(boardBenchmarkMarks.id, diff.relistIds.slice(start, start + BATCH_SIZE)));
    }
    return diff;
  });

  for (const trip of plan.breakerTrips) {
    log.warn(`[recs]   benchmarks ${boardType} ${describeBreakerTrip(trip)}; stored as baseline`, {
      title: 'benchmark breaker tripped',
    });
  }

  const moved = new Set(plan.moves);
  return {
    board: boardType,
    firstRun: plan.firstRun,
    current: current.length,
    inserted: plan.inserts.length,
    newMarks: plan.inserts.filter((insert) => !insert.isBaseline && !moved.has(insert)).length,
    moves: plan.moves.length,
    cleared: plan.clearIds.length,
    relisted: plan.relistIds.length,
    breakerTrips: plan.breakerTrips,
  };
}

function describeBreakerTrip(trip: BenchmarkMarkBreakerTrip): string {
  switch (trip.reason) {
    case 'layout':
      return `layout ${trip.layoutId ?? 'unknown'}: ${trip.count} new marks dated ${trip.day} exceed the layout breaker (${trip.threshold})`;
    case 'board':
      return `all layouts: ${trip.count} new marks dated ${trip.day} exceed the board breaker (${trip.threshold})`;
    case 'churn':
      return `layout ${trip.layoutId ?? 'unknown'}: ${trip.count} alias-linked new marks against ${trip.clears} cleared on ${trip.day} look like a re-import`;
  }
}

/** Diff every board's official benchmarks into `board_benchmark_marks`. */
export async function refreshBenchmarkMarks(
  options: RefreshBenchmarkMarksOptions,
): Promise<BenchmarkMarksBoardResult[]> {
  const { db, signal, log } = options;
  const historySeededBoards = new Set(options.historySeededBoards ?? HISTORY_SEEDED_BENCHMARK_BOARDS);
  const boardTypes = options.boardTypes
    ? options.boardTypes.filter((boardType) => !EXCLUDED_BOARD_TYPES.includes(boardType))
    : await listBenchmarkBoardTypes(db);
  const results: BenchmarkMarksBoardResult[] = [];
  for (const boardType of boardTypes) {
    signal.throwIfAborted();
    const result = await diffBoard(options, boardType, historySeededBoards);
    results.push(result);
    log.info(
      `[recs]   benchmarks ${boardType} → ${result.current} current, ${result.firstRun ? 'first run, ' : ''}${result.newMarks} new, ${result.moves} moved, ${result.inserted - result.newMarks - result.moves} baseline, ${result.cleared} cleared, ${result.relisted} relisted`,
    );
  }
  return results;
}
