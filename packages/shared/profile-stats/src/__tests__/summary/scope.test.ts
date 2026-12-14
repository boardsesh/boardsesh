import { describe, expect, it } from 'vitest';
import type { ProfileSummaryScopeInput, ProfileTickFact } from '../../summary/facts';
import {
  filterByBoard,
  filterByPeriod,
  monthsWithSends,
  resolveProfileScope,
  seriesMonthRange,
} from '../../summary/scope';
import { fact, prepare, SYDNEY, typicalClimber, utc } from './fixtures';

function resolve(facts: readonly ProfileTickFact[], input: ProfileSummaryScopeInput) {
  return resolveProfileScope({ ticks: prepare(facts), input, currentMonth: '2026-12', timeZone: SYDNEY });
}

const novemberSend = fact({ climbUuid: 'nov', climbedAt: utc(2026, 11, 20, 7) });
const decemberAttempt = fact({ climbUuid: 'dec-try', status: 'attempt', climbedAt: utc(2026, 12, 2, 7) });
const lastYearSend = fact({ climbUuid: 'old', climbedAt: utc(2025, 6, 1, 7) });

describe('resolveProfileScope', () => {
  it('defaults a month view to the current local month', () => {
    const scope = resolve(typicalClimber(), { period: 'month' });
    expect(scope).toMatchObject({
      period: 'month',
      month: '2026-12',
      year: null,
      requestedPeriod: 'month',
      requestedMonth: '2026-12',
      fellBackToAllTime: false,
      boardType: null,
      layoutId: null,
      availableMonths: ['2026-12'],
      availableYears: [2026],
      timeZone: SYDNEY,
    });
  });

  it.each<[string, readonly ProfileTickFact[], ProfileSummaryScopeInput, boolean]>([
    ['a month with sends stays', typicalClimber(), { period: 'month', month: '2026-12' }, false],
    ['a month without ticks falls back', [novemberSend], { period: 'month' }, true],
    ['a month with attempts only falls back', [novemberSend, decemberAttempt], { period: 'month' }, true],
    ['nothing falls back with no send ever', [decemberAttempt], { period: 'month' }, false],
    ['nothing falls back with no ticks at all', [], { period: 'month' }, false],
    ['a year with sends stays', [lastYearSend], { period: 'year', year: 2025 }, false],
    ['a year without sends falls back', [lastYearSend], { period: 'year' }, true],
    ['all time never falls back', [lastYearSend], { period: 'allTime' }, false],
  ])('%s', (_label, facts, input, expectedFallBack) => {
    const scope = resolve(facts, input);
    expect(scope.fellBackToAllTime).toBe(expectedFallBack);
    if (expectedFallBack) {
      expect(scope).toMatchObject({ period: 'allTime', month: null, year: null });
    } else {
      expect(scope.period).toBe(input.period);
    }
  });

  it('keeps the requested period when it falls back, so the hero can name it', () => {
    expect(resolve([novemberSend], { period: 'month' })).toMatchObject({
      requestedPeriod: 'month',
      requestedMonth: '2026-12',
      requestedYear: null,
    });
    expect(resolve([lastYearSend], { period: 'year' })).toMatchObject({
      requestedPeriod: 'year',
      requestedMonth: null,
      requestedYear: 2026,
    });
  });

  it.each<[unknown, string]>([
    ['2026-11', '2026-11'],
    ['December', '2026-12'],
    ['2026-13', '2026-12'],
    [null, '2026-12'],
  ])('reads month %s as %s', (month, expected) => {
    const facts = [novemberSend, fact({ climbedAt: utc(2026, 12, 3, 7) })];
    const input = { period: 'month', month } as ProfileSummaryScopeInput;
    expect(resolve(facts, input).month).toBe(expected);
  });

  it('defaults a year view to the current local year and ignores a fractional year', () => {
    expect(resolve([novemberSend], { period: 'year' }).year).toBe(2026);
    expect(resolve([novemberSend], { period: 'year', year: 2026.5 }).year).toBe(2026);
  });

  it.each([0, -1, 20260, Number.NaN])('reads year %s, which no YYYY key can hold, as the current year', (year) => {
    expect(resolve([novemberSend], { period: 'year', year })).toMatchObject({ year: 2026, requestedYear: 2026 });
  });

  it('lists months and years with sends on the chosen board, newest first', () => {
    const facts = [
      lastYearSend,
      novemberSend,
      decemberAttempt,
      fact({ boardType: 'tension', layoutId: 9, climbedAt: utc(2026, 10, 1, 7) }),
    ];
    expect(resolve(facts, { period: 'allTime' })).toMatchObject({
      availableMonths: ['2026-11', '2026-10', '2025-06'],
      availableYears: [2026, 2025],
    });
    expect(resolve(facts, { period: 'allTime', boardType: 'tension' })).toMatchObject({
      boardType: 'tension',
      availableMonths: ['2026-10'],
      availableYears: [2026],
    });
  });

  it('falls back per board: another board having sends this month does not count', () => {
    const facts = [novemberSend, fact({ boardType: 'tension', layoutId: 9, climbedAt: utc(2026, 12, 3, 7) })];
    expect(resolve(facts, { period: 'month', boardType: 'kilter' }).fellBackToAllTime).toBe(true);
    expect(resolve(facts, { period: 'month', boardType: 'tension' }).fellBackToAllTime).toBe(false);
  });

  it('ignores a layout without a board, and an empty board name', () => {
    expect(resolve([novemberSend], { period: 'allTime', layoutId: 8 })).toMatchObject({
      boardType: null,
      layoutId: null,
    });
    expect(resolve([novemberSend], { period: 'allTime', boardType: '' }).boardType).toBeNull();
  });
});

describe('filters', () => {
  const facts = [
    fact({ boardType: 'kilter', layoutId: 1, climbedAt: utc(2026, 12, 3, 7) }),
    fact({ boardType: 'kilter', layoutId: 8, climbedAt: utc(2026, 11, 3, 7) }),
    fact({ boardType: 'tension', layoutId: 9, climbedAt: utc(2025, 12, 3, 7) }),
  ];
  const ticks = prepare(facts);

  it.each<[string | null, number | null, number]>([
    [null, null, 3],
    ['kilter', null, 2],
    ['kilter', 8, 1],
    ['tension', 1, 0],
  ])('board %s layout %s keeps %i ticks', (boardType, layoutId, expected) => {
    expect(filterByBoard(ticks, boardType, layoutId)).toHaveLength(expected);
  });

  it.each([
    [{ period: 'month' as const, month: '2026-12', year: null }, 1],
    [{ period: 'year' as const, month: null, year: 2026 }, 2],
    [{ period: 'year' as const, month: null, year: 2025 }, 1],
    [{ period: 'allTime' as const, month: null, year: null }, 3],
  ])('period %o keeps %i ticks', (period, expected) => {
    expect(filterByPeriod(ticks, period)).toHaveLength(expected);
  });

  it('lists only months with a send', () => {
    const withAttempt = prepare([...facts, fact({ status: 'attempt', climbedAt: utc(2026, 8, 3, 7) })]);
    expect(monthsWithSends(withAttempt)).toEqual(['2026-12', '2026-11', '2025-12']);
  });
});

describe('seriesMonthRange', () => {
  it.each([
    [
      { period: 'month' as const, month: '2026-12', year: null },
      { fromMonth: '2026-01', toMonth: '2026-12' },
    ],
    [
      { period: 'month' as const, month: '2026-03', year: null },
      { fromMonth: '2025-04', toMonth: '2026-03' },
    ],
    [
      { period: 'year' as const, month: null, year: 2025 },
      { fromMonth: '2025-01', toMonth: '2025-12' },
    ],
    [{ period: 'allTime' as const, month: null, year: null }, null],
  ])('%o spans %o', (scope, expected) => {
    expect(seriesMonthRange(scope)).toEqual(expected);
  });
});
