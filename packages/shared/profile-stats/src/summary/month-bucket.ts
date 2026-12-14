import type { ProfileTickFact } from './facts';

// Local calendar bucketing for the Profile summary. The summary is computed on
// the server for the viewer's phone, so "December" and "Tuesday" must be read
// in the viewer's IANA time zone, never in the server's or a device's.
// `Intl.DateTimeFormat` does the zone math (offsets, DST, zones ahead of and
// behind UTC); a missing or unknown zone reads as UTC.

const DATE_PREFIX = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])/;
const MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/;

// Local dates are cached per UTC quarter hour, so a session's ticks are
// formatted a couple of times instead of once each. Every zone offset in use
// today is a whole number of quarter hours, so local midnight falls on a
// quarter-hour boundary. Not every zone `Intl` accepts does: an offset zone
// such as `+05:37`, or Newfoundland, whose clocks changed at 00:01 until 2011.
// So a quarter hour is cached only when its first and last millisecond read the
// same date; otherwise each instant in it is formatted on its own. That misses
// only a date that changes and changes back inside one quarter hour, which takes
// an off-quarter midnight and a clock change in the same 15 minutes.
const QUARTER_HOUR_MS = 15 * 60 * 1000;

export type LocalCalendar = {
  /** The zone actually used: the requested one, or `UTC` when it was missing or unknown. */
  timeZone: string;
  /** The local calendar date, `YYYY-MM-DD`, of an epoch-millisecond instant. */
  dateOf: (epochMs: number) => string;
};

/** The requested zone when `Intl` knows it, else `UTC`. */
export function resolveTimeZone(timeZone: string | null | undefined): string {
  if (!timeZone) {
    return 'UTC';
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return timeZone;
  } catch (error) {
    if (error instanceof RangeError) {
      return 'UTC';
    }
    throw error;
  }
}

export function createLocalCalendar(timeZone?: string | null): LocalCalendar {
  const zone = resolveTimeZone(timeZone);
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const formatDate = (epochMs: number): string => {
    const parts = formatter.formatToParts(epochMs);
    const partValue = (type: 'year' | 'month' | 'day') => parts.find((part) => part.type === type)?.value ?? '';
    return `${partValue('year').padStart(4, '0')}-${partValue('month')}-${partValue('day')}`;
  };
  // Null marks a quarter hour the local date changes inside.
  const dateByQuarterHour = new Map<number, string | null>();

  const dateOf = (epochMs: number): string => {
    const quarterHour = Math.floor(epochMs / QUARTER_HOUR_MS);
    let cached = dateByQuarterHour.get(quarterHour);
    if (cached === undefined) {
      const startMs = quarterHour * QUARTER_HOUR_MS;
      const startDate = formatDate(startMs);
      cached = startDate === formatDate(startMs + QUARTER_HOUR_MS - 1) ? startDate : null;
      dateByQuarterHour.set(quarterHour, cached);
    }
    return cached ?? formatDate(epochMs);
  };

  return { timeZone: zone, dateOf };
}

/** The `YYYY-MM-DD` a string starts with, or null when it starts with none (month 01–12, day 01–31). */
function datePrefixOf(value: string | null): string | null {
  const match = value ? DATE_PREFIX.exec(value) : null;
  return match ? `${match[1]}-${match[2]}-${match[3]}` : null;
}

/**
 * The local day a tick belongs to. An instant is read in the calendar's zone. A
 * day-precision tick keeps the day the climber reported — `reportingDate`, else
 * the day written in `climbedAt` — so a date-only import stored at noon UTC is
 * not pushed into the next day in Auckland or the previous one in Honolulu.
 */
export function tickLocalDate(
  fact: Pick<ProfileTickFact, 'climbedAt' | 'dayPrecision' | 'reportingDate'>,
  climbedMs: number,
  calendar: LocalCalendar,
): string {
  if (fact.dayPrecision) {
    const reportedDay = datePrefixOf(fact.reportingDate) ?? datePrefixOf(fact.climbedAt);
    if (reportedDay) {
      return reportedDay;
    }
  }
  return calendar.dateOf(climbedMs);
}

/** `YYYY-MM` of a `YYYY-MM-DD` date. */
export function monthOfDate(date: string): string {
  return date.slice(0, 7);
}

/** The calendar year of a `YYYY-MM` month or `YYYY-MM-DD` date. */
export function yearOf(monthOrDate: string): number {
  return Number(monthOrDate.slice(0, 4));
}

export function isMonthKey(value: unknown): value is string {
  return typeof value === 'string' && MONTH_KEY.test(value);
}

/** `month` moved by `offset` months: `shiftMonth('2026-01', -1)` is `2025-12`. */
export function shiftMonth(month: string, offset: number): string {
  const monthIndex = yearOf(month) * 12 + (Number(month.slice(5, 7)) - 1) + offset;
  const year = Math.floor(monthIndex / 12);
  const monthNumber = monthIndex - year * 12 + 1;
  return `${String(year).padStart(4, '0')}-${String(monthNumber).padStart(2, '0')}`;
}

// Calendar-date arithmetic on `YYYY-MM-DD` strings. The dates are already
// local, so this counts whole days with no zone and no DST: a week that loses or
// gains an hour is still seven dates.

const DAY_MS = 24 * 60 * 60 * 1000;

function epochDayOf(date: string): number {
  const utcDate = new Date(0);
  // setUTCFullYear, unlike Date.UTC, keeps years 0-99 as written.
  utcDate.setUTCFullYear(yearOf(date), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));
  return Math.round(utcDate.getTime() / DAY_MS);
}

function dateOfEpochDay(epochDay: number): string {
  const utcDate = new Date(epochDay * DAY_MS);
  const year = String(utcDate.getUTCFullYear()).padStart(4, '0');
  const month = String(utcDate.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}-${String(utcDate.getUTCDate()).padStart(2, '0')}`;
}

/** `date` moved by `days` calendar days: `addDays('2026-12-31', 1)` is `2027-01-01`. */
export function addDays(date: string, days: number): string {
  return dateOfEpochDay(epochDayOf(date) + days);
}

/** The Monday of `date`'s ISO week (Monday to Sunday), the week `buildWeekSummary` and the heatmap use. */
export function isoWeekStartOf(date: string): string {
  const epochDay = epochDayOf(date);
  // 1970-01-01, epoch day 0, was a Thursday: three days after a Monday.
  const daysSinceMonday = (((epochDay + 3) % 7) + 7) % 7;
  return dateOfEpochDay(epochDay - daysSinceMonday);
}

/** The last calendar date of a `YYYY-MM` month. */
export function lastDateOfMonth(month: string): string {
  return addDays(`${shiftMonth(month, 1)}-01`, -1);
}
