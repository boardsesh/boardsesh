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
};

/** The day with the most sends, by local date. */
export type RecapBusiestDay = { date: string; sends: number };

/**
 * Every week of `month` (`YYYY-MM`) up to the one holding `today` (the viewer's
 * local date), oldest first, empty weeks included as zeros. A month still in
 * progress stops at this week: a week that has not started is not a week off.
 */
export function buildRecapWeeks(month: string, sessions: readonly RecapSession[], today: string): RecapWeek[] {
  const monthFirst = `${month}-01`;
  const monthLast = lastDateOfMonth(month);
  const lastShown = today < monthLast ? today : monthLast;
  const weeks: RecapWeek[] = [];
  for (let weekStart = isoWeekStartOf(monthFirst); weekStart <= lastShown; weekStart = addDays(weekStart, 7)) {
    const weekEnd = addDays(weekStart, 6);
    const firstDate = weekStart < monthFirst ? monthFirst : weekStart;
    const lastDate = weekEnd > monthLast ? monthLast : weekEnd;
    const inWeek = sessions.filter((session) => session.date >= firstDate && session.date <= lastDate);
    weeks.push({
      firstDate,
      lastDate,
      sends: inWeek.reduce((sum, session) => sum + session.tiles.length, 0),
      sessions: inWeek.length,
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
  let busiest: RecapBusiestDay | null = null;
  for (const [date, sends] of [...sendsByDate].sort(([left], [right]) => left.localeCompare(right))) {
    if (sends > 0 && (busiest === null || sends > busiest.sends)) {
      busiest = { date, sends };
    }
  }
  return busiest;
}
