import { and, asc, eq, gte, inArray, lte, or, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as dbSchema from '../../../schema/index';
import {
  SESSION_GAP_MS,
  expandReconciliationWindow,
  isReconciliationBoundary,
  type InferenceTick,
} from '@boardsesh/session-inference';
import { parseClimbedAt } from './timestamps';

/**
 * The transaction handle the caller already opened: the backend's tick mutations, or a
 * sync worker's import. Any drizzle Postgres transaction fits, the same shape
 * `src/queries/**` takes. Reconciliation runs inside that same transaction so a tick and
 * its session assignment commit together — v1 fired assignment after the insert and
 * outside the transaction, with the failure swallowed, so a hiccup left ticks unassigned
 * until the nightly cron caught them.
 */
export type ReconciliationTransaction = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

/**
 * How wide a slice of the climber's ticks to pull on the first attempt.
 *
 * Start with half a day either side, then widen until both the gap and whole-day
 * rules are bounded. Early/late climbing and midnight connections need wider reads.
 */
const INITIAL_RADIUS_MS = 12 * 60 * 60 * 1000;

/**
 * Give up widening after this many doublings (12h → 192h).
 *
 * Repeated midnight connections can join many days into one window. Stop after this
 * budget and let the caller reject the incomplete window rather than split history.
 */
const MAX_WIDENINGS = 4;

/**
 * How many separate runs one reconciliation may pull together because an inferred
 * session spans them. A removed bridge leaves exactly two; anything past this is a
 * legacy session so scattered that the caller should refuse the window instead.
 */
const MAX_RUN_WINDOWS = 8;

type LoadedWindow = {
  /** Ticks in the gap- and UTC-day-bounded window, ascending by climbedAt. */
  ticks: InferenceTick[];
  /** True when widening hit its ceiling and the window may still be clipped. */
  truncated: boolean;
};

function toInferenceTick(row: { id: bigint | number; climbedAt: string; sessionId: string | null }): InferenceTick {
  return {
    id: Number(row.id),
    climbedAt: parseClimbedAt(row.climbedAt).getTime(),
    sessionId: row.sessionId,
  };
}

/** Ascending by climbedAt, then id: the order the loader promises its callers. */
function inClimbOrder(ticks: Iterable<InferenceTick>): InferenceTick[] {
  return [...ticks].sort((first, second) => first.climbedAt - second.climbedAt || first.id - second.id);
}

/**
 * Load every tick in the runs around `touchedAt`, plus every run that shares an
 * inferred session with them.
 *
 * Removing or moving the tick that bridged two runs splits one session's ticks
 * across a gap. The far half sits outside the window around the old time, so on its
 * own the reconciler would never see it and both halves would keep the same session
 * id. Following the session's other ticks brings the far half in, so the split half
 * gets its own session and only the half holding the anchor keeps the old one, with
 * its votes and comments. Explicit sessions are not followed: assigned explicit
 * ticks never move, and a permanent session can span months.
 *
 * Each run is loaded on its own and the results are joined. Every run's edges are
 * reconciliation boundaries, so the ticks between two runs that the union skips are
 * more than eight hours from both, and the reconciler still draws complete runs.
 */
export async function loadReconciliationWindow(
  tx: ReconciliationTransaction,
  userId: string,
  touchedAt: Date,
): Promise<LoadedWindow> {
  const loadedTicks = new Map<number, InferenceTick>();
  let nextRunAt: number | null = touchedAt.getTime();

  for (let runWindows = 0; nextRunAt !== null; runWindows++) {
    if (runWindows === MAX_RUN_WINDOWS) {
      return { ticks: inClimbOrder(loadedTicks.values()), truncated: true };
    }
    const runWindow = await loadRunWindow(tx, userId, new Date(nextRunAt));
    for (const tick of runWindow.ticks) {
      loadedTicks.set(tick.id, tick);
    }
    if (runWindow.truncated) {
      return { ticks: inClimbOrder(loadedTicks.values()), truncated: true };
    }
    nextRunAt = await earliestSessionTickOutside(tx, userId, loadedTicks);
  }

  return { ticks: inClimbOrder(loadedTicks.values()), truncated: false };
}

/**
 * The earliest tick of an inferred session in play that the window has not loaded,
 * or null when every such session lies wholly inside it.
 *
 * "In play" matches the reconciler's own session lookup: sessions the loaded ticks
 * point at, and inferred sessions anchored on one of them.
 */
async function earliestSessionTickOutside(
  tx: ReconciliationTransaction,
  userId: string,
  loadedTicks: Map<number, InferenceTick>,
): Promise<number | null> {
  if (loadedTicks.size === 0) {
    return null;
  }
  const loadedTickIds = [...loadedTicks.keys()];
  const assignedSessionIds = [
    ...new Set([...loadedTicks.values()].map((tick) => tick.sessionId).filter((id): id is string => id !== null)),
  ];
  const sessionTicks = await tx
    .select({
      id: dbSchema.boardseshTicks.id,
      climbedAt: dbSchema.boardseshTicks.climbedAt,
      sessionId: dbSchema.boardseshTicks.sessionId,
    })
    .from(dbSchema.boardseshTicks)
    .innerJoin(dbSchema.boardSessions, eq(dbSchema.boardSessions.id, dbSchema.boardseshTicks.sessionId))
    .where(
      and(
        eq(dbSchema.boardseshTicks.userId, userId),
        eq(dbSchema.boardSessions.origin, 'inferred'),
        or(
          assignedSessionIds.length > 0 ? inArray(dbSchema.boardSessions.id, assignedSessionIds) : sql`false`,
          inArray(dbSchema.boardSessions.anchorTickId, loadedTickIds),
        ),
      ),
    );

  let earliest: number | null = null;
  for (const row of sessionTicks) {
    const tick = toInferenceTick(row);
    if (!loadedTicks.has(tick.id) && (earliest === null || tick.climbedAt < earliest)) {
      earliest = tick.climbedAt;
    }
  }
  return earliest;
}

/**
 * Load every tick belonging to the run(s) around `touchedAt`, bounded on both sides by
 * a >8h gap across different UTC days.
 *
 * Reconciliation is only correct over complete runs: a window that stops mid-run would
 * let it split that run in half. The obvious query — "everything within 12h" — cannot
 * promise that, because a long session can run past the edge. So this loads a block,
 * expands within it, and reloads wider if the expansion reached the block's boundary
 * with no gap to stop at.
 *
 * Load complete UTC days as well so old same-day inferred assignments include their
 * anchors when split. This is read padding, not a grouping override.
 */
async function loadRunWindow(tx: ReconciliationTransaction, userId: string, touchedAt: Date): Promise<LoadedWindow> {
  const centre = touchedAt.getTime();
  const dayStart = Date.UTC(touchedAt.getUTCFullYear(), touchedAt.getUTCMonth(), touchedAt.getUTCDate());
  const dayEnd = dayStart + 24 * 60 * 60 * 1000 - 1;
  let radius = INITIAL_RADIUS_MS;

  for (let attempt = 0; attempt <= MAX_WIDENINGS; attempt++) {
    // Load the complete touched day plus a gap on each side immediately, avoiding
    // an extra query for ordinary morning/evening ticks. Connected days can widen.
    const from = new Date(Math.min(centre - radius, dayStart - SESSION_GAP_MS - 1));
    const to = new Date(Math.max(centre + radius, dayEnd + SESSION_GAP_MS + 1));

    const rows = await tx
      .select({
        id: dbSchema.boardseshTicks.id,
        climbedAt: dbSchema.boardseshTicks.climbedAt,
        sessionId: dbSchema.boardseshTicks.sessionId,
      })
      .from(dbSchema.boardseshTicks)
      .where(
        and(
          eq(dbSchema.boardseshTicks.userId, userId),
          gte(dbSchema.boardseshTicks.climbedAt, from.toISOString()),
          lte(dbSchema.boardseshTicks.climbedAt, to.toISOString()),
        ),
      )
      .orderBy(asc(dbSchema.boardseshTicks.climbedAt), asc(dbSchema.boardseshTicks.id));

    const loaded = rows.map(toInferenceTick);
    if (loaded.length === 0) {
      return { ticks: [], truncated: false };
    }

    const windowTicks = expandReconciliationWindow(loaded, centre, centre);
    if (windowTicks.length === 0) {
      return { ticks: [], truncated: false };
    }

    // A safe edge needs both a >8h gap and a different UTC day. If either rule
    // could reach past the loaded block, widen before making any assignments.
    const clippedStart =
      windowTicks[0].id === loaded[0].id && !isReconciliationBoundary(from.getTime(), loaded[0].climbedAt);
    const lastLoaded = loaded[loaded.length - 1];
    const clippedEnd =
      windowTicks[windowTicks.length - 1].id === lastLoaded.id &&
      !isReconciliationBoundary(lastLoaded.climbedAt, to.getTime());

    if (!clippedStart && !clippedEnd) {
      return { ticks: windowTicks, truncated: false };
    }

    if (attempt === MAX_WIDENINGS) {
      return { ticks: windowTicks, truncated: true };
    }
    radius *= 2;
  }

  return { ticks: [], truncated: false };
}
