import type { YearRecapMonthBar } from '@boardsesh/profile-stats';
import { describe, expect, it } from 'vitest';
import type { RecapFormat } from '../recap-page-text';
import { yearMonthMarks } from '../year-recap-page-text';

const format = {
  t: (key: string) => key,
  language: 'en-US',
  count: (_noun: string, value: number) => String(value),
  monthName: (month: string) => month,
  shortDate: (date: string) => date,
  grade: () => null,
} as unknown as RecapFormat;

function yearOf(sends: readonly number[], upcomingFrom = 12): YearRecapMonthBar[] {
  return sends.map((count, index) => ({
    month: `2026-${String(index + 1).padStart(2, '0')}`,
    sends: count,
    climbingDays: count > 0 ? 1 : 0,
    upcoming: index >= upcomingFrom,
  }));
}

function busiestMonths(months: YearRecapMonthBar[]): string[] {
  return yearMonthMarks(months, format)
    .filter((mark) => mark.busiest)
    .map((mark) => mark.key);
}

describe('yearMonthMarks', () => {
  it('marks one busiest month, the earliest of a tie, as the page names and the share card tints', () => {
    expect(busiestMonths(yearOf([22, 28, 30, 31, 31, 31, 30, 16, 30, 31, 28, 6]))).toEqual(['2026-04']);
  });

  it('marks none in a year with no sends, and never a month still to come', () => {
    expect(busiestMonths(yearOf(Array.from({ length: 12 }, () => 0)))).toEqual([]);
    expect(busiestMonths(yearOf([0, 4, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0], 3))).toEqual(['2026-02']);
  });
});
