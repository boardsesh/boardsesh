import type { ProfileTickFact } from './facts';

// Local calendar bucketing for the Profile summary. The summary is computed on
// the server for the viewer's phone, so "December" and "Tuesday" must be read
// in the viewer's IANA time zone, never in the server's or a device's.
// `Intl.DateTimeFormat` does the zone math (offsets, DST, zones ahead of and
// behind UTC); a missing or unknown zone reads as UTC.

const DATE_PREFIX = /^(\d{4})-(\d{2})-(\d{2})/;
const MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/;

// Every zone offset in use is a whole number of quarter hours, so local
// midnight always falls on a UTC quarter-hour boundary and every instant in one
// quarter hour has the same local date. Caching per quarter hour formats each
// session's timestamps once instead of once per tick.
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
  const dateByQuarterHour = new Map<number, string>();

  const dateOf = (epochMs: number): string => {
    const quarterHour = Math.floor(epochMs / QUARTER_HOUR_MS);
    const cached = dateByQuarterHour.get(quarterHour);
    if (cached !== undefined) {
      return cached;
    }
    const parts = formatter.formatToParts(quarterHour * QUARTER_HOUR_MS);
    const partValue = (type: 'year' | 'month' | 'day') => parts.find((part) => part.type === type)?.value ?? '';
    const date = `${partValue('year').padStart(4, '0')}-${partValue('month')}-${partValue('day')}`;
    dateByQuarterHour.set(quarterHour, date);
    return date;
  };

  return { timeZone: zone, dateOf };
}

/** The `YYYY-MM-DD` a string starts with, or null. */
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
