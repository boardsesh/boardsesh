import { RECAP_MIN_SENDS } from '@boardsesh/profile-stats';

/**
 * When the year recap push may go out, which year it names, and the bar a
 * climber's year has to clear (docs/product/year-recap-push.md). Pure: no
 * clock, no database.
 */

/** Sends in the recap year a climber needs before the push: "a relatively large logbook". */
export const YEAR_RECAP_PUSH_DEFAULT_MIN_SENDS = 50;
/** The environment variable that overrides the default, a whole number. */
export const YEAR_RECAP_PUSH_MIN_SENDS_ENV = 'YEAR_RECAP_PUSH_MIN_SENDS';

/**
 * Sends are announced only between these UTC hours, [from, to). Boardsesh has
 * no climber's time zone to aim at, so this is one fixed window: 19:00 to 22:00
 * UTC is the evening in the UK and Europe, the afternoon in the Americas and
 * 06:00 to 09:00 on Australia's east coast.
 */
export const YEAR_RECAP_PUSH_SEND_HOURS_UTC = { from: 19, to: 22 } as const;

/**
 * Every ten minutes inside the send hours, in December and January only. The
 * sweep checks the window again itself, so a run pg-boss fires late does nothing.
 */
export const YEAR_RECAP_PUSH_CRON = '*/10 19-21 * 1,12 *';

/**
 * The recap year a push at `now` names: December announces the year that is
 * ending, January the one that just ended. Null from February to November.
 * Read in UTC, like the send hours.
 */
export function yearRecapPushYear(now: Date): number | null {
  const month = now.getUTCMonth();
  if (month === 11) {
    return now.getUTCFullYear();
  }
  return month === 0 ? now.getUTCFullYear() - 1 : null;
}

export function withinYearRecapSendHours(now: Date): boolean {
  const hour = now.getUTCHours();
  return hour >= YEAR_RECAP_PUSH_SEND_HOURS_UTC.from && hour < YEAR_RECAP_PUSH_SEND_HOURS_UTC.to;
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
