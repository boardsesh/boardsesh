/**
 * Nightly trending refresh: which climbs are rising on each board, into
 * `board_climb_trending`. The rule, the sources and the runbook:
 * docs/data/trending.md.
 *
 *   1. Per board whose app counts are in sync, record today's
 *      `ascensionist_count` changes in `board_climb_ascent_days`. A board's
 *      first run backfills that table from the weekly history snapshots, in
 *      short steps that survive an interrupted run (climb-trending-ascents.ts).
 *   2. Work out each window for all boards in one read.
 *   3. Per board, write the difference with what is stored.
 *
 * Reads go through `db`, every write batch through `transact`. A run cut off
 * anywhere leaves finished batches behind; folding a batch again writes
 * nothing, so the next run picks up where this one stopped. A board is marked
 * computed in the same batch as its rows.
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import { AURORA_BOARDS, SUPPORTED_BOARDS, type BoardName } from '@boardsesh/shared-schema';
import { boardClimbTrending, boardClimbTrendingRuns, type BoardClimbTrending } from '../schema/app/climb-trending';
import {
  findRisingClimbs,
  hasUpstreamCountsSince,
  longestRecordGap,
  MAX_RECORD_GAP_DAYS,
  risingBreakerThreshold,
  TRENDING_REACH_DAYS,
  TRENDING_WINDOWS,
  type RisingClimb,
  type RisingClimbRow,
} from '../queries/climb-trending';
import { boundedRead, boundedWrite } from './bounded-statements';
import { daysBefore, pruneOldDays, recordAscents, SYNCED_WITHIN_DAYS, utcDay } from './climb-trending-ascents';
import { defaultTransact, type JobDatabase, type JobRunOptions } from './types';

/** Spray walls are one climber's or one gym's own: no board-wide list. */
export const TRENDING_BOARDS = SUPPORTED_BOARDS.filter((board) => board !== 'spray');

/**
 * Boards whose manufacturer count can sync by itself. Which of them really do
 * is read from the data every night (`SYNCED_WITHIN_DAYS`). MoonBoard is left
 * out whatever its data says: its count only moves when a capture is imported,
 * which would look like months of climbing in one night.
 */
const APP_COUNT_BOARDS: ReadonlySet<string> = new Set(AURORA_BOARDS);

/** The oldest snapshot must fall before the longest baseline, and snapshots are a week or so apart. */
const SNAPSHOT_SLACK_DAYS = 14;
const WRITE_BATCH = 500;

export type RefreshClimbTrendingOptions = JobRunOptions & {
  /** The run's clock. Default: now. */
  now?: Date;
  /** Restrict the run to these boards (tests). */
  boards?: readonly BoardName[];
};

export type ClimbTrendingBoardResult = {
  board: BoardName;
  /** Changed app counts recorded, backfill included. */
  recorded: number;
  /** Rising climbs per window length in days. */
  rising: Record<number, number>;
  /** Trending rows inserted or updated. */
  written: number;
  removed: number;
  /** Too many climbs rose at once, so the board kept its rows and its old `computed_at`. */
  breakerTripped: boolean;
};

/** The layouts and windows where more climbs rose than a real week can explain. */
function breakerTrips(rising: readonly RisingClimbRow[]): string[] {
  const groups = new Map<string, { count: number; limit: number }>();
  for (const { layoutId, windowDays, activeClimbs } of rising) {
    const key = `layout ${layoutId}, ${windowDays} days`;
    const group = groups.get(key) ?? { count: 0, limit: risingBreakerThreshold(activeClimbs) };
    group.count += 1;
    groups.set(key, group);
  }
  return [...groups].flatMap(([key, { count, limit }]) =>
    count > limit ? [`${key}: ${count} rising, limit ${limit}`] : [],
  );
}

function trendingKey(row: Pick<BoardClimbTrending, 'layoutId' | 'windowDays' | 'climbUuid'>): string {
  return `${row.layoutId}:${row.windowDays}:${row.climbUuid}`;
}

function sameRow(stored: BoardClimbTrending, rising: RisingClimb): boolean {
  return (
    stored.climbers === rising.climbers &&
    stored.expected === rising.expected &&
    stored.source === rising.source &&
    stored.sends === rising.sends &&
    stored.days === rising.days &&
    stored.topAngle === rising.topAngle
  );
}

/** Make the board's stored rows equal `rising`, touching only the ones that differ, and mark the board computed. */
async function storeRising(
  transaction: JobDatabase,
  board: BoardName,
  rising: readonly RisingClimb[],
  now: Date,
): Promise<{ written: number; removed: number }> {
  const stored = await transaction.select().from(boardClimbTrending).where(eq(boardClimbTrending.boardType, board));
  const storedByKey = new Map(stored.map((row) => [trendingKey(row), row]));
  const risingKeys = new Set(rising.map(trendingKey));

  // Before the inserts: a climb that moved layout has its old row removed here
  // and its new one written below.
  const gone = stored.filter((row) => !risingKeys.has(trendingKey(row)));
  for (const windowDays of new Set(gone.map((row) => row.windowDays))) {
    await transaction.delete(boardClimbTrending).where(
      and(
        eq(boardClimbTrending.boardType, board),
        eq(boardClimbTrending.windowDays, windowDays),
        inArray(
          boardClimbTrending.climbUuid,
          gone.filter((row) => row.windowDays === windowDays).map((row) => row.climbUuid),
        ),
      ),
    );
  }

  const changed = rising.filter((row) => {
    const previous = storedByKey.get(trendingKey(row));
    return !previous || !sameRow(previous, row);
  });
  for (let start = 0; start < changed.length; start += WRITE_BATCH) {
    await transaction
      .insert(boardClimbTrending)
      .values(changed.slice(start, start + WRITE_BATCH).map((row) => ({ ...row, computedAt: now })))
      .onConflictDoUpdate({
        target: [
          boardClimbTrending.boardType,
          boardClimbTrending.layoutId,
          boardClimbTrending.windowDays,
          boardClimbTrending.climbUuid,
        ],
        set: {
          climbers: sql`excluded.climbers`,
          expected: sql`excluded.expected`,
          source: sql`excluded.source`,
          sends: sql`excluded.sends`,
          days: sql`excluded.days`,
          topAngle: sql`excluded.top_angle`,
          computedAt: now,
        },
      });
  }

  await transaction
    .insert(boardClimbTrendingRuns)
    .values({ boardType: board, computedAt: now })
    .onConflictDoUpdate({ target: boardClimbTrendingRuns.boardType, set: { computedAt: now } });
  return { written: changed.length, removed: gone.length };
}

export async function runRefreshClimbTrending(
  options: RefreshClimbTrendingOptions,
): Promise<ClimbTrendingBoardResult[]> {
  const { db, signal, log, now = new Date(), boards = TRENDING_BOARDS } = options;
  const transact = options.transact ?? defaultTransact(db);
  const today = utcDay(now);

  const reading = { db, signal };
  const syncedSince = daysBefore(today, SYNCED_WITHIN_DAYS);
  const synced = new Set<BoardName>();
  for (const board of boards) {
    if (
      APP_COUNT_BOARDS.has(board) &&
      (await boundedRead(reading, (reader) => hasUpstreamCountsSince(reader, board, syncedSince)))
    ) {
      synced.add(board);
    }
  }
  const runs = await boundedRead(reading, (reader) => reader.select().from(boardClimbTrendingRuns));
  const readThrough = new Map(runs.map((run) => [run.boardType, run.statsUpdatedThrough]));
  const oldestDay = daysBefore(today, TRENDING_REACH_DAYS + SNAPSHOT_SLACK_DAYS);
  const recording = { db, signal, transact, log, today };
  const recorded = await recordAscents(recording, [...synced], readThrough, oldestDay);
  // Weekly: rows past every window cost disk, not correctness.
  if (new Date(`${today}T00:00:00Z`).getUTCDay() === 0) {
    for (const board of boards.filter((candidate) => APP_COUNT_BOARDS.has(candidate))) {
      await pruneOldDays(recording, board, oldestDay);
    }
  }

  const rising: RisingClimbRow[] = [];
  for (const window of TRENDING_WINDOWS) {
    signal.throwIfAborted();
    const startedAt = Date.now();
    const appCountBoards: BoardName[] = [];
    for (const board of synced) {
      const baselineStart = daysBefore(today, window.days + window.baselineDays);
      const gap = await boundedRead(reading, (reader) => longestRecordGap(reader, board, baselineStart, today));
      if (gap !== null && gap <= MAX_RECORD_GAP_DAYS) {
        appCountBoards.push(board);
      } else {
        log.warn(
          `[trending] ${board}: app counts ${gap === null ? 'do not reach back far enough' : `have a hole of ${gap} days`} ` +
            `for the ${window.days}-day window, using our logs only`,
        );
      }
    }
    rising.push(
      ...(await boundedRead(reading, (reader) => findRisingClimbs(reader, boards, window, today, appCountBoards))),
    );
    log.info(`[trending] ${window.days}-day window computed in ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
  }

  const results: ClimbTrendingBoardResult[] = [];
  for (const board of boards) {
    signal.throwIfAborted();
    const boardRising = rising.filter((row) => row.boardType === board);
    const trips = breakerTrips(boardRising);
    let stored = { written: 0, removed: 0 };
    if (trips.length > 0) {
      log.warn(`[trending] ${board}: breaker tripped, keeping the previous rows (${trips.join('; ')})`);
    } else {
      const rows = boardRising.map(({ activeClimbs: _activeClimbs, ...row }): RisingClimb => row);
      stored = await boundedWrite(recording, (transaction) => storeRising(transaction, board, rows, now));
    }
    const result: ClimbTrendingBoardResult = {
      board,
      recorded: recorded.get(board) ?? 0,
      rising: Object.fromEntries(
        TRENDING_WINDOWS.map(({ days }) => [days, boardRising.filter((row) => row.windowDays === days).length]),
      ),
      ...stored,
      breakerTripped: trips.length > 0,
    };
    results.push(result);
    log.info(
      `[trending] ${board}: ${TRENDING_WINDOWS.map(({ days }) => `${result.rising[days]} rising over ${days} days`).join(', ')}; ` +
        `${result.recorded} app counts recorded, ${result.written} rows written, ${result.removed} removed`,
    );
  }
  return results;
}
