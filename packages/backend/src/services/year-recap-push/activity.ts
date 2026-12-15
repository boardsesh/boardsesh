import { and, asc, eq, gt, gte, inArray, lt, notExists, sql } from 'drizzle-orm';
import { withSerialPlan } from '@boardsesh/db/queries';
import {
  boardClimbAliases,
  boardClimbs,
  boardseshTicks,
  notificationDevices,
  userYearRecapPushes,
} from '@boardsesh/db/schema';
import { db } from '../../db/client';
import { logbookTickRowConditions } from '../../graphql/resolvers/ticks/logbook-visibility';
import {
  canonicalClimbUuid,
  climbAliasJoin,
  dayPrecision,
  visibleClimbJoin,
} from '../../graphql/resolvers/ticks/profile-summary/tick-facts';
import { yearRecapCountWindow } from './schedule';

/**
 * The reads behind the year recap push (docs/product/year-recap-push.md): who
 * could get it, and how big their year was.
 *
 * Cost, on `boardsesh_ticks` (docs/operations/postgres-query-costs.md): the
 * sweep never scans the table. It walks climbers with a live push token by
 * user id, a page at a time, leaving out anyone already claimed for the year.
 * For each it first asks whether the year holds `minSends` ticks at all, a
 * LIMIT through `boardsesh_ticks_user_climbed_at_idx` that reads at most
 * `minSends` index entries; most climbers stop there. Only a climber past that
 * gets the full count, one range scan of that index for the year's ticks with
 * a primary-key probe per tick into the alias and climb tables.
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

export type YearRecapActivity = { sends: number; climbingDays: number };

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
): Promise<YearRecapActivity> {
  const { from, to } = yearRecapCountWindow(year);
  const [row] = await withSerialPlan(executor, (transaction) =>
    transaction
      .select({
        sends: sql<number>`(count(DISTINCT (${ticks.boardType}, ${canonicalClimbUuid})) FILTER (WHERE ${isSend}))::int`,
        climbingDays: sql<number>`(count(DISTINCT ${tickDay}))::int`,
      })
      .from(ticks)
      .leftJoin(boardClimbAliases, climbAliasJoin)
      .leftJoin(boardClimbs, visibleClimbJoin(userId))
      .where(and(...logbookTickRowConditions(userId, userId), gte(ticks.climbedAt, from), lt(ticks.climbedAt, to))),
  );
  return { sends: Number(row?.sends ?? 0), climbingDays: Number(row?.climbingDays ?? 0) };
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
 * The next page of climbers with a live push token (active, lease not expired)
 * after `afterUserId`, in user id order, leaving out anyone already claimed for
 * `year`. A walk of `notification_devices_user_idx`; the claim check is one
 * primary-key probe per climber.
 */
export async function yearRecapCandidatePage(
  year: number,
  now: Date,
  afterUserId: string | null,
  pageSize: number,
  executor: Executor = db,
): Promise<string[]> {
  const rows = await executor
    .selectDistinct({ userId: notificationDevices.userId })
    .from(notificationDevices)
    .where(
      and(
        eq(notificationDevices.active, true),
        gt(notificationDevices.expiresAt, now),
        afterUserId === null ? undefined : gt(notificationDevices.userId, afterUserId),
        notExists(
          executor
            .select({ one: sql`1` })
            .from(userYearRecapPushes)
            .where(
              and(eq(userYearRecapPushes.userId, notificationDevices.userId), eq(userYearRecapPushes.recapYear, year)),
            ),
        ),
      ),
    )
    .orderBy(asc(notificationDevices.userId))
    .limit(pageSize);
  return rows.map(({ userId }) => userId);
}

/** Whether a climber's `year` clears `minSends`: the cheap tick count first, the full count only past it. */
export async function yearClearsMinSends(
  userId: string,
  year: number,
  minSends: number,
  executor: Executor = db,
): Promise<boolean> {
  if (!(await yearHoldsTicks(userId, year, minSends, executor))) {
    return false;
  }
  return (await readYearRecapActivity(userId, year, executor)).sends >= minSends;
}

/**
 * How many climbers would get the push for `year` at `minSends`: live push
 * token, not yet claimed, enough sends. The dry run's number
 * (scripts/year-recap-push-audience.ts). A count, never an id.
 */
export async function countYearRecapPushAudience(
  year: number,
  minSends: number,
  now: Date,
  executor: Executor = db,
  pageSize = 200,
): Promise<number> {
  let eligible = 0;
  let after: string | null = null;
  let page: string[];
  do {
    page = await yearRecapCandidatePage(year, now, after, pageSize, executor);
    for (const userId of page) {
      if (await yearClearsMinSends(userId, year, minSends, executor)) {
        eligible += 1;
      }
    }
    after = page.at(-1) ?? after;
  } while (page.length === pageSize);
  return eligible;
}
