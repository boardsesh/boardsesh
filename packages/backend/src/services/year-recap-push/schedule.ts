import { RECAP_MIN_SENDS } from '@boardsesh/profile-stats';

/**
 * When the year recap push may go out, which year it names, the hour each
 * climber gets it, and the bar a climber's year has to clear
 * (docs/product/year-recap-push.md). Pure: no clock, no database.
 */

/** Sends in the recap year a climber needs before the push: "a relatively large logbook". */
export const YEAR_RECAP_PUSH_DEFAULT_MIN_SENDS = 50;
/** The environment variable that overrides the default, a whole number. */
export const YEAR_RECAP_PUSH_MIN_SENDS_ENV = 'YEAR_RECAP_PUSH_MIN_SENDS';

/**
 * Every ten minutes, around the clock, in December and January only: each
 * climber's hour can be any hour. The sweep checks the window again itself, so
 * a run pg-boss fires late does nothing.
 */
export const YEAR_RECAP_PUSH_CRON = '*/10 * * 1,12 *';

/**
 * Where a climber's usual hour is unknown, the push goes out between these UTC
 * hours, [from, to): the evening in the UK and Europe, the afternoon in the
 * Americas, and 06:00 to 09:00 on Australia's east coast.
 */
export const YEAR_RECAP_PUSH_FALLBACK_HOURS_UTC = { from: 19, to: 22 } as const;

/** Ticks with a real time of day a climber's year needs before their usual hour is trusted. */
export const YEAR_RECAP_MIN_TIMED_TICKS = 10;

/** A climber under the bar is read again at most this often, and only once their logbook changed. */
export const YEAR_RECAP_RECHECK_MS = 24 * 60 * 60 * 1000;

/**
 * How far before the last check a tick write still counts as a change. A tick
 * row carries its transaction's start time, so one written while the check ran
 * can commit after it with an earlier `updated_at`.
 */
export const YEAR_RECAP_CHANGE_SLACK_MS = 60 * 60 * 1000;

/**
 * A queued delivery older than this is dropped, not sent late: the climber's
 * window is two hours, so a push held up past it would land at an hour nobody
 * chose for them.
 */
export const YEAR_RECAP_DELIVERY_TTL_MS = 3 * 60 * 60 * 1000;

/**
 * The recap year a push at `now` names: December announces the year that is
 * ending, January the one that just ended. Null from February to November.
 * Read in UTC.
 */
export function yearRecapPushYear(now: Date): number | null {
  const month = now.getUTCMonth();
  if (month === 11) {
    return now.getUTCFullYear();
  }
  return month === 0 ? now.getUTCFullYear() - 1 : null;
}

/**
 * Who is due at `now`: climbers whose usual hour is this UTC hour or the one
 * before it (a two-hour window, so a run that misses the first hour still lands
 * the same day; 23 is due at 00:00 too), and, inside the fallback hours,
 * climbers with no usual hour.
 */
export function yearRecapDueHours(now: Date): { hours: [number, number]; fallback: boolean } {
  const hour = now.getUTCHours();
  return {
    hours: [hour, (hour + 23) % 24],
    fallback: hour >= YEAR_RECAP_PUSH_FALLBACK_HOURS_UTC.from && hour < YEAR_RECAP_PUSH_FALLBACK_HOURS_UTC.to,
  };
}

/**
 * The UTC hour a climber usually logs at, from the count of their timed ticks
 * in each hour (index 0 to 23): the most common hour, the later one on a tie.
 * Null under YEAR_RECAP_MIN_TIMED_TICKS ticks. No time zone is needed: the UTC
 * hour someone logs at is the same instant of their day wherever they are.
 */
export function usualSendHourUtc(hourCounts: readonly number[]): number | null {
  let total = 0;
  let usual: number | null = null;
  let most = 0;
  for (let hour = 0; hour < 24; hour += 1) {
    const count = hourCounts[hour] ?? 0;
    total += count;
    if (count > 0 && count >= most) {
      most = count;
      usual = hour;
    }
  }
  return total >= YEAR_RECAP_MIN_TIMED_TICKS ? usual : null;
}

/**
 * The sends a year needs. `YEAR_RECAP_PUSH_MIN_SENDS` overrides the default
 * with a whole number. It never drops below RECAP_MIN_SENDS, the line under
 * which the app shows no year story, so every climber pushed has one to play.
 */
export function yearRecapPushMinSends(environment: Record<string, string | undefined> = process.env): number {
  const configured = environment[YEAR_RECAP_PUSH_MIN_SENDS_ENV]?.trim();
  const parsed = configured && /^\d+$/.test(configured) ? Number(configured) : YEAR_RECAP_PUSH_DEFAULT_MIN_SENDS;
  return Math.max(parsed, RECAP_MIN_SENDS);
}

/**
 * The `climbed_at` range a year's sends are counted in, `[from, to)`, as naive
 * UTC column strings: the instants inside `year` in every time zone (UTC−12 to
 * UTC+14), from 12:00 UTC on 1 January to 10:00 UTC on 31 December.
 *
 * The app counts the year in the phone's own zone. A tick inside this range is
 * in `year` wherever the phone is, and so is a day-precision tick (its reported
 * day is the instant's own date in the zone it was logged in; MoonBoard rows
 * sit at noon UTC on theirs). So the push's count is never more than the one
 * the year recap shows, and a climber it reaches always has a story to play.
 * It can be lower, by sends logged in the first or last hours of the year.
 */
export function yearRecapCountWindow(year: number): { from: string; to: string } {
  const yearKey = String(year).padStart(4, '0');
  return { from: `${yearKey}-01-01 12:00:00`, to: `${yearKey}-12-31 10:00:00` };
}
