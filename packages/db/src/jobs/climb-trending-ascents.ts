/**
 * The first half of the trending job (refresh-climb-trending.ts): keep
 * `board_climb_ascent_days` up to date, one short write batch at a time.
 *
 * A write batch blocks the worker's heartbeat and holds locks until it commits
 * (docs/backend/background-workers.md), so the size of a batch is bounded and
 * a whole snapshot never is one. Finished batches stay, and an unfinished
 * backfill goes on at the newest day it recorded.
 */
import type { BoardName } from '@boardsesh/shared-schema';
import { boardClimbTrendingRuns } from '../schema/app/climb-trending';
import {
  currentCounts,
  discardAscentDay,
  foldAscentCounts,
  historyRangesSince,
  joinSnapshotParts,
  lastRecordedDay,
  pruneAscentDays,
  snapshotCounts,
  snapshotsInRange,
  splitIdRange,
  statsClimbRanges,
  statsHighWaterMark,
  WHOLE_BOARD,
  type HistorySnapshot,
} from '../queries/climb-trending';
import { boundedRead, boundedWrite } from './bounded-statements';
import type { JobDatabase, JobRunOptions } from './types';

/**
 * A board whose sync changed nothing for this long is not recorded. The hole
 * that leaves keeps the ascents that arrive together on its return from
 * reading as one good night.
 */
export const SYNCED_WITHIN_DAYS = 3;

/** History ids per write batch. Neighbours in the history are neighbours in the record, so this reads few pages. */
const SNAPSHOT_BATCH_IDS = BigInt(25_000);
/** Stats rows per write batch of a first run. These come in climb order, so each can cost a few pages of its own. */
const CURRENT_BATCH_ROWS = 2_000;
/** Every delete reads past the old rows that stay, so many small ones cost more than a few large ones. */
const DELETE_BATCH_ROWS = 50_000;

export type AscentRecording = Required<Pick<JobRunOptions, 'db' | 'signal' | 'transact' | 'log'>> & { today: string };

export function utcDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function daysBefore(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return utcDay(date);
}

/** Commit one batch and log what it did and how long it took. */
async function writeBatch(
  recording: AscentRecording,
  label: string,
  write: (transaction: JobDatabase) => Promise<number>,
): Promise<number> {
  const startedAt = Date.now();
  const rows = await boundedWrite(recording, write);
  recording.log.info(`[trending]   ${label}: ${rows} rows in ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
  return rows;
}

/** Run a bounded delete until it finds less than a full batch. */
async function deleteInBatches(
  recording: AscentRecording,
  label: string,
  remove: (transaction: JobDatabase, limit: number) => Promise<number>,
): Promise<void> {
  let removed: number;
  do {
    removed = await writeBatch(recording, label, (transaction) => remove(transaction, DELETE_BATCH_ROWS));
  } while (removed === DELETE_BATCH_ROWS);
}

export function pruneOldDays(recording: AscentRecording, board: BoardName, before: string): Promise<void> {
  return deleteInBatches(recording, `${board} days before ${before} removed`, (transaction, limit) =>
    pruneAscentDays(transaction, board, before, limit),
  );
}

/**
 * Fold the weekly snapshots into the record, oldest first. `resumeDay` is the
 * newest day an interrupted run recorded: the days before it are complete.
 */
async function backfill(
  recording: AscentRecording,
  board: BoardName,
  snapshots: readonly HistorySnapshot[],
  resumeDay: string | null,
): Promise<number> {
  const { today, log } = recording;
  if (resumeDay !== null) {
    log.info(`[trending] ${board}: going on with the backfill at ${resumeDay}`);
    // Not a snapshot, so an earlier day's run got part of the way through that
    // day's own counts. Half a day on record would halve what the rest may gain.
    if (resumeDay < today && !snapshots.some((snapshot) => snapshot.day === resumeDay)) {
      await deleteInBatches(recording, `${board} unfinished day ${resumeDay} removed`, (transaction, limit) =>
        discardAscentDay(transaction, board, resumeDay, limit),
      );
    }
  }
  let recorded = 0;
  const pending = snapshots.filter((snapshot) => resumeDay === null || snapshot.day >= resumeDay);
  for (const [index, snapshot] of pending.entries()) {
    const ranges = splitIdRange(snapshot, SNAPSHOT_BATCH_IDS);
    for (const [part, range] of ranges.entries()) {
      recorded += await writeBatch(
        recording,
        `${board} snapshot ${snapshot.day} (${index + 1} of ${pending.length}), part ${part + 1} of ${ranges.length}`,
        (transaction) => foldAscentCounts(transaction, board, snapshot.day, snapshotCounts(snapshot, range)),
      );
    }
  }
  return recorded;
}

/**
 * Fold the counts that changed since `since` as today's, and move the board's
 * mark with the last batch.
 *
 * After the first run this is one batch, on purpose. A day on record counts as
 * a finished day: half of one left by a failed night would give the climbs it
 * missed one day's allowance for two days of ascents (`foldAscentCounts`), and
 * hide a pause from `daily_since`. The first run may split its day, because
 * `backfill` removes an unfinished one.
 */
async function recordToday(recording: AscentRecording, board: BoardName, since: string | null): Promise<number> {
  const { today } = recording;
  const through = await boundedRead(recording, (db) => statsHighWaterMark(db, board));
  if (through === null) {
    return 0;
  }
  const previousDay = since === null ? null : await boundedRead(recording, (db) => lastRecordedDay(db, board, today));
  const unbroken = previousDay !== null && previousDay >= daysBefore(today, SYNCED_WITHIN_DAYS);
  const ranges =
    since === null
      ? await boundedRead(recording, (db) => statsClimbRanges(db, board, CURRENT_BATCH_ROWS))
      : [WHOLE_BOARD];
  let recorded = 0;
  for (const [part, range] of ranges.entries()) {
    recorded += await writeBatch(
      recording,
      `${board} counts of ${today}, part ${part + 1} of ${ranges.length}`,
      async (transaction) => {
        const written = await foldAscentCounts(transaction, board, today, currentCounts(board, since, range));
        if (part === ranges.length - 1) {
          await transaction
            .insert(boardClimbTrendingRuns)
            .values({ boardType: board, statsUpdatedThrough: through, dailySince: today })
            .onConflictDoUpdate({
              target: boardClimbTrendingRuns.boardType,
              set: { statsUpdatedThrough: through, ...(unbroken ? {} : { dailySince: today }) },
            });
        }
        return written;
      },
    );
  }
  return recorded;
}

/**
 * Bring `board_climb_ascent_days` up to today for `boards`. A board without a
 * mark in `readThrough` is backfilled from the weekly history since `oldestDay`
 * first. Returns the rows written per board.
 */
export async function recordAscents(
  recording: AscentRecording,
  boards: readonly BoardName[],
  readThrough: ReadonlyMap<string, string | null>,
  oldestDay: string,
): Promise<Map<BoardName, number>> {
  const { log, today } = recording;
  const resumeDays = new Map<BoardName, string | null>();
  for (const board of boards.filter((candidate) => !readThrough.get(candidate))) {
    const tomorrow = daysBefore(today, -1);
    resumeDays.set(board, await boundedRead(recording, (db) => lastRecordedDay(db, board, tomorrow)));
  }
  let snapshots: HistorySnapshot[] = [];
  if (resumeDays.size > 0) {
    const unbuilt = [...resumeDays.keys()];
    const startDays = [...resumeDays.values()].map((day) => (day !== null && day > oldestDay ? day : oldestDay));
    const [firstDay] = startDays.sort();
    log.info(`[trending] backfill of ${unbuilt.join(', ')}: looking for weekly snapshots since ${firstDay}`);
    const ranges = await boundedRead(recording, (db) => historyRangesSince(db, firstDay));
    const parts: HistorySnapshot[] = [];
    for (const [index, range] of ranges.entries()) {
      log.info(`[trending]   reading the weekly history, part ${index + 1} of ${ranges.length}`);
      parts.push(...(await boundedRead(recording, (db) => snapshotsInRange(db, unbuilt, firstDay, range))));
    }
    snapshots = joinSnapshotParts(parts);
  }

  const recorded = new Map<BoardName, number>();
  for (const board of boards) {
    const resumeDay = resumeDays.get(board);
    const backfilled =
      resumeDay === undefined
        ? 0
        : await backfill(
            recording,
            board,
            snapshots.filter((snapshot) => snapshot.boardType === board),
            resumeDay,
          );
    recorded.set(board, backfilled + (await recordToday(recording, board, readThrough.get(board) ?? null)));
  }
  return recorded;
}
