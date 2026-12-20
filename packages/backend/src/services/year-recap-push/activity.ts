import { and, eq, gt, gte, inArray, lt, sql } from 'drizzle-orm';
import { withSerialPlan } from '@boardsesh/db/queries';
import { boardClimbAliases, boardClimbs, boardseshTicks } from '@boardsesh/db/schema';
import { db } from '../../db/client';
import { logbookTickRowConditions } from '../../graphql/resolvers/ticks/logbook-visibility';
import {
  canonicalClimbUuid,
  climbAliasJoin,
  dayPrecision,
  visibleClimbJoin,
} from '../../graphql/resolvers/ticks/profile-summary/tick-facts';
import { usualSendHourUtc, yearRecapCountWindow } from './schedule';

/**
 * The tick reads behind the year recap push (docs/product/year-recap-push.md):
 * how big a climber's year was, the hour they usually log at, and whether their
 * logbook changed since the sweep last read it.
 *
 * Cost, on `boardsesh_ticks` (docs/operations/postgres-query-costs.md): nothing
 * here scans the table. `yearHoldsTicks` reads at most `minSends` entries of
 * `boardsesh_ticks_user_climbed_at_idx`, and most climbers stop there. Only a
 * climber past it gets the full read, one range scan of that index for the
 * year's ticks with a primary-key probe per tick into the alias and climb
 * tables; the hour comes out of that same read. `logbookChangedSince` is one
 * descent of `boardsesh_ticks_sync_cursor_idx`.
 */

/** The backend's client or a transaction on it, such as the push driver's validation read. */
type Executor = Parameters<typeof withSerialPlan>[0];

const ticks = boardseshTicks;
const isSend = inArray(ticks.status, ['flash', 'send']);

/**
 * The day a tick counts on, as the app's builders read it in UTC
 * (`tickLocalDate`): the reported day for a day-precision tick, else the
 * instant's UTC date.
 */
const tickDay = sql`CASE WHEN ${dayPrecision} THEN COALESCE(${ticks.reportingDate}, ${ticks.climbedAt}::date) ELSE ${ticks.climbedAt}::date END`;

/**
 * A tick whose time of day is real: logged in Boardsesh, not a day-precision
 * row. Imports are left out: a MoonBoard row sits at noon UTC, and an Aurora or
 * Kilter time says when it was logged upstream, in a zone nobody recorded.
 */
const timedTick = sql`(${ticks.origin} = 'native' AND NOT ${dayPrecision})`;

/** `climbed_at` is naive UTC (saveTick normalises it), so its hour is the UTC hour. */
const hourCounts = sql<number[]>`ARRAY[${sql.join(
  Array.from(
    { length: 24 },
    (_, hour) => sql`count(*) FILTER (WHERE ${timedTick} AND extract(hour FROM ${ticks.climbedAt})::int = ${hour})`,
  ),
  sql`, `,
)}]::int[]`;

export type YearRecapActivity = { sends: number; climbingDays: number };
/** The year's activity, and how many of its timed ticks fell in each UTC hour (index 0 to 23). */
export type YearRecapReading = YearRecapActivity & { hourCounts: number[] };

/**
 * One climber's sends and climbing days in `year`, counted the way the year
 * recap counts them (`buildYearRecap` over `selectProfileTickFacts`): the
 * logbook's own row filters as the climber reads it (Aurora twins once, spray
 * visibility), a send is a distinct climb on a board type with merged climbs
 * resolved to their canonical uuid, flash or send, imported ticks included,
 * and a climbing day is a distinct day with any tick, attempts included.
 * Read over `yearRecapCountWindow(year)`, so neither number is ever more than
 * the recap shows. Days are read in UTC; the app reads them in the phone's zone.
 */
export async function readYearRecapActivity(
  userId: string,
  year: number,
  executor: Executor = db,
): Promise<YearRecapReading> {
  const { from, to } = yearRecapCountWindow(year);
  const [row] = await withSerialPlan(executor, (transaction) =>
    transaction
      .select({
        sends: sql<number>`(count(DISTINCT (${ticks.boardType}, ${canonicalClimbUuid})) FILTER (WHERE ${isSend}))::int`,
        climbingDays: sql<number>`(count(DISTINCT ${tickDay}))::int`,
        hourCounts,
      })
      .from(ticks)
      .leftJoin(boardClimbAliases, climbAliasJoin)
      .leftJoin(boardClimbs, visibleClimbJoin(userId))
      .where(and(...logbookTickRowConditions(userId, userId), gte(ticks.climbedAt, from), lt(ticks.climbedAt, to))),
  );
  return {
    sends: Number(row?.sends ?? 0),
    climbingDays: Number(row?.climbingDays ?? 0),
    hourCounts: Array.from({ length: 24 }, (_, hour) => Number(row?.hourCounts?.[hour] ?? 0)),
  };
}

/**
 * Whether `year` holds at least `minTicks` ticks of any status: a year with
 * fewer cannot have `minTicks` sends. An index-only read of at most `minTicks`
 * entries of (user_id, climbed_at), so the many climbers far under the bar
 * cost a few pages each.
 */
export async function yearHoldsTicks(
  userId: string,
  year: number,
  minTicks: number,
  executor: Executor = db,
): Promise<boolean> {
  const { from, to } = yearRecapCountWindow(year);
  const rows = await executor
    .select({ one: sql`1` })
    .from(ticks)
    .where(and(eq(ticks.userId, userId), gte(ticks.climbedAt, from), lt(ticks.climbedAt, to)))
    .limit(1)
    .offset(Math.max(minTicks - 1, 0));
  return rows.length > 0;
}

/**
 * Whether any of the climber's ticks was written after `since`: a new tick, an
 * import, an edit. `updated_at` is the offline sync cursor, so every writer
 * moves it. A deleted tick does not show, and needs not: it cannot lift a year
 * over the bar.
 */
export async function logbookChangedSince(userId: string, since: Date, executor: Executor = db): Promise<boolean> {
  const rows = await executor
    .select({ one: sql`1` })
    .from(ticks)
    .where(and(eq(ticks.userId, userId), gt(ticks.updatedAt, since.toISOString())))
    .limit(1);
  return rows.length > 0;
}

/** What a read of a climber's year found: its sends (null under the tick probe) and their usual UTC hour. */
export type YearRecapStanding = { sends: number | null; sendHourUtc: number | null };

/** A climber's year against `minSends`: the cheap tick probe first, the full read (and the hour) only past it. */
export async function readYearRecapStanding(
  userId: string,
  year: number,
  minSends: number,
  executor: Executor = db,
): Promise<YearRecapStanding> {
  if (!(await yearHoldsTicks(userId, year, minSends, executor))) {
    return { sends: null, sendHourUtc: null };
  }
  const reading = await readYearRecapActivity(userId, year, executor);
  return { sends: reading.sends, sendHourUtc: usualSendHourUtc(reading.hourCounts) };
}
