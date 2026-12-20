import { addDays, isoWeekStartOf, lastDateOfMonth } from './month-bucket';
import type { RecapSession } from './recap';

// The volume page of a full recap: the month's ISO weeks (Monday to Sunday, the
// weeks the Profile's weekly series uses), each clipped to the month, so a week
// across the month's edge counts only this month's days. Read from the recap's
// own sessions, so the weeks add up to the month's sends.

export type RecapWeek = {
  /** The week's first day inside the month, `YYYY-MM-DD`: the 1st for a week that starts in the month before. */
  firstDate: string;
  /** The week's last day inside the month: the month's last day for a week that ends in the month after. */
  lastDate: string;
  /** Climbs first sent that week (the recap's tiles), so the weeks sum to the month's sends. */
  sends: number;
  /** Sessions that started that week, attempt-only ones included. */
  sessions: number;
  /**
   * The week starts after the viewer's today, in a month still running: it is drawn as a week
   * still to come, never as a week off. Its counts are zero.
   */
  upcoming: boolean;
};

/** The day with the most sends, by local date. */
export type RecapBusiestDay = { date: string; sends: number };

/**
 * Every week of `month` (`YYYY-MM`), oldest first, empty weeks included as
 * zeros. In a month still running, the weeks that start after `today` (the
 * viewer's local date) are `upcoming`: a week that has not started is not a
 * week off.
 */
export function buildRecapWeeks(month: string, sessions: readonly RecapSession[], today: string): RecapWeek[] {
  const monthFirst = `${month}-01`;
  const monthLast = lastDateOfMonth(month);
  const weeks: RecapWeek[] = [];
  for (let weekStart = isoWeekStartOf(monthFirst); weekStart <= monthLast; weekStart = addDays(weekStart, 7)) {
    const weekEnd = addDays(weekStart, 6);
    const firstDate = weekStart < monthFirst ? monthFirst : weekStart;
    const lastDate = weekEnd > monthLast ? monthLast : weekEnd;
    const inWeek = sessions.filter((session) => session.date >= firstDate && session.date <= lastDate);
    weeks.push({
      firstDate,
      lastDate,
      sends: inWeek.reduce((sum, session) => sum + session.tiles.length, 0),
      sessions: inWeek.length,
      upcoming: firstDate > today,
    });
  }
  return weeks;
}

/** The local date with the most sends (the earliest on a tie), or null when nothing was sent. */
export function busiestRecapDay(sessions: readonly RecapSession[]): RecapBusiestDay | null {
  const sendsByDate = new Map<string, number>();
  for (const session of sessions) {
    sendsByDate.set(session.date, (sendsByDate.get(session.date) ?? 0) + session.tiles.length);
  }
  return busiestDateOf(sendsByDate);
}

/** The date with the most sends in `sendsByDate` (the earliest on a tie), or null when none has a send. */
export function busiestDateOf(sendsByDate: ReadonlyMap<string, number>): RecapBusiestDay | null {
  let busiest: RecapBusiestDay | null = null;
  for (const [date, sends] of [...sendsByDate].sort(([left], [right]) => left.localeCompare(right))) {
    if (sends > 0 && (busiest === null || sends > busiest.sends)) {
      busiest = { date, sends };
    }
  }
  return busiest;
}
