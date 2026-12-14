import { and, asc, eq, gt, gte, lt, sql } from 'drizzle-orm';
import { boardseshTicks } from '@boardsesh/db/schema';
import { db } from '../../db/client';
import { parsePostgresUtcTimestamp } from '../../utils/postgres-timestamps';
import { LOGBOOK_IMPORT_FEW_TICKS_MAX } from './brands';
import type { LogbookImportOfferFacts } from './offer';

/**
 * Bounded reads of one climber's ticks for the logbook import offer, which the
 * app asks for at launch. `boardsesh_ticks` has no index on `origin` or
 * `created_at`, so a filter on either reads one heap page per tick. Every read
 * here is a LIMIT or a short loop of single-row index probes, so a climber with
 * thousands of ticks costs about as much as one with twelve. The one read of a
 * whole history (`readTickFacts` in offer.ts) runs only once these say an offer
 * is likely, and showing the offer closes it for good.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
/** One more than FEW_TICKS allows: a short page means the page is the whole logbook. */
export const OFFER_TICK_PAGE = LOGBOOK_IMPORT_FEW_TICKS_MAX + 1;
/** Board types are a short fixed list; this only stops a runaway loop. */
const MAX_BOARD_TYPE_PROBES = 32;

export type OfferTickRow = {
  origin: string;
  status: string;
  boardType: string;
  /** Naive UTC `YYYY-MM-DD HH:mm:ss[.ffffff]`, as Postgres prints it. */
  climbedAt: string;
  createdAt: string;
};

/** `climbed_at::date` of a naive Postgres timestamp. */
const utcDay = (timestamp: string) => timestamp.slice(0, 10);

/** A naive Postgres timestamp for a JS instant, for comparing with a `timestamp` column. */
export const naiveTimestamp = (instant: Date) => instant.toISOString().replace('T', ' ').replace('Z', '');

const timestampMs = (timestamp: string | null) => {
  const iso = parsePostgresUtcTimestamp(timestamp);
  return iso ? Date.parse(iso) : Number.NaN;
};

/**
 * The climber's oldest ticks by climbed date, at most OFFER_TICK_PAGE, through
 * (user_id, climbed_at). Imported history is usually older than anything
 * logged here, so an imported tick tends to turn up in this page.
 */
export async function readOldestTicks(userId: string): Promise<OfferTickRow[]> {
  return db
    .select({
      origin: boardseshTicks.origin,
      status: boardseshTicks.status,
      boardType: boardseshTicks.boardType,
      climbedAt: boardseshTicks.climbedAt,
      createdAt: boardseshTicks.createdAt,
    })
    .from(boardseshTicks)
    .where(eq(boardseshTicks.userId, userId))
    .orderBy(asc(boardseshTicks.climbedAt))
    .limit(OFFER_TICK_PAGE);
}

/**
 * The most frequent board type, a tie going to the first in `boardTypes`
 * order. Callers pass rows sorted the way `mode() WITHIN GROUP (ORDER BY
 * board_type)` sorts them, so both pick the same board.
 */
export function mostFrequentBoardType(counts: ReadonlyArray<{ boardType: string; count: number }>): string | null {
  let best: { boardType: string; count: number } | null = null;
  for (const entry of counts) {
    if (!best || entry.count > best.count) {
      best = entry;
    }
  }
  return best?.boardType ?? null;
}

/** The offer facts of a whole logbook held in memory (shorter than a page). */
export function factsFromRows(rows: readonly OfferTickRow[], accountCreatedAt: Date): LogbookImportOfferFacts {
  const counts = new Map<string, number>();
  let firstLogged: string | null = null;
  for (const row of rows) {
    counts.set(row.boardType, (counts.get(row.boardType) ?? 0) + 1);
    if (firstLogged === null || timestampMs(row.createdAt) < timestampMs(firstLogged)) {
      firstLogged = row.createdAt;
    }
  }
  const sortedCounts = [...counts]
    .map(([boardType, count]) => ({ boardType, count }))
    .sort((left, right) => (left.boardType < right.boardType ? -1 : 1));
  return {
    accountCreatedAt,
    tickCount: rows.length,
    sendCount: rows.filter((row) => row.status === 'flash' || row.status === 'send').length,
    climbingDays: new Set(rows.map((row) => utcDay(row.climbedAt))).size,
    firstLoggedAt: parsePostgresUtcTimestamp(firstLogged),
    // Rows come oldest climbed first.
    firstClimbedAt: parsePostgresUtcTimestamp(rows[0]?.climbedAt ?? null),
    mainBoardType: mostFrequentBoardType(sortedCounts),
  };
}

/**
 * Whether the climber climbed on at least `wanted` different UTC days. Starts
 * from the days in the oldest page, then jumps a day at a time: each step is
 * one probe of (user_id, climbed_at) for the first tick on a later date, so it
 * stops after `wanted` probes at most, however many ticks a day holds.
 */
export async function climbedOnAtLeastDays(
  userId: string,
  oldest: readonly OfferTickRow[],
  wanted: number,
): Promise<boolean> {
  const days = new Set(oldest.map((row) => utcDay(row.climbedAt)));
  let lastDay = oldest.length > 0 ? utcDay(oldest[oldest.length - 1].climbedAt) : null;
  while (lastDay !== null && days.size < wanted) {
    const nextDay = new Date(Date.parse(`${lastDay}T00:00:00.000Z`) + DAY_MS).toISOString().slice(0, 10);
    const [next] = await db
      .select({ climbedAt: boardseshTicks.climbedAt })
      .from(boardseshTicks)
      .where(and(eq(boardseshTicks.userId, userId), gte(boardseshTicks.climbedAt, `${nextDay} 00:00:00`)))
      .orderBy(asc(boardseshTicks.climbedAt))
      .limit(1);
    lastDay = next ? utcDay(next.climbedAt) : null;
    if (lastDay !== null) {
      days.add(lastDay);
    }
  }
  return days.size >= wanted;
}

/**
 * Whether any tick was logged (`created_at`) at or before `cutoff`, to the
 * millisecond the offer rule compares at. Exact, cheapest test first:
 *
 * 1. the oldest page, already read;
 * 2. the climber's least recent `updated_at`, one probe of
 *    (user_id, updated_at, id). Every writer stamps `updated_at` at or after
 *    `created_at`, so an old one means an old log. Only a hint: a yes is
 *    re-checked by the full read the offer then makes.
 * 3. otherwise every tick was touched after `cutoff`, and only a scan of them
 *    can answer. That is nearly always a climber in their first weeks here,
 *    so the scan covers those weeks of ticks and stops at the first old log.
 */
export async function loggedOnOrBefore(
  userId: string,
  oldest: readonly OfferTickRow[],
  cutoff: Date,
): Promise<boolean> {
  if (oldest.some((row) => timestampMs(row.createdAt) <= cutoff.getTime())) {
    return true;
  }
  // The rule truncates to milliseconds; a log a few microseconds past the
  // cutoff still counts, so compare against the next millisecond.
  const bound = naiveTimestamp(new Date(cutoff.getTime() + 1));
  const [leastRecent] = await db
    .select({ updatedAt: boardseshTicks.updatedAt })
    .from(boardseshTicks)
    .where(eq(boardseshTicks.userId, userId))
    .orderBy(asc(boardseshTicks.updatedAt))
    .limit(1);
  if (!leastRecent) {
    return false;
  }
  if (timestampMs(leastRecent.updatedAt) <= cutoff.getTime()) {
    return true;
  }
  const [oldLog] = await db
    .select({ one: sql`1` })
    .from(boardseshTicks)
    .where(and(eq(boardseshTicks.userId, userId), lt(boardseshTicks.createdAt, bound)))
    .limit(1);
  return oldLog !== undefined;
}

/**
 * The climber's distinct board types, smallest first: a loose index scan of
 * (user_id, board_type), one single-row probe per type.
 */
export async function readBoardTypes(userId: string): Promise<string[]> {
  const boardTypes: string[] = [];
  for (let probe = 0; probe < MAX_BOARD_TYPE_PROBES; probe += 1) {
    const previous = boardTypes.at(-1);
    const [next] = await db
      .select({ boardType: boardseshTicks.boardType })
      .from(boardseshTicks)
      .where(
        previous === undefined
          ? eq(boardseshTicks.userId, userId)
          : and(eq(boardseshTicks.userId, userId), gt(boardseshTicks.boardType, previous)),
      )
      .orderBy(asc(boardseshTicks.boardType))
      .limit(1);
    if (!next) {
      break;
    }
    boardTypes.push(next.boardType);
  }
  return boardTypes;
}

/** Ticks per board type, in `mode()`'s order, from (user_id, board_type) alone. */
export async function readBoardTypeCounts(userId: string) {
  const rows = await db
    .select({ boardType: boardseshTicks.boardType, count: sql<number>`count(*)::int` })
    .from(boardseshTicks)
    .where(eq(boardseshTicks.userId, userId))
    .groupBy(boardseshTicks.boardType)
    .orderBy(asc(boardseshTicks.boardType));
  return rows.map((row) => ({ boardType: row.boardType, count: Number(row.count) }));
}
