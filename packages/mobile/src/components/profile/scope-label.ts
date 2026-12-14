import type { ResolvedProfileScope } from '@boardsesh/profile-stats';

/** The period half of the scope button: "December 2026", "2026" or the all-time label. */
export function periodLabel(
  scope: Pick<ResolvedProfileScope, 'period' | 'month' | 'year'>,
  format: { monthWithYear: (month: string) => string; allTime: string },
): string {
  if (scope.period === 'month' && scope.month) {
    return format.monthWithYear(scope.month);
  }
  if (scope.period === 'year' && scope.year !== null) {
    return String(scope.year);
  }
  return format.allTime;
}

/** `YYYY-MM` to the UTC instant its month starts, so no time zone moves the month name. */
export function monthStartUtc(month: string): Date {
  const [year, monthNumber] = month.split('-').map(Number);
  return new Date(Date.UTC(year, monthNumber - 1, 1));
}
