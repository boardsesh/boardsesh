import { describe, expect, it } from 'vitest';
import type { ProfileGradeRef, ProfilePerspective } from '../../summary/facts';
import { buildHeroSentence, heroPeriodIsOver, type HeroSentence } from '../../summary/hero-sentence';
import type { ResolvedProfileScope } from '../../summary/scope';

function scopeOf(overrides: Partial<ResolvedProfileScope>): ResolvedProfileScope {
  return {
    period: 'month',
    month: '2026-12',
    year: null,
    requestedPeriod: 'month',
    requestedMonth: '2026-12',
    requestedYear: null,
    fellBackToAllTime: false,
    boardType: null,
    layoutId: null,
    availableMonths: [],
    availableYears: [],
    timeZone: 'UTC',
    ...overrides,
  };
}

const V6: ProfileGradeRef = { difficulty: 21, boardType: 'kilter' };
const monthScope = scopeOf({});
const yearScope = scopeOf({
  period: 'year',
  month: null,
  year: 2026,
  requestedPeriod: 'year',
  requestedMonth: null,
  requestedYear: 2026,
});
const allTimeScope = scopeOf({ period: 'allTime', month: null, requestedPeriod: 'allTime', requestedMonth: null });
const fellBackFromMonth = scopeOf({ period: 'allTime', month: null, fellBackToAllTime: true });
const fellBackFromYear = scopeOf({
  period: 'allTime',
  month: null,
  requestedPeriod: 'year',
  requestedMonth: null,
  requestedYear: 2025,
  fellBackToAllTime: true,
});

describe('buildHeroSentence', () => {
  it.each<[string, ResolvedProfileScope, number, ProfileGradeRef | null, ProfilePerspective, HeroSentence]>([
    [
      '14 sends in December, hardest V6',
      monthScope,
      14,
      V6,
      'self',
      {
        key: 'hero.self.month',
        params: { sends: 14, sessions: 4, climbingDays: 3, month: '2026-12', year: null, hardest: V6 },
      },
    ],
    [
      'the same, on someone else’s profile',
      monthScope,
      14,
      V6,
      'other',
      {
        key: 'hero.other.month',
        params: { sends: 14, sessions: 4, climbingDays: 3, month: '2026-12', year: null, hardest: V6 },
      },
    ],
    [
      'a year',
      yearScope,
      120,
      V6,
      'self',
      {
        key: 'hero.self.year',
        params: { sends: 120, sessions: 4, climbingDays: 3, month: null, year: 2026, hardest: V6 },
      },
    ],
    [
      'all time',
      allTimeScope,
      540,
      V6,
      'other',
      {
        key: 'hero.other.allTime',
        params: { sends: 540, sessions: 4, climbingDays: 3, month: null, year: null, hardest: V6 },
      },
    ],
    [
      'nothing this month yet, 540 so far',
      fellBackFromMonth,
      540,
      V6,
      'self',
      {
        key: 'hero.self.soFar',
        params: { sends: 540, sessions: 4, climbingDays: 3, month: '2026-12', year: null, hardest: V6 },
      },
    ],
    [
      'nothing in 2025, 540 so far',
      fellBackFromYear,
      540,
      V6,
      'other',
      {
        key: 'hero.other.soFar',
        params: { sends: 540, sessions: 4, climbingDays: 3, month: null, year: 2025, hardest: V6 },
      },
    ],
    [
      'no sends yet',
      monthScope,
      0,
      null,
      'self',
      {
        key: 'hero.self.none',
        params: { sends: 0, sessions: 4, climbingDays: 3, month: '2026-12', year: null, hardest: null },
      },
    ],
    [
      'no sends yet, on someone else’s profile',
      allTimeScope,
      0,
      null,
      'other',
      {
        key: 'hero.other.none',
        params: { sends: 0, sessions: 4, climbingDays: 3, month: null, year: null, hardest: null },
      },
    ],
    [
      'sends with no grade',
      monthScope,
      3,
      null,
      'self',
      {
        key: 'hero.self.monthUngraded',
        params: { sends: 3, sessions: 4, climbingDays: 3, month: '2026-12', year: null, hardest: null },
      },
    ],
    [
      'so far with no grade',
      fellBackFromMonth,
      3,
      null,
      'other',
      {
        key: 'hero.other.soFarUngraded',
        params: { sends: 3, sessions: 4, climbingDays: 3, month: '2026-12', year: null, hardest: null },
      },
    ],
  ])('%s', (_label, scope, sends, hardest, perspective, expected) => {
    const totals = { sends, sessions: 4, climbingDays: 3, hardest };
    expect(buildHeroSentence({ scope, totals, perspective })).toEqual(expected);
  });

  it('never names a hardest grade without a send', () => {
    const totals = { sends: 0, sessions: 4, climbingDays: 3, hardest: V6 };
    const sentence = buildHeroSentence({ scope: monthScope, totals, perspective: 'self' });
    expect(sentence).toEqual({
      key: 'hero.self.none',
      params: { sends: 0, sessions: 4, climbingDays: 3, month: '2026-12', year: null, hardest: null },
    });
  });

  // Every key the clients need a string for: perspective × kind × graded.
  const scopesByKind = { month: monthScope, year: yearScope, allTime: allTimeScope, soFar: fellBackFromMonth };
  const cases = (['self', 'other'] as const).flatMap((perspective) => [
    ...Object.entries(scopesByKind).flatMap(([kind, scope]) => [
      { perspective, scope, sends: 5, hardest: V6, key: `hero.${perspective}.${kind}` },
      { perspective, scope, sends: 5, hardest: null, key: `hero.${perspective}.${kind}Ungraded` },
    ]),
    { perspective, scope: monthScope, sends: 0, hardest: null, key: `hero.${perspective}.none` },
    { perspective, scope: yearScope, sends: 0, hardest: V6, key: `hero.${perspective}.none` },
  ]);
  it.each(cases)('picks $key', ({ perspective, scope, sends, hardest, key }) => {
    const sentence = buildHeroSentence({
      scope,
      totals: { sends, sessions: 2, climbingDays: 2, hardest },
      perspective,
    });
    expect(sentence.key).toBe(key);
    expect(sentence.params).toMatchObject({ sends, sessions: 2, climbingDays: 2 });
  });
});

describe('heroPeriodIsOver', () => {
  it.each([
    [{ month: '2026-11', year: null }, '2026-12', true],
    [{ month: '2026-12', year: null }, '2026-12', false],
    [{ month: '2027-01', year: null }, '2026-12', false],
    [{ month: null, year: 2025 }, '2026-01', true],
    [{ month: null, year: 2026 }, '2026-12', false],
    // All time names no period; no clock cannot tell.
    [{ month: null, year: null }, '2026-12', false],
    [{ month: '2026-11', year: null }, null, false],
  ])('%o against %s is %s', (params, currentMonth, over) => {
    expect(heroPeriodIsOver(params, currentMonth)).toBe(over);
  });
});
