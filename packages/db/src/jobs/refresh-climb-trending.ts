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
 *   3. Per board, replace the stored rows, except on a layout and window where
 *      the breaker tripped.
 *
 * Reads go through `db`, every write batch through `transact`. A run cut off
 * anywhere leaves finished batches behind; folding a batch again writes
 * nothing, so the next run picks up where this one stopped. A board is marked
 * computed in the same batch as its rows.
 */
import { and, eq, not } from 'drizzle-orm';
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
  /** Rising climbs stored, unchanged ones included. */
  written: number;
  /** Rows of climbs that stopped rising. */
  removed: number;
  /** Too many climbs rose at once here, so these kept their rows and the old `computed_at` on them. */
  heldBack: HeldBackList[];
};

/** One list a reader can ask for: a layout over one window. */
type TrendingList = Pick<BoardClimbTrending, 'layoutId' | 'windowDays'>;

export type HeldBackList = TrendingList & { rising: number; limit: number };

function listKey({ layoutId, windowDays }: TrendingList): string {
  return `${layoutId}:${windowDays}`;
}

/** The layouts and windows where more climbs rose than a real week can explain. */
function findHeldBack(rising: readonly RisingClimbRow[]): HeldBackList[] {
  const lists = new Map<string, HeldBackList>();
  for (const { layoutId, windowDays, activeClimbs } of rising) {
    const key = listKey({ layoutId, windowDays });
    const list = lists.get(key) ?? { layoutId, windowDays, rising: 0, limit: risingBreakerThreshold(activeClimbs) };
    list.rising += 1;
    lists.set(key, list);
  }
  return [...lists.values()].filter((list) => list.rising > list.limit);
}

/**
 * Replace the board's stored rows with `rising`, and mark the board computed.
 * The lists in `heldBack` are left alone. Every stored row gets this run's
 * `computed_at`, changed or not: readers tell by it that its list is fresh.
 */
async function storeRising(
  transaction: JobDatabase,
  board: BoardName,
  rising: readonly RisingClimb[],
  heldBack: readonly TrendingList[],
  now: Date,
): Promise<{ written: number; removed: number }> {
  const previous = await transaction
    .delete(boardClimbTrending)
    .where(
      and(
        eq(boardClimbTrending.boardType, board),
        ...heldBack.map(({ layoutId, windowDays }) =>
          not(and(eq(boardClimbTrending.layoutId, layoutId), eq(boardClimbTrending.windowDays, windowDays))!),
        ),
      ),
    )
    .returning({
      layoutId: boardClimbTrending.layoutId,
      windowDays: boardClimbTrending.windowDays,
      climbUuid: boardClimbTrending.climbUuid,
    });
  for (let start = 0; start < rising.length; start += WRITE_BATCH) {
    await transaction
      .insert(boardClimbTrending)
      .values(rising.slice(start, start + WRITE_BATCH).map((row) => ({ ...row, computedAt: now })));
  }

  await transaction
    .insert(boardClimbTrendingRuns)
    .values({ boardType: board, computedAt: now })
    .onConflictDoUpdate({ target: boardClimbTrendingRuns.boardType, set: { computedAt: now } });
  const stillRising = new Set(rising.map((row) => `${listKey(row)}:${row.climbUuid}`));
  const removed = previous.filter((row) => !stillRising.has(`${listKey(row)}:${row.climbUuid}`));
  return { written: rising.length, removed: removed.length };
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
    const heldBack = findHeldBack(boardRising);
    const heldBackKeys = new Set(heldBack.map(listKey));
    const rows = boardRising
      .filter((row) => !heldBackKeys.has(listKey(row)))
      .map(({ activeClimbs: _activeClimbs, ...row }): RisingClimb => row);
    const stored = await boundedWrite(recording, (transaction) => storeRising(transaction, board, rows, heldBack, now));
    if (heldBack.length > 0) {
      const lists = heldBack.map(
        ({ layoutId, windowDays, rising: count, limit }) =>
          `layout ${layoutId}, ${windowDays} days: ${count} rising, limit ${limit}`,
      );
      log.warn(
        `[trending] ${board}: breaker tripped, keeping the previous rows of ${lists.join('; ')}. ` +
          `Stored ${stored.written} rows on its other layouts and windows`,
      );
    }
    const result: ClimbTrendingBoardResult = {
      board,
      recorded: recorded.get(board) ?? 0,
      rising: Object.fromEntries(
        TRENDING_WINDOWS.map(({ days }) => [days, boardRising.filter((row) => row.windowDays === days).length]),
      ),
      ...stored,
      heldBack,
    };
    results.push(result);
    log.info(
      `[trending] ${board}: ${TRENDING_WINDOWS.map(({ days }) => `${result.rising[days]} rising over ${days} days`).join(', ')}; ` +
        `${result.recorded} app counts recorded, ${result.written} rows written, ${result.removed} removed`,
    );
  }
  return results;
}
