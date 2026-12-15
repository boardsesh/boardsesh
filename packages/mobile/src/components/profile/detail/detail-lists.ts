import type { ProfileMonthEntry, ProfileSummary, ResolvedProfileScope } from '@boardsesh/profile-stats';
import type { ProfileSummaryDetailKind } from '../../../lib/profile-summary/detail-route';
import { monthSlots, type MonthSlot } from '../month-slots';

/** How many months with climbing the calendars show for all time. */
export const ALL_TIME_CALENDAR_MONTHS = 12;

export type CalendarMonth = { month: string; climbingDays: readonly string[] };

/**
 * The month calendars a scope shows, newest first. A month scope is that month alone. A year scope is
 * that year's months that have a climbing day. All time is the latest 12 months that have one. A
 * month with nothing logged is never drawn as an empty grid.
 */
export function calendarMonths(
  scope: Pick<ResolvedProfileScope, 'period' | 'month' | 'year'>,
  monthSeries: readonly ProfileMonthEntry[],
): CalendarMonth[] {
  const withDays = monthSeries.filter((entry) => entry.climbingDays.length > 0);
  let picked: readonly ProfileMonthEntry[];
  if (scope.period === 'month') {
    picked = withDays.filter((entry) => entry.month === scope.month);
  } else if (scope.period === 'year') {
    picked = withDays.filter((entry) => entry.month.startsWith(`${String(scope.year).padStart(4, '0')}-`));
  } else {
    picked = withDays.slice(-ALL_TIME_CALENDAR_MONTHS);
  }
  return picked.map(({ month, climbingDays }) => ({ month, climbingDays })).reverse();
}

/** Whether a detail screen has anything to draw for this scope. */
export function hasDetailData(
  kind: ProfileSummaryDetailKind,
  summary: Pick<ProfileSummary, 'gradePyramid' | 'monthSeries' | 'weekSeries' | 'scope'>,
  topSends: readonly unknown[],
): boolean {
  switch (kind) {
    case 'grades':
      return summary.gradePyramid.length > 0;
    case 'climbing-days':
      return (
        calendarMonths(summary.scope, summary.monthSeries).length > 0 ||
        summary.weekSeries.some((week) => week.sends > 0)
      );
    case 'months':
      // As the card: a scope with attempts only has no month to compare.
      return summary.monthSeries.some((entry) => entry.sends > 0);
    case 'top-sends':
      return topSends.length > 0;
  }
}

export type MonthRow = MonthSlot & {
  /** Distinct local days with any tick; null with `sends`. */
  days: number | null;
};

/**
 * The card's months, newest first: every month from the first logged to the last, plus the month in
 * focus (`ProfileSummary.focusMonth`) even with nothing logged, capped like the card's strip. A month
 * with nothing logged is a row with null counts, so a gap reads as a gap.
 */
export function monthRows(monthSeries: readonly ProfileMonthEntry[], focusMonth: string | null): MonthRow[] {
  const byMonth = new Map(monthSeries.map((entry) => [entry.month, entry]));
  return monthSlots(monthSeries, focusMonth)
    .reverse()
    .map((slot) => {
      const entry = byMonth.get(slot.month);
      return { ...slot, days: entry ? entry.climbingDays.length : null };
    });
}
