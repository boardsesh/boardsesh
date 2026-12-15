import { and, asc, eq, exists, gt, gte, inArray, isNotNull, isNull, lt, lte, notExists, or, sql } from 'drizzle-orm';
import type { withSerialPlan } from '@boardsesh/db/queries';
import { notificationDevices, userYearRecapPushes } from '@boardsesh/db/schema';
import { db } from '../../db/client';
import { logbookChangedSince, readYearRecapStanding, type YearRecapStanding } from './activity';
import { YEAR_RECAP_CHANGE_SLACK_MS, YEAR_RECAP_RECHECK_MS, yearRecapDueHours } from './schedule';

/**
 * The sweep's memory of each climber's year (`user_year_recap_pushes`,
 * docs/product/year-recap-push.md): who to read, what the read found, and who
 * is due a push this hour. Small tables only; the tick reads are in activity.ts.
 */

type Executor = Parameters<typeof withSerialPlan>[0];

const standings = userYearRecapPushes;

/** A live push token: active, lease not expired. */
function livePhone(now: Date) {
  return and(eq(notificationDevices.active, true), gt(notificationDevices.expiresAt, now));
}

export type YearRecapCheckCandidate = { userId: string; checkedAt: Date | null };

/**
 * The next page of climbers with a live push token, in user id order after
 * `afterUserId`, whose `year` needs a read: never read, or read under the bar
 * at least YEAR_RECAP_RECHECK_MS ago and not claimed. A climber already over
 * the bar is not read again; the push recounts at send time.
 */
export async function yearRecapClimbersToCheck(
  year: number,
  now: Date,
  minSends: number,
  afterUserId: string | null,
  pageSize: number,
  executor: Executor = db,
): Promise<YearRecapCheckCandidate[]> {
  const rows = await executor
    .selectDistinct({ userId: notificationDevices.userId, checkedAt: standings.checkedAt })
    .from(notificationDevices)
    .leftJoin(standings, and(eq(standings.userId, notificationDevices.userId), eq(standings.recapYear, year)))
    .where(
      and(
        livePhone(now),
        afterUserId === null ? undefined : gt(notificationDevices.userId, afterUserId),
        or(
          isNull(standings.userId),
          and(
            isNull(standings.claimedAt),
            or(isNull(standings.sends), lt(standings.sends, minSends)),
            lte(standings.checkedAt, new Date(now.getTime() - YEAR_RECAP_RECHECK_MS)),
          ),
        ),
      ),
    )
    .orderBy(asc(notificationDevices.userId))
    .limit(pageSize);
  return rows;
}

/** Write what a read found. A claimed row is left as it is. */
export async function recordYearRecapCheck(
  userId: string,
  year: number,
  now: Date,
  { sends, sendHourUtc }: YearRecapStanding,
  executor: Executor = db,
): Promise<void> {
  await executor
    .insert(standings)
    .values({ userId, recapYear: year, checkedAt: now, sends, sendHourUtc })
    .onConflictDoUpdate({
      target: [standings.userId, standings.recapYear],
      set: { checkedAt: now, sends, sendHourUtc },
      where: isNull(standings.claimedAt),
    });
}

/**
 * Read one climber's year and remember it. A climber read before is counted
 * again only if a tick was written since that read (less a slack for writes in
 * flight at the time); otherwise only the read time moves.
 */
export async function checkYearRecapClimber(
  { userId, checkedAt }: YearRecapCheckCandidate,
  year: number,
  now: Date,
  minSends: number,
): Promise<void> {
  if (checkedAt && !(await logbookChangedSince(userId, new Date(checkedAt.getTime() - YEAR_RECAP_CHANGE_SLACK_MS)))) {
    await db
      .update(standings)
      .set({ checkedAt: now })
      .where(and(eq(standings.userId, userId), eq(standings.recapYear, year), isNull(standings.claimedAt)));
    return;
  }
  await recordYearRecapCheck(userId, year, now, await readYearRecapStanding(userId, year, minSends));
}

/**
 * Climbers due the push at `now`: read over the bar, not claimed, a live push
 * token, and their usual hour is this UTC hour or the one before (no usual
 * hour: inside the fallback hours). In user id order, at most `limit`.
 */
export async function dueYearRecapClimbers(
  year: number,
  now: Date,
  minSends: number,
  limit: number,
  executor: Executor = db,
): Promise<string[]> {
  const { hours, fallback } = yearRecapDueHours(now);
  const rows = await executor
    .select({ userId: standings.userId })
    .from(standings)
    .where(
      and(
        eq(standings.recapYear, year),
        isNull(standings.claimedAt),
        gte(standings.sends, minSends),
        or(inArray(standings.sendHourUtc, hours), fallback ? isNull(standings.sendHourUtc) : undefined),
        exists(
          executor
            .select({ one: sql`1` })
            .from(notificationDevices)
            .where(and(eq(notificationDevices.userId, standings.userId), livePhone(now))),
        ),
      ),
    )
    .orderBy(asc(standings.userId))
    .limit(limit);
  return rows.map(({ userId }) => userId);
}

/** The dry run's buckets: climbers per usual UTC hour (index 0 to 23), and those sent in the fallback hours. */
export type YearRecapAudience = { eligible: number; byHourUtc: number[]; fallback: number };

/**
 * How many climbers would get the push for `year` at `minSends`, and at which
 * hour: live push token, not yet claimed, enough sends, read fresh (the
 * sweep's memory is not used or written). The dry run's numbers
 * (scripts/year-recap-push-audience.ts). Counts, never an id.
 */
export async function countYearRecapPushAudience(
  year: number,
  minSends: number,
  now: Date,
  executor: Executor = db,
  pageSize = 200,
): Promise<YearRecapAudience> {
  const audience: YearRecapAudience = { eligible: 0, byHourUtc: Array.from({ length: 24 }, () => 0), fallback: 0 };
  let after: string | null = null;
  let page: string[];
  do {
    const rows = await executor
      .selectDistinct({ userId: notificationDevices.userId })
      .from(notificationDevices)
      .where(
        and(
          livePhone(now),
          after === null ? undefined : gt(notificationDevices.userId, after),
          notExists(
            executor
              .select({ one: sql`1` })
              .from(standings)
              .where(
                and(
                  eq(standings.userId, notificationDevices.userId),
                  eq(standings.recapYear, year),
                  isNotNull(standings.claimedAt),
                ),
              ),
          ),
        ),
      )
      .orderBy(asc(notificationDevices.userId))
      .limit(pageSize);
    page = rows.map(({ userId }) => userId);
    for (const userId of page) {
      const { sends, sendHourUtc } = await readYearRecapStanding(userId, year, minSends, executor);
      if (sends === null || sends < minSends) {
        continue;
      }
      audience.eligible += 1;
      if (sendHourUtc === null) {
        audience.fallback += 1;
      } else {
        audience.byHourUtc[sendHourUtc] += 1;
      }
    }
    after = page.at(-1) ?? after;
  } while (page.length === pageSize);
  return audience;
}
