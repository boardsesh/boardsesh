import { describe, expect, it } from 'vitest';
import { barShare } from '../bar-scale';
import {
  dayNumbersInMonth,
  firstWeekdayOfLanguage,
  monthWeeks,
  todayNumberInMonth,
  weekdayOrder,
} from '../calendar-grid';
import { heroCaptionKey, heroTemplateKey, heroTemplateValues, splitEmphasis } from '../hero-headline';
import { heroStatsStack } from '../hero-layout';
import { mergeGradeRows, modalGrades } from '../modal-grades';
import { MAX_MONTH_SLOTS, monthSlots } from '../month-slots';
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
    // No count to stress: the whole sentence reads strong rather than all grey.
    ['No sends yet.', [['No sends yet.', 'strong']]],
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
    ['hero.self.monthUngraded', 'hero.self.month', null],
    // A fallen-back page: the all-time line, with the empty period as a caption over it.
    ['hero.self.soFar', 'hero.self.allTime', 'hero.self.emptyPeriod'],
    ['hero.other.soFarUngraded', 'hero.other.allTime', 'hero.other.emptyPeriod'],
    ['hero.self.none', 'hero.self.none', null],
    ['hero.other.allTime', 'hero.other.allTime', null],
  ] as const)('%s reads as %s with caption %s', (key, expected, caption) => {
    expect(heroTemplateKey(key)).toBe(expected);
    expect(heroCaptionKey(sentence(key, {}), '2026-12-15')).toBe(caption);
  });

  // "Nothing sent in November yet" promises sends a finished month can no longer get.
  it.each([
    ['hero.self.soFar', { month: '2026-11' }, '2026-12-15', 'hero.self.emptyPastPeriod'],
    ['hero.other.soFarUngraded', { month: '2026-11' }, '2026-12-15', 'hero.other.emptyPastPeriod'],
    ['hero.self.soFar', { month: '2026-12' }, '2026-12-31', 'hero.self.emptyPeriod'],
    ['hero.self.soFar', { month: null, year: 2025 }, '2026-01-01', 'hero.self.emptyPastPeriod'],
    ['hero.other.soFar', { month: null, year: 2026 }, '2026-12-15', 'hero.other.emptyPeriod'],
    // No clock yet: keep the running-period line rather than guess.
    ['hero.self.soFar', { month: '2026-11' }, null, 'hero.self.emptyPeriod'],
  ] as const)('%s for %o on %s captions %s', (key, params, today, caption) => {
    expect(heroCaptionKey(sentence(key, params), today)).toBe(caption);
  });

  it('wraps counts in the strong tag and names the period', () => {
    expect(heroTemplateValues(sentence('hero.self.month', {}), format)).toEqual({
      sends: '<strong>14 sends</strong>',
      days: '<strong>5 days</strong>',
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

  it('prints the current week and the latest busiest week, nothing else', () => {
    const { bars } = buildWeekBars([week('a', 6), week('b', 2), week('c', 6), week('d', 0), week('e', 3)]);
    expect(bars.map((bar) => bar.labelled)).toEqual([false, false, true, false, true]);
  });

  it('prints one number when the current week is the busiest, none when it is empty and all are', () => {
    expect(buildWeekBars([week('a', 2), week('b', 5)]).bars.map((bar) => bar.labelled)).toEqual([false, true]);
    expect(buildWeekBars([week('a', 0), week('b', 0)]).bars.map((bar) => bar.labelled)).toEqual([false, false]);
  });

  it('never lets one send vanish next to a busy week', () => {
    const { bars } = buildWeekBars([week('2026-11-30', 1), week('2026-12-07', 40)]);
    expect(bars[0].share).toBeGreaterThanOrEqual(0.12);
  });

  it.each([
    [0, [week('a', 0)], 'none'],
    [1, [week('a', 3), week('b', 2)], 'thisWeek'],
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

  // 2026: Feb 1 is a Sunday, Jun 1 a Monday, Sep 1 a Tuesday, Apr 1 a Wednesday, Jan 1 a Thursday,
  // May 1 a Friday, Aug 1 a Saturday.
  it.each([
    [1, 0],
    [5, 1],
    [8, 2],
    [3, 3],
    [0, 4],
    [4, 5],
    [7, 6],
  ])('puts the 1st of month %i in the right column for both week starts', (monthIndex, weekday) => {
    for (const firstWeekday of [0, 1]) {
      const weeks = monthWeeks(2026, monthIndex, firstWeekday);
      const cells = weeks.flat();
      expect(cells.findIndex((cell) => cell.day === 1)).toBe((weekday - firstWeekday + 7) % 7);
      expect(cells.filter((cell) => cell.day !== null)).toHaveLength(
        new Date(Date.UTC(2026, monthIndex + 1, 0)).getUTCDate(),
      );
      expect(cells.length % 7).toBe(0);
      expect(weeks.at(-1)?.some((cell) => cell.day !== null)).toBe(true);
      expect(new Set(cells.map((cell) => cell.key)).size).toBe(cells.length);
    }
  });

  it('gives May 2026 (31 days from a Friday) six rows Sunday-first and five Monday-first', () => {
    expect(monthWeeks(2026, 4, 0)).toHaveLength(6);
    expect(monthWeeks(2026, 4, 1)).toHaveLength(5);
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

  it('reads "harder" from the pyramid order, not from ids two boards read differently', () => {
    // Merged rows across boards: the V4 bar holds a MoonBoard id higher than the V5 bar's.
    const bars = [
      { label: 'V5', difficulty: 20, sends: 4, flashes: 0 },
      { label: 'V4', difficulty: 21, sends: 4, flashes: 0 },
    ];
    const result = modalGrades(bars);
    expect(result?.hardest.label).toBe('V5');
    expect(result?.rows.map((entry) => entry.label)).toEqual(['V4', 'V5']);
  });

  it('has nothing to say when every send is ungraded', () => {
    expect(modalGrades([])).toBeNull();
  });
});

describe('monthSlots', () => {
  const entry = (month: string, sends: number) => ({
    month,
    sends,
    flashes: 0,
    ticks: sends,
    hardest: null,
    climbingDays: [],
  });

  it('puts the months with nothing logged back as empty slots', () => {
    expect(monthSlots([entry('2026-06', 4), entry('2026-09', 2)], '2026-09')).toEqual([
      { month: '2026-06', sends: 4 },
      { month: '2026-07', sends: null },
      { month: '2026-08', sends: null },
      { month: '2026-09', sends: 2 },
    ]);
  });

  it('reaches the selected month on either side, across a year end', () => {
    expect(monthSlots([entry('2026-11', 8)], '2027-01').map((slot) => slot.month)).toEqual([
      '2026-11',
      '2026-12',
      '2027-01',
    ]);
    expect(monthSlots([entry('2026-02', 1)], '2025-12').map((slot) => slot.sends)).toEqual([null, null, 1]);
  });

  it('keeps an attempts-only month as a zero, not a gap', () => {
    expect(monthSlots([entry('2026-05', 0), entry('2026-06', 3)], null)).toEqual([
      { month: '2026-05', sends: 0 },
      { month: '2026-06', sends: 3 },
    ]);
  });

  it('has no slots without months, and keeps the newest end of a very long strip', () => {
    expect(monthSlots([], '2026-12')).toEqual([]);
    const slots = monthSlots([entry('1990-01', 1), entry('2026-12', 1)], null);
    expect(slots).toHaveLength(MAX_MONTH_SLOTS);
    expect(slots.at(-1)).toEqual({ month: '2026-12', sends: 1 });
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

describe('heroStatsStack', () => {
  // Three columns until the labels would break mid-word; Dynamic Type's accessibility sizes stack.
  it.each([
    [1, false],
    [1.29, false],
    [1.3, true],
    [3.12, true],
  ])('font scale %d stacks: %s', (fontScale, expected) => {
    expect(heroStatsStack(fontScale)).toBe(expected);
  });
});
