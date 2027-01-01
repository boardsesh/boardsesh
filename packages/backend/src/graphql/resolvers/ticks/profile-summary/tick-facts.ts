import { and, desc, eq, gte, lt, notInArray, sql, type SQL } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import { withSerialPlan } from '@boardsesh/db/queries';
import type { ProfileTickFact } from '@boardsesh/profile-stats';
import { db } from '../../../../db/client';
import { consensusDifficultyExpr } from '../../shared/sql-expressions';
import { historyCondition } from '../guest-preview';
import { logbookBoardJoin, logbookClimbJoinVisibility, logbookTickRowConditions } from '../logbook-visibility';

/**
 * Newest ticks read for one summary. Past it, "all time" means the newest
 * 20,000 ticks.
 *
 * The largest logbook in production held 10,915 ticks on 2026-12-14 (p99 2,090,
 * p99.9 5,781), so this does not bite today. It bounds what one request costs
 * when a logbook is far bigger, and anyone can make theirs bigger: one Aurora
 * import accepts 200 MB. At 100,000 ticks a summary took 1.8 s on a warm local
 * database, 1.1–1.4 s of it bucketing on the event loop, and about 200 MB of
 * heap. A fifth of that is the most an anonymous reader can make it cost.
 */
export const PROFILE_SUMMARY_MAX_TICKS = 20_000;

/** One visible tick: the builders' fact plus what the resolver needs beside it. */
export type ProfileFactRow = {
  fact: ProfileTickFact;
  /** Separate whole-history statistics from the individual events we may show. */
  showIndividual: boolean;
  boardDisplayName?: string | null;
  loggedDifficulty?: number | null;
  /** `boardsesh_ticks.board_id`: the wall it was logged on, for the top-send board art. */
  boardId: number | null;
  /** The climb row joined: it exists and the viewer may see it. Only such climbs get frames. */
  climbVisible: boolean;
  /** `board_climbs.is_hidden`: the community hid it. Counted, never put forward (climb-moderation.md). */
  climbIsHidden: boolean;
};

const ticks = dbSchema.boardseshTicks;
export const canonicalClimbUuid = sql<string>`COALESCE(${dbSchema.boardClimbAliases.canonicalUuid}, ${ticks.climbUuid})`;

// Dedup-merged climbs resolve to their canonical uuid, so a merged climb
// counts once and joins the canonical climb and stats rows. The year recap
// push counts through the same two joins (services/year-recap-push/activity.ts).
export const climbAliasJoin = and(
  eq(ticks.climbUuid, dbSchema.boardClimbAliases.aliasUuid),
  eq(dbSchema.boardClimbAliases.boardType, ticks.boardType),
)!;

export function visibleClimbJoin(viewerUserId: string | null): SQL {
  return and(
    sql`${canonicalClimbUuid} = ${dbSchema.boardClimbs.uuid}`,
    eq(dbSchema.boardClimbs.boardType, ticks.boardType),
    logbookClimbJoinVisibility(viewerUserId),
  )!;
}

// The tick's own grade, else the climb's consensus at the tick's angle: the
// `effective_difficulty` userTicks and userProfileStats compute.
const effectiveDifficulty = sql<number | null>`COALESCE(${ticks.difficulty}, ${consensusDifficultyExpr})`;

// The climber reported a calendar day, not an instant. A native day-precision
// tick counts only while `climbed_at` is still the instant the native writer
// accepted: an upstream sync may rewrite `climbed_at` and keep the precision
// (ascents.ts), and then the stored day no longer describes it. MoonBoard CSV
// imports are the only date-only origin; they are stored at noon UTC. Aurora,
// Kilter and JSON-export ticks carry real timestamps.
export const dayPrecision = sql<boolean>`COALESCE(
  (${ticks.reportingTimePrecision} = 'day' AND ${ticks.reportingClimbedAt} = ${ticks.climbedAt})
    OR ${ticks.origin} = 'moonboard_import',
  false
)`;

/**
 * The day a tick counts on, as the app's builders read it in UTC
 * (`tickLocalDate`): the reported day for a day-precision tick, else the
 * instant's UTC date.
 */
export const tickDay = sql<string>`CASE WHEN ${dayPrecision} THEN COALESCE(${ticks.reportingDate}, ${ticks.climbedAt}::date) ELSE ${ticks.climbedAt}::date END`;

/** A Postgres float that is not a number (some consensus grades are NaN) is no grade. */
function finiteOrNull(value: number | string | null): number | null {
  if (value == null) {
    return null;
  }
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

/**
 * A `climbed_at` range, `[from, to)`, as naive UTC column strings. Only the
 * recap share card passes one: it reads one month, and every tick that can land
 * in a month in any zone is within two days of it (zones are at most 14 hours
 * from UTC, a reported day must be the instant's own date in its zone, and
 * MoonBoard rows sit at noon UTC on theirs). The resolver passes none.
 */
export type ProfileFactsWindow = { from: string; to: string };

function windowConditions(window: ProfileFactsWindow | undefined): SQL[] {
  return window ? [gte(ticks.climbedAt, window.from), lt(ticks.climbedAt, window.to)] : [];
}

/**
 * Every tick of `userId` the viewer may see, as slim facts, in ONE select.
 *
 * The row filters and the climb join are the `userTicks` ones
 * (`logbook-visibility.ts`), across every board: tick privacy (the author's
 * audience, a private account's followers), spray walls, drafts, unlisted and
 * hidden-again climbs, and Aurora twins counted once. The plan walks
 * `boardsesh_ticks_user_climbed_at_idx` backwards for the one user, and each
 * join is a primary-key probe (alias, climb, stats at the tick's angle).
 * `withSerialPlan` for the same reason `userTicks` uses it: an unbounded read
 * over one logbook with three LEFT JOINs plans as a parallel hash join that
 * exhausts /dev/shm under concurrent profile loads (#4528).
 */
export async function selectProfileTickFacts(
  userId: string,
  viewerUserId: string | null,
  window?: ProfileFactsWindow,
  includeCharts = false,
  includeIndividual = true,
): Promise<ProfileFactRow[]> {
  const rows = await withSerialPlan(db, (tx) =>
    profileTickFactsQuery(tx, userId, viewerUserId, window, includeCharts, includeIndividual),
  );
  return rows.map(toFactRow);
}

/**
 * Whether the climber has ANY tick that came from somewhere else (an Aurora or
 * Kilter pull, an export or a MoonBoard import), on any board and any date. The
 * Profile's import hint asks this of the account, never of the scope on screen:
 * an empty December says nothing about a logbook brought over last year. One
 * indexed probe on the user's ticks that stops at the first match, and it does
 * not go through the 20,000-tick cap the facts read has.
 *
 * Not `recordFirstImportedTick` (@boardsesh/db, #8711), although both call a
 * tick from outside Boardsesh (not native, not comp) imported. That one is per brand and writes: it stamps
 * `user_logbook_imports.first_imported_at` once, from inside a writer's tick
 * transaction or the arrival sweep, for the arrival card. A logbook that came
 * over before the stamp existed has no row until a writer touches it again, so
 * the stamp cannot answer "anything imported, ever"; this read-only probe does.
 */
export async function hasImportedTicks(userId: string): Promise<boolean> {
  const [match] = await db
    .select({ uuid: ticks.uuid })
    .from(ticks)
    .where(and(eq(ticks.userId, userId), notInArray(ticks.origin, [...dbSchema.BOARDSESH_TICK_ORIGINS])))
    .limit(1);
  return match !== undefined;
}

/** The select alone, on any executor: the resolver's transaction, or a plan check. */
export function profileTickFactsQuery(
  executor: Pick<typeof db, 'select'>,
  userId: string,
  viewerUserId: string | null,
  window?: ProfileFactsWindow,
  includeCharts = false,
  includeIndividual = true,
) {
  const query = executor
    .select({
      uuid: ticks.uuid,
      showIndividual: includeIndividual ? sql<boolean>`${historyCondition(userId, viewerUserId)}` : sql<boolean>`false`,
      boardType: ticks.boardType,
      layoutId: dbSchema.boardClimbs.layoutId,
      climbUuid: canonicalClimbUuid,
      climbName: dbSchema.boardClimbs.name,
      joinedClimbUuid: dbSchema.boardClimbs.uuid,
      climbIsHidden: dbSchema.boardClimbs.isHidden,
      angle: ticks.angle,
      isMirror: ticks.isMirror,
      difficulty: effectiveDifficulty,
      loggedDifficulty: ticks.difficulty,
      boardDisplayName: includeCharts ? dbSchema.userBoards.name : sql<null>`NULL`,
      status: ticks.status,
      attemptCount: ticks.attemptCount,
      climbedAt: ticks.climbedAt,
      dayPrecision,
      reportingDate: ticks.reportingDate,
      sessionId: ticks.sessionId,
      origin: ticks.origin,
      boardId: ticks.boardId,
    })
    .from(ticks)
    .leftJoin(dbSchema.boardClimbAliases, climbAliasJoin)
    .leftJoin(dbSchema.boardClimbs, visibleClimbJoin(viewerUserId))
    .leftJoin(
      dbSchema.boardClimbStats,
      and(
        sql`${canonicalClimbUuid} = ${dbSchema.boardClimbStats.climbUuid}`,
        eq(ticks.boardType, dbSchema.boardClimbStats.boardType),
        eq(ticks.angle, dbSchema.boardClimbStats.angle),
      ),
    )
    .$dynamic();
  if (includeCharts) {
    query.leftJoin(dbSchema.userBoards, and(eq(ticks.boardType, 'spray'), logbookBoardJoin(viewerUserId)));
  }
  return query
    .where(and(...logbookTickRowConditions(userId, viewerUserId), ...windowConditions(window)))
    .orderBy(desc(ticks.climbedAt), desc(ticks.id))
    .limit(PROFILE_SUMMARY_MAX_TICKS);
}

type FactQueryRow = Awaited<ReturnType<typeof profileTickFactsQuery>>[number];

function toFactRow(row: FactQueryRow): ProfileFactRow {
  return {
    fact: {
      uuid: row.uuid,
      boardType: row.boardType,
      layoutId: row.layoutId ?? null,
      climbUuid: row.climbUuid,
      climbName: row.climbName ?? null,
      angle: row.angle,
      isMirror: row.isMirror ?? false,
      difficulty: finiteOrNull(row.difficulty),
      status: row.status,
      attemptCount: row.attemptCount,
      climbedAt: row.climbedAt,
      dayPrecision: row.dayPrecision === true,
      reportingDate: row.reportingDate ?? null,
      sessionId: row.sessionId ?? null,
      // The column no longer exists: #2663 folded inferred sessions into session_id.
      inferredSessionId: null,
      origin: row.origin,
    },
    boardId: row.boardId ?? null,
    showIndividual: row.showIndividual === true,
    boardDisplayName: row.boardDisplayName ?? null,
    loggedDifficulty: finiteOrNull(row.loggedDifficulty),
    climbVisible: row.joinedClimbUuid != null,
    climbIsHidden: row.climbIsHidden === true,
  };
}
