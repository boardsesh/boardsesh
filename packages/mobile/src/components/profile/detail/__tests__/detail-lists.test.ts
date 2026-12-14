import type { ProfileMonthEntry } from '@boardsesh/profile-stats';
import { describe, expect, it } from 'vitest';
import {
  ESTABLISHED,
  ESTABLISHED_YEAR,
  EMPTY,
  GAPPED,
  MULTI_BOARD,
} from '../../../../dev/fixtures/profile-summary-data';
import { MAX_MONTH_SLOTS, monthSlots } from '../../month-slots';
import { ALL_TIME_CALENDAR_MONTHS, calendarMonths, hasDetailData, monthRows } from '../detail-lists';
import { anglesWithSends, gradeRowsByBoard } from '../grade-boards';

const entry = (month: string, sends: number, climbingDays: string[] = [`${month}-02`]): ProfileMonthEntry => ({
  month,
  sends,
  flashes: 0,
  ticks: sends,
  hardest: null,
  climbingDays,
});

describe('calendarMonths', () => {
  it('shows a month scope as that month alone', () => {
    const months = calendarMonths(ESTABLISHED.summary.scope, ESTABLISHED.summary.monthSeries);
    expect(months.map((month) => month.month)).toEqual(['2026-12']);
  });

  it("lists a year scope's months that have climbing, newest first", () => {
    const months = calendarMonths(ESTABLISHED_YEAR.summary.scope, ESTABLISHED_YEAR.summary.monthSeries);
    expect(months[0].month).toBe('2026-12');
    expect(months.every((month) => month.month.startsWith('2026-'))).toBe(true);
    expect([...months].map((month) => month.month)).toEqual(
      months
        .map((month) => month.month)
        .sort()
        .reverse(),
    );
  });

  it('keeps the latest 12 months with climbing for all time, and skips months with none', () => {
    const series = Array.from({ length: 30 }, (_value, index) => {
      const month = `${2024 + Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
      return entry(month, 3, index % 5 === 0 ? [] : [`${month}-04`]);
    });
    const months = calendarMonths({ period: 'allTime', month: null, year: null }, series);
    expect(months).toHaveLength(ALL_TIME_CALENDAR_MONTHS);
    expect(months[0].month).toBe('2026-06');
    expect(months.every((month) => month.climbingDays.length > 0)).toBe(true);
  });
});

describe('monthRows', () => {
  it('puts gaps back as empty rows between the first and last month, newest first', () => {
    const rows = monthRows([entry('2025-01', 4), entry('2025-04', 6, ['2025-04-01', '2025-04-09'])], null);
    expect(rows.map((row) => row.month)).toEqual(['2025-04', '2025-03', '2025-02', '2025-01']);
    expect(rows.map((row) => row.sends)).toEqual([6, null, null, 4]);
    expect(rows[0]).toMatchObject({ days: 2 });
    expect(rows[1]).toMatchObject({ days: null });
  });

  it("keeps the card's months: the month in focus is a row even with nothing logged", () => {
    const series = [entry('2026-09', 4), entry('2026-10', 6)];
    const rows = monthRows(series, '2026-12');
    expect(rows.map((row) => row.month)).toEqual(['2026-12', '2026-11', '2026-10', '2026-09']);
    expect(rows.map((row) => row.month).reverse()).toEqual(monthSlots(series, '2026-12').map((slot) => slot.month));
    expect(rows[0]).toMatchObject({ sends: null, days: null });
  });

  it('is empty for no months, and one row for one', () => {
    expect(monthRows([], null)).toEqual([]);
    expect(monthRows([entry('2026-11', 8)], null)).toHaveLength(1);
  });

  it("caps a very long history at the card's limit, keeping the newest months", () => {
    const rows = monthRows([entry('1990-01', 1), entry('2026-12', 1)], null);
    expect(rows).toHaveLength(MAX_MONTH_SLOTS);
    expect(rows[0].month).toBe('2026-12');
  });

  it('draws the gap of the gapped fixture', () => {
    const rows = monthRows(GAPPED.summary.monthSeries, GAPPED.summary.focusMonth);
    expect(rows).toHaveLength(20);
    expect(rows.filter((row) => row.sends === null)).toHaveLength(18);
  });
});

describe('gradeRowsByBoard', () => {
  it('returns nothing for one board family: there is no breakdown to draw', () => {
    expect(gradeRowsByBoard(ESTABLISHED.summary.gradePyramid)).toEqual([]);
  });

  it('groups by board, keeping the hardest-first order, for more than one', () => {
    const groups = gradeRowsByBoard(MULTI_BOARD.summary.gradePyramid);
    expect(groups.map((group) => group.boardType).sort()).toEqual(['kilter', 'tension']);
    for (const group of groups) {
      expect(group.rows.every((row) => row.boardType === group.boardType)).toBe(true);
    }
  });
});

describe('anglesWithSends', () => {
  it('needs two angles with a send', () => {
    const one = { angle: 40, sends: 5, ticks: 6 };
    const none = { angle: 45, sends: 0, ticks: 2 };
    expect(anglesWithSends([one])).toEqual([]);
    expect(anglesWithSends([one, none])).toEqual([]);
    expect(anglesWithSends([one, { angle: 30, sends: 1, ticks: 1 }])).toHaveLength(2);
  });
});

describe('hasDetailData', () => {
  it('is false for every screen of an empty scope', () => {
    for (const kind of ['grades', 'climbing-days', 'months', 'top-sends'] as const) {
      expect(hasDetailData(kind, EMPTY.summary, EMPTY.topSends)).toBe(false);
    }
  });

  it('has no months to show with attempts only, as the card shows none', () => {
    const attemptsOnly = { ...ESTABLISHED.summary, monthSeries: [entry('2026-11', 0), entry('2026-12', 0)] };
    expect(hasDetailData('months', attemptsOnly, [])).toBe(false);
  });

  it('is true for every screen of an established climber', () => {
    for (const kind of ['grades', 'climbing-days', 'months', 'top-sends'] as const) {
      expect(hasDetailData(kind, ESTABLISHED.summary, ESTABLISHED.topSends)).toBe(true);
    }
  });
});
