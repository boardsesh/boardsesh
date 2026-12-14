import type { ProfileGradeRef } from './facts';
import type { PreparedTick } from './prepared-tick';
import { buildTotals } from './totals';

/** One local month of the month-by-month series and the climbing-days calendar. */
export type ProfileMonthEntry = {
  /** `YYYY-MM`. */
  month: string;
  /** Distinct climbs sent that month (`buildTotals`' definition). */
  sends: number;
  flashes: number;
  /** Every tick that month, attempts included. */
  ticks: number;
  hardest: ProfileGradeRef | null;
  /** Local dates with any tick, attempts included, oldest first. */
  climbingDays: string[];
};

/**
 * Per local month, oldest first. Only months with a tick appear: a month with
 * nothing logged is absent, never a zero, so the chart can draw a gap as a gap.
 * A month with attempts only is present with zero sends.
 */
export function buildMonthSeries(ticks: readonly PreparedTick[]): ProfileMonthEntry[] {
  const ticksByMonth = new Map<string, PreparedTick[]>();
  for (const tick of ticks) {
    const monthTicks = ticksByMonth.get(tick.month);
    if (monthTicks) {
      monthTicks.push(tick);
    } else {
      ticksByMonth.set(tick.month, [tick]);
    }
  }
  return [...ticksByMonth.entries()]
    .sort(([leftMonth], [rightMonth]) => leftMonth.localeCompare(rightMonth))
    .map(([month, monthTicks]) => {
      const totals = buildTotals(monthTicks);
      return {
        month,
        sends: totals.sends,
        flashes: totals.flashes,
        ticks: totals.ticks,
        hardest: totals.hardest,
        climbingDays: [...new Set(monthTicks.map((tick) => tick.date))].sort(),
      };
    });
}
