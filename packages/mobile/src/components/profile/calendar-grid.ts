export type CalendarCell = { key: string; day: number | null };

const MONDAY_FIRST_LANGUAGES: ReadonlySet<string> = new Set(['es', 'fr', 'de', 'it', 'zh-CN']);

/** 0 = Sunday. The US week starts on Sunday; the other shipped locales on Monday. */
export function firstWeekdayOfLanguage(language: string): number {
  return MONDAY_FIRST_LANGUAGES.has(language) ? 1 : 0;
}

/**
 * The weeks of one month as rows of seven cells. Pure UTC arithmetic: a calendar day is the
 * same day in every time zone, so the device's zone never shifts it.
 */
export function monthWeeks(year: number, monthIndex: number, firstWeekday: number): CalendarCell[][] {
  const leading = (new Date(Date.UTC(year, monthIndex, 1)).getUTCDay() - firstWeekday + 7) % 7;
  const dayCount = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const cells: CalendarCell[] = [];
  for (let index = 0; index < leading; index++) {
    cells.push({ key: `lead-${index}`, day: null });
  }
  for (let day = 1; day <= dayCount; day++) {
    cells.push({ key: `day-${day}`, day });
  }
  while (cells.length % 7 !== 0) {
    cells.push({ key: `trail-${cells.length}`, day: null });
  }
  const weeks: CalendarCell[][] = [];
  for (let start = 0; start < cells.length; start += 7) {
    weeks.push(cells.slice(start, start + 7));
  }
  return weeks;
}

/** Day numbers of `YYYY-MM-DD` dates that fall in `month` (`YYYY-MM`), ascending, no repeats. */
export function dayNumbersInMonth(dates: readonly string[], month: string): number[] {
  const days = new Set<number>();
  for (const date of dates) {
    if (date.startsWith(`${month}-`)) {
      days.add(Number(date.slice(8, 10)));
    }
  }
  return [...days].sort((left, right) => left - right);
}

/** The day to ring: today's number when `today` lies in `month`, else null. */
export function todayNumberInMonth(today: string | null, month: string): number | null {
  return today !== null && today.startsWith(`${month}-`) ? Number(today.slice(8, 10)) : null;
}

/** The weekday numbers (0 = Sunday) of the seven columns, first column first. */
export function weekdayOrder(firstWeekday: number): number[] {
  return Array.from({ length: 7 }, (_, index) => (firstWeekday + index) % 7);
}
