import { shiftMonth, type ProfileMonthEntry } from '@boardsesh/profile-stats';

/** One column of the month strip. `sends` is null for a month with nothing logged: a gap. */
export type MonthSlot = { month: string; sends: number | null };

/** Twenty years of months; a strip longer than this keeps its newest end. */
export const MAX_MONTH_SLOTS = 240;

/**
 * Every month from the first logged one to the last, the selected month included even when
 * nothing was logged in it. `ProfileSummary.monthSeries` leaves out months with no tick; the strip
 * puts them back as empty slots, so a gap reads as a gap instead of two busy months touching.
 */
export function monthSlots(months: readonly ProfileMonthEntry[], selectedMonth: string | null): MonthSlot[] {
  if (months.length === 0) {
    return [];
  }
  const sendsByMonth = new Map(months.map((entry) => [entry.month, entry.sends]));
  let first = months[0].month;
  let last = months[months.length - 1].month;
  if (selectedMonth !== null && selectedMonth < first) {
    first = selectedMonth;
  }
  if (selectedMonth !== null && selectedMonth > last) {
    last = selectedMonth;
  }
  const slots: MonthSlot[] = [];
  for (let month = last; month >= first && slots.length < MAX_MONTH_SLOTS; month = shiftMonth(month, -1)) {
    slots.push({ month, sends: sendsByMonth.get(month) ?? null });
  }
  return slots.reverse();
}
