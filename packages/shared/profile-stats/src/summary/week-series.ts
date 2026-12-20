import { addDays, isoWeekStartOf, lastDateOfMonth, monthOfDate, yearOf } from './month-bucket';
import type { PreparedTick } from './prepared-tick';
import type { ResolvedProfileScope } from './scope';
import { buildTotals } from './totals';

// The Profile headline: how much and how often the climber climbs, week by
// week. Weeks are ISO weeks, Monday to Sunday, read in the viewer's zone — the
// grid `buildWeekSummary` (Home's week card) and the activity heatmap use, so
// the three never disagree about which week a day is in.

/** Weeks in the trailing series, and the denominator of the consistency score. */
export const WEEK_SERIES_WEEKS = 12;

/** One local ISO week of the trailing series. */
export type ProfileWeekEntry = {
  /** The week's Monday, `YYYY-MM-DD`. */
  weekStart: string;
  /** Distinct climbs sent that week (`buildTotals`' definition). */
  sends: number;
  /** Every tick that week, attempts included. */
  ticks: number;
  /**
   * Distinct `sessionKeyOf` keys that week. A session running past Sunday
   * midnight counts in both weeks, so weeks can add up to more than the window.
   */
  sessions: number;
  /** Distinct local days with any tick. */
  climbingDays: number;
};

/** How many of the series' weeks had any tick, attempts included. */
export type ProfileConsistency = {
  activeWeeks: number;
  totalWeeks: typeof WEEK_SERIES_WEEKS;
};

/**
 * The local date the weekly series ends on: today when the resolved scope holds
 * it (this month, this year, all time), else the scope's last day, so a past
 * month's series ends with that month's last week.
 */
export function weekSeriesEndDate(
  scope: Pick<ResolvedProfileScope, 'period' | 'month' | 'year'>,
  today: string,
): string {
  if (scope.period === 'month' && scope.month !== null && scope.month !== monthOfDate(today)) {
    return lastDateOfMonth(scope.month);
  }
  if (scope.period === 'year' && scope.year !== null && scope.year !== yearOf(today)) {
    return `${String(scope.year).padStart(4, '0')}-12-31`;
  }
  return today;
}

/**
 * Exactly WEEK_SERIES_WEEKS consecutive weeks, oldest first, the last one
 * holding `endDate`. Every week is present, an empty one with zeros. The caller
 * filters by board only: the series is a trailing window, not the period, so a
 * month view still shows the weeks before the month.
 */
export function buildWeekSeries(ticks: readonly PreparedTick[], endDate: string): ProfileWeekEntry[] {
  const lastWeekStart = isoWeekStartOf(endDate);
  const weekStarts = Array.from({ length: WEEK_SERIES_WEEKS }, (_, index) =>
    addDays(lastWeekStart, (index - WEEK_SERIES_WEEKS + 1) * 7),
  );
  const ticksByWeek = new Map<string, PreparedTick[]>(weekStarts.map((weekStart) => [weekStart, []]));
  const firstDate = weekStarts[0];
  const lastDate = addDays(lastWeekStart, 6);
  for (const tick of ticks) {
    if (tick.date >= firstDate && tick.date <= lastDate) {
      ticksByWeek.get(isoWeekStartOf(tick.date))?.push(tick);
    }
  }
  return weekStarts.map((weekStart) => {
    const { sends, ticks: tickCount, sessions, climbingDays } = buildTotals(ticksByWeek.get(weekStart) ?? []);
    return { weekStart, sends, ticks: tickCount, sessions, climbingDays };
  });
}

export function buildConsistency(weekSeries: readonly ProfileWeekEntry[]): ProfileConsistency {
  return { activeWeeks: weekSeries.filter((week) => week.ticks > 0).length, totalWeeks: WEEK_SERIES_WEEKS };
}
