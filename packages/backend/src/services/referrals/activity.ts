import { and, eq, gte, lt, sql } from 'drizzle-orm';
import { rowsFromResult } from '@boardsesh/db/client';
import { boardClimbEvents, boardseshTicks } from '@boardsesh/db/schema';
import { db } from '../../db/client';
import {
  REPORTING_OFFSET_ENVELOPE_HOURS,
  reportingCivilPeriodsSql,
} from '../../graphql/resolvers/social/gym-reporting-calendar';
import { parsePostgresUtcTimestamp } from '../../utils/postgres-timestamps';

const DAY = 24 * 60 * 60 * 1000;
const DATE_PADDING = DAY + 2 * REPORTING_OFFSET_ENVELOPE_HOURS * 60 * 60 * 1000;
const MAX_DATES = 128;

type CalendarDay = { date: string; zone: string };
type Occurrence = { first: number; last: number };

/**
 * Project all distinct date-only logs together, only when needed. Reuse the
 * gym report's PostgreSQL clock so repeated midnights and 23/25 hour days
 * have the same bounds in both products. Unknown dates stay unqualified.
 */
async function readCalendarDays(days: CalendarDay[]): Promise<Map<string, Occurrence>> {
  const result = new Map<string, Occurrence>();
  if (days.length === 0) {
    return result;
  }
  const calendar = reportingCivilPeriodsSql(
    sql`SELECT zone, date::timestamp AS wall_start, (date + 1)::timestamp AS wall_end, 1 AS weight
        FROM jsonb_to_recordset(${JSON.stringify(days.slice(0, MAX_DATES))}::jsonb) AS days(date date, zone text)`,
    { sampleBudget: MAX_DATES * 100 },
  );
  const rows = rowsFromResult<{ date: string; zone: string; start: string; end: string }>(
    await db.execute(sql`
      SELECT zone, wall_start::date::text AS date,
        extract(epoch FROM lower(range_merge(spans))) * 1000 AS start,
        extract(epoch FROM upper(range_merge(spans))) * 1000 AS end
      FROM (${calendar}) AS calendar WHERE NOT isempty(spans)`),
  );
  for (const row of rows) {
    result.set(`${row.date}/${row.zone}`, { first: Number(row.start), last: Number(row.end) - 1 });
  }
  return result;
}

/** A day is proof only when every possible occurrence would qualify. */
export function qualifyActivity(
  occurrences: readonly Occurrence[],
  signedUpAt: Date,
  now: Date,
  unknownTiming = false,
) {
  const start = signedUpAt.getTime();
  const activationEnd = start + 7 * DAY;
  const retentionEnd = start + 28 * DAY;
  const through = Math.min(now.getTime(), retentionEnd - 1);
  // Use the earliest guaranteed occurrence for each target. A late offline
  // sync may shift activation earlier and qualify an already-seen return.
  let activated = Infinity;
  let possibleActivation = Infinity;
  for (const occurrence of occurrences) {
    if (occurrence.last < start || occurrence.first >= activationEnd || occurrence.first > through) {
      continue;
    }
    possibleActivation = Math.min(possibleActivation, Math.max(start, occurrence.first));
    if (occurrence.first >= start && occurrence.last < activationEnd && occurrence.last <= through) {
      activated = Math.min(activated, occurrence.last);
    }
  }

  let retained = Infinity;
  let possibleReturn = false;
  for (const occurrence of occurrences) {
    if (occurrence.first > through || occurrence.last < possibleActivation + DAY) {
      continue;
    }
    possibleReturn = true;
    if (occurrence.first >= activated + DAY && occurrence.last <= through) {
      retained = Math.min(retained, occurrence.last);
    }
  }
  return {
    activatedAt: Number.isFinite(activated) ? new Date(activated) : null,
    retainedAt: Number.isFinite(retained) ? new Date(retained) : null,
    needsReview:
      !Number.isFinite(retained) &&
      (unknownTiming || possibleReturn || (!Number.isFinite(activated) && Number.isFinite(possibleActivation))),
  };
}

export async function readReferralActivity(userId: string, signedUpAt: Date, now: Date) {
  const start = signedUpAt.getTime();
  const end = Math.min(start + 28 * DAY, now.getTime() + 1);
  const ticks = boardseshTicks;
  const logs = await db
    .select({
      at: ticks.climbedAt,
      precision: ticks.reportingTimePrecision,
      day: ticks.reportingDate,
      zone: ticks.reportingDateTimeZone,
      unchanged: eq(ticks.reportingClimbedAt, ticks.climbedAt),
    })
    .from(ticks)
    .where(
      and(
        eq(ticks.userId, userId),
        eq(ticks.origin, 'native'),
        gte(ticks.climbedAt, new Date(start - DATE_PADDING).toISOString()),
        lt(ticks.climbedAt, new Date(end + DATE_PADDING).toISOString()),
      ),
    );
  const displays = await db
    .select({ at: boardClimbEvents.confirmedAt })
    .from(boardClimbEvents)
    .where(
      and(
        eq(boardClimbEvents.userId, userId),
        eq(boardClimbEvents.source, 'boardsesh'),
        gte(boardClimbEvents.confirmedAt, signedUpAt.toISOString()),
        lt(boardClimbEvents.confirmedAt, new Date(end).toISOString()),
      ),
    );

  const days = new Map<string, CalendarDay>();
  for (const log of logs) {
    if (log.precision === 'day' && log.unchanged && log.day && log.zone) {
      days.set(`${log.day}/${log.zone}`, { date: log.day, zone: log.zone });
    }
  }
  const calendar = await readCalendarDays([...days.values()]);
  let unknownTiming = false;
  const occurrences: Occurrence[] = [];
  for (const { at } of displays) {
    const timestamp = parsePostgresUtcTimestamp(at);
    if (timestamp) {
      const instant = Date.parse(timestamp);
      occurrences.push({ first: instant, last: instant });
    }
  }
  for (const entry of logs) {
    const timestamp = parsePostgresUtcTimestamp(entry.at);
    if (!timestamp) {
      unknownTiming = true;
      continue;
    }
    const at = Date.parse(timestamp);
    if (entry.precision) {
      // An upstream rewrite can keep origin=native but invalidate the clock.
      if (!entry.unchanged) {
        unknownTiming ||= at >= start && at < end;
        continue;
      }
      if (entry.precision === 'day') {
        const span = calendar.get(`${entry.day}/${entry.zone}`);
        if (span && at >= span.first && at <= span.last) {
          occurrences.push(span);
        } else {
          unknownTiming = true;
        }
        continue;
      }
    }
    // Native writers without reporting metadata still store a UTC instant.
    occurrences.push({ first: at, last: at });
  }

  return qualifyActivity(occurrences, signedUpAt, now, unknownTiming);
}
