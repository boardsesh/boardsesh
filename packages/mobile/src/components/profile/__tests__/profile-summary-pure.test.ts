import { describe, expect, it } from 'vitest';
import { barShare } from '../bar-scale';
import {
  dayNumbersInMonth,
  firstWeekdayOfLanguage,
  monthWeeks,
  todayNumberInMonth,
  weekdayOrder,
} from '../calendar-grid';
import { heroTemplateKey, heroTemplateValues, splitEmphasis } from '../hero-headline';
import { mergeGradeRows, modalGrades } from '../modal-grades';
import type { HeroSentence } from '@boardsesh/profile-stats';
import { monthStartUtc, periodLabel } from '../scope-label';
import { buildWeekBars, consistencyLine } from '../weekly-bars';

describe('splitEmphasis', () => {
  it.each([
    [
      '<strong>14 sends</strong> over <strong>5 days</strong> in December',
      [
        ['14 sends', 'strong'],
        [' over ', 'quiet'],
        ['5 days', 'strong'],
        [' in December', 'quiet'],
      ],
    ],
    ['No sends yet.', [['No sends yet.', 'quiet']]],
    ['<strong>8 sends</strong>', [['8 sends', 'strong']]],
    ['', []],
  ])('%s', (text, expected) => {
    expect(splitEmphasis(text).map((run) => [run.text, run.tone])).toEqual(expected);
  });
});

describe('hero templates', () => {
  const sentence = (key: HeroSentence['key'], params: Partial<HeroSentence['params']>): HeroSentence => ({
    key,
    params: { sends: 14, month: '2026-12', year: null, hardest: null, sessions: 4, climbingDays: 5, ...params },
  });
  const format = { count: (kind: string, value: number) => `${value} ${kind}`, month: (month: string) => `M${month}` };

  it.each([
    ['hero.self.monthUngraded', 'hero.self.month'],
    ['hero.other.soFarUngraded', 'hero.other.soFar'],
    ['hero.self.none', 'hero.self.none'],
    ['hero.other.allTime', 'hero.other.allTime'],
  ] as const)('%s reads as %s', (key, expected) => {
    expect(heroTemplateKey(key)).toBe(expected);
  });

  it('wraps counts in the strong tag and names the period', () => {
    expect(heroTemplateValues(sentence('hero.self.month', {}), format)).toEqual({
      sends: '<strong>14 sends</strong>',
      days: '<strong>5 days</strong>',
      sessions: '<strong>4 sessions</strong>',
      month: 'M2026-12',
      year: '',
      period: 'M2026-12',
    });
  });

  it('uses the year as the period of a year that had no send', () => {
    const values = heroTemplateValues(sentence('hero.self.soFar', { month: null, year: 2025 }), format);
    expect(values.period).toBe('2025');
    expect(values.month).toBe('');
  });
});

describe('week bars', () => {
  const week = (weekStart: string, sends: number, climbingDays = sends > 0 ? 1 : 0) => ({
    weekStart,
    sends,
    ticks: sends,
    sessions: climbingDays,
    climbingDays,
  });

  it('scales to the busiest week and flags the current one', () => {
    const { bars, max } = buildWeekBars([week('2026-11-23', 2), week('2026-11-30', 8), week('2026-12-07', 4)]);
    expect(max).toBe(8);
    expect(bars.map((bar) => bar.share)).toEqual([0.25, 1, 0.5]);
    expect(bars.map((bar) => bar.isCurrent)).toEqual([false, false, true]);
  });

  it('labels the first bar and the first bar of each new month', () => {
    const { bars } = buildWeekBars([
      week('2026-11-16', 1),
      week('2026-11-23', 1),
      week('2026-11-30', 1),
      week('2026-12-07', 1),
    ]);
    expect(bars.map((bar) => bar.monthLabel)).toEqual(['2026-11', null, null, '2026-12']);
  });

  it('draws weeks with no sends as stubs, and an all-empty series as stubs only', () => {
    const { bars, max } = buildWeekBars([week('2026-11-30', 0), week('2026-12-07', 0)]);
    expect(max).toBe(0);
    expect(bars.map((bar) => bar.share)).toEqual([0, 0]);
  });

  it('keeps a single active week visible next to nothing', () => {
    const { bars } = buildWeekBars([week('2026-11-30', 0), week('2026-12-07', 3)]);
    expect(bars.map((bar) => bar.share)).toEqual([0, 1]);
  });

  it('never lets one send vanish next to a busy week', () => {
    const { bars } = buildWeekBars([week('2026-11-30', 1), week('2026-12-07', 40)]);
    expect(bars[0].share).toBeGreaterThanOrEqual(0.12);
  });

  it.each([
    [0, [week('a', 0)], 'none'],
    [1, [week('a', 3), week('b', 2)], 'back'],
    [1, [week('a', 3), week('b', 0)], 'one'],
    [2, [week('a', 3), week('b', 0)], 'many'],
    [7, [week('a', 3), week('b', 2)], 'many'],
  ] as const)('%i active weeks reads as %s', (activeWeeks, weeks, expected) => {
    expect(consistencyLine({ activeWeeks, totalWeeks: 12 }, weeks)).toBe(expected);
  });
});

describe('calendar grid', () => {
  it('lays December 2026 out Sunday first: 2 on Wednesday, five rows', () => {
    const weeks = monthWeeks(2026, 11, 0);
    expect(weeks).toHaveLength(5);
    expect(weeks[0].map((cell) => cell.day)).toEqual([null, null, 1, 2, 3, 4, 5]);
    expect(weeks[4].map((cell) => cell.day)).toEqual([27, 28, 29, 30, 31, null, null]);
  });

  it('starts the week on Monday for the Monday-first locales', () => {
    expect(monthWeeks(2026, 11, 1)[0].map((cell) => cell.day)).toEqual([null, 1, 2, 3, 4, 5, 6]);
    expect(firstWeekdayOfLanguage('de')).toBe(1);
    expect(firstWeekdayOfLanguage('en-US')).toBe(0);
    expect(weekdayOrder(1)).toEqual([1, 2, 3, 4, 5, 6, 0]);
  });

  it('handles a leap February that starts on the first column', () => {
    const weeks = monthWeeks(2028, 1, 2);
    expect(weeks[0][0].day).toBe(1);
    expect(weeks.flat().filter((cell) => cell.day !== null)).toHaveLength(29);
  });

  it('picks the day numbers of one month, once each', () => {
    expect(dayNumbersInMonth(['2026-12-12', '2026-11-30', '2026-12-02', '2026-12-12'], '2026-12')).toEqual([2, 12]);
  });

  it('rings today only inside its own month', () => {
    expect(todayNumberInMonth('2026-12-13', '2026-12')).toBe(13);
    expect(todayNumberInMonth('2026-12-13', '2026-11')).toBeNull();
    expect(todayNumberInMonth(null, '2026-12')).toBeNull();
  });
});

describe('mergeGradeRows', () => {
  it('sums rows that read alike across boards and keeps the hardest difficulty', () => {
    const bars = mergeGradeRows(
      [
        { difficulty: 24, boardType: 'kilter', sends: 5, flashes: 1 },
        { difficulty: 22, boardType: 'kilter', sends: 4, flashes: 0 },
        { difficulty: 23, boardType: 'tension', sends: 3, flashes: 2 },
      ],
      (entry) => (entry.difficulty >= 23 ? 'V4' : 'V3'),
    );
    expect(bars).toEqual([
      { label: 'V4', difficulty: 24, sends: 8, flashes: 3 },
      { label: 'V3', difficulty: 22, sends: 4, flashes: 0 },
    ]);
  });
});

describe('modalGrades', () => {
  const row = (difficulty: number, sends: number) => ({ label: `V${difficulty}`, difficulty, sends, flashes: 0 });

  it('picks the two grades with the most sends, easier first', () => {
    const result = modalGrades([row(28, 3), row(26, 9), row(24, 38), row(22, 44), row(20, 32)]);
    expect(result?.rows.map((entry) => entry.difficulty)).toEqual([22, 24]);
    expect(result?.hardest.difficulty).toBe(28);
  });

  it('takes one grade when the next holds under half as many sends', () => {
    expect(modalGrades([row(24, 3), row(22, 20)])?.rows.map((entry) => entry.difficulty)).toEqual([22]);
  });

  it('gives a tie to the harder grade', () => {
    const result = modalGrades([row(24, 10), row(22, 10), row(20, 10)]);
    expect(result?.rows.map((entry) => entry.difficulty)).toEqual([22, 24]);
  });

  it('reads a single grade as both the modal and the hardest', () => {
    const result = modalGrades([row(20, 4)]);
    expect(result?.rows).toEqual([row(20, 4)]);
    expect(result?.hardest).toEqual(row(20, 4));
  });

  it('has nothing to say when every send is ungraded', () => {
    expect(modalGrades([])).toBeNull();
  });
});

describe('barShare and scope labels', () => {
  it.each([
    [0, 10, 0.1, 0],
    [1, 100, 0.1, 0.1],
    [5, 10, 0.1, 0.5],
    [10, 10, 0.1, 1],
    [3, 0, 0.1, 0],
  ])('barShare(%i of %i, min %f) = %f', (value, max, minShare, expected) => {
    expect(barShare(value, max, minShare)).toBe(expected);
  });

  it('reads a month in UTC so no zone moves it', () => {
    expect(monthStartUtc('2026-12').toISOString()).toBe('2026-12-01T00:00:00.000Z');
  });

  it.each([
    [{ period: 'month' as const, month: '2026-12', year: null }, 'M2026-12'],
    [{ period: 'year' as const, month: null, year: 2026 }, '2026'],
    [{ period: 'allTime' as const, month: null, year: null }, 'All'],
  ])('periodLabel %j', (scope, expected) => {
    expect(periodLabel(scope, { monthWithYear: (month) => `M${month}`, allTime: 'All' })).toBe(expected);
  });
});
