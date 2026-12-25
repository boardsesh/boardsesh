import { describe, expect, it } from 'vitest';
import {
  firstSendOf,
  gradeBonusForV,
  isContributionFactTick,
  isFirstSend,
  isRated,
  isVerifiedBetaLink,
  parseBetaTimestamp,
  passesClimbFilter,
  roundHalfToEven,
  strengthGradeFor,
  trustedDifficulty,
  vGradeOf,
  withinPointsCap,
  withinWeeklyCap,
} from '../guards';
import { compareBetaOrder, comparePickOrder, compareServerOrder, isoWeek, isoWeekStart, utcMonthStart } from '../time';
import { climb, minutesAfter, NOON, tick } from './fixtures';

describe('ISO weeks (UTC)', () => {
  it('labels weeks by their Thursday’s year, Monday 00:00 UTC to Sunday 23:59:59', () => {
    expect(isoWeek(new Date('2026-06-08T00:00:00Z'))).toBe('2026-W24');
    expect(isoWeek(new Date('2026-06-07T23:59:59.999Z'))).toBe('2026-W23');
    expect(isoWeek(new Date('2027-01-01T12:00:00Z'))).toBe('2026-W53');
    expect(isoWeek(new Date('2025-12-29T00:00:00Z'))).toBe('2026-W01');
    expect(isoWeek(new Date('2027-01-04T00:00:00Z'))).toBe('2027-W01');
  });

  it('isoWeekStart inverts isoWeek; utcMonthStart is the 1st at 00:00 UTC', () => {
    for (const week of ['2026-W01', '2026-W24', '2026-W53', '2027-W01']) {
      expect(isoWeek(isoWeekStart(week))).toBe(week);
      expect(isoWeekStart(week).getUTCDay()).toBe(1);
    }
    expect(() => isoWeekStart('2026-06')).toThrow();
    expect(utcMonthStart('2026-06').toISOString()).toBe('2026-06-01T00:00:00.000Z');
  });
});

describe('orders', () => {
  it('pick order is climbed_at then ticks.id; server order is created_at then ticks.id', () => {
    const left = { climbedAt: NOON, createdAt: minutesAfter(NOON, 5), tickId: 2 };
    const right = { climbedAt: NOON, createdAt: NOON, tickId: 1 };
    expect(comparePickOrder(left, right)).toBeGreaterThan(0);
    expect(compareServerOrder(left, right)).toBeGreaterThan(0);
    expect(compareServerOrder({ ...left, createdAt: NOON }, right)).toBeGreaterThan(0);
  });

  it('beta order: parsed time, board, canonical climb, raw climb, link; no time sorts first', () => {
    const base = { epochMicros: 10, boardType: 'kilter', canonicalClimbUuid: 'c', climbUuid: 'c', link: 'b' };
    expect(compareBetaOrder(base, { ...base, epochMicros: 11, link: 'a' })).toBeLessThan(0);
    expect(compareBetaOrder(base, { ...base, climbUuid: 'alias' })).toBeGreaterThan(0);
    expect(compareBetaOrder(base, { ...base, link: 'a' })).toBeGreaterThan(0);
    expect(compareBetaOrder({ ...base, epochMicros: null }, base)).toBeLessThan(0);
    expect(compareBetaOrder({ ...base, epochMicros: null }, { ...base, epochMicros: null })).toBe(0);
  });
});

describe('fact filter and eligibility', () => {
  it('keeps native ticks of any status and non-native sends, never a Kilter-detached tick', () => {
    expect(isContributionFactTick({ origin: 'native', status: 'attempt', kilterDetachedAt: null })).toBe(true);
    expect(isContributionFactTick({ origin: 'aurora_pull', status: 'send', kilterDetachedAt: null })).toBe(true);
    expect(isContributionFactTick({ origin: 'aurora_pull', status: 'attempt', kilterDetachedAt: null })).toBe(false);
    expect(isContributionFactTick({ origin: 'native', status: 'send', kilterDetachedAt: NOON })).toBe(false);
  });

  it('the climb filter refuses drafts, unlisted, hidden, spray and missing climbs', () => {
    expect(passesClimbFilter(climb())).toBe(true);
    expect(passesClimbFilter(climb({ isListed: null }))).toBe(false);
    expect(passesClimbFilter(climb({ boardType: 'spray' }))).toBe(false);
    expect(passesClimbFilter(undefined)).toBe(false);
  });

  it('rated means a quality or a grade opinion', () => {
    expect(isRated({ quality: null, difficulty: 20 })).toBe(true);
    expect(isRated({ quality: null, difficulty: null })).toBe(false);
  });

  it('a first send is the earliest send in pick order, of any origin or audience', () => {
    const imported = tick({ origin: 'json_import', climbedAt: minutesAfter(NOON, -10) });
    const native = tick();
    const attempt = tick({ status: 'attempt', climbedAt: minutesAfter(NOON, -20) });
    expect(firstSendOf([native, imported, attempt])).toBe(imported);
    expect(isFirstSend(native, [native, imported])).toBe(false);
    expect(firstSendOf([attempt])).toBeUndefined();
  });
});

describe('caps', () => {
  it('a weekly cap keeps the first N in the given order', () => {
    expect(withinWeeklyCap([3, 1, 2], (left, right) => left - right, 2)).toEqual([1, 2]);
    expect(withinWeeklyCap([3, 1, 2], (left, right) => left - right, 0)).toEqual([]);
  });

  it('a points cap pays min(points, cap − paid) and drops rows left at 0', () => {
    const rows = [3, 3, 3, 1].map((points, order) => ({ points, order }));
    expect(withinPointsCap(rows, (left, right) => left.order - right.order, 7)).toEqual([
      { points: 3, order: 0 },
      { points: 3, order: 1 },
      { points: 1, order: 2 },
    ]);
  });
});

describe('strength grade (2.1.1)', () => {
  const moon = { boardType: 'moonboard', localGrade: null, confidence: null };

  it('trusts confirmed or provisional crowd grades first', () => {
    expect(
      trustedDifficulty({ boardType: 'kilter', localGrade: 20, confidence: 'confirmed', benchmarkDifficulty: null }),
    ).toEqual({ difficulty: 20, source: 'crowd' });
    expect(
      trustedDifficulty({ boardType: 'kilter', localGrade: 20, confidence: 'low', benchmarkDifficulty: 25 }),
    ).toBeNull();
  });

  it('never falls back to the catalogue once the crowd confidence is trusted (users.sql CASE)', () => {
    for (const localGrade of [null, Number.NaN]) {
      expect(trustedDifficulty({ ...moon, localGrade, confidence: 'provisional', benchmarkDifficulty: 22 })).toBeNull();
    }
  });

  it('rounds a tie to the even integer, as Postgres round(double precision) does', () => {
    expect([20.5, 21.5, 22.4, 22.6, 23].map(roundHalfToEven)).toEqual([20, 22, 22, 23, 23]);
    const boulderNames = new Map([
      [20, '6c/V5'],
      [21, '7a/V6'],
    ]);
    const lookup = (_board: string, difficulty: number) => boulderNames.get(difficulty) ?? null;
    // 20.5 reads difficulty 20 (V5, bonus 2), never 21 (V6, bonus 3).
    expect(strengthGradeFor({ ...moon, benchmarkDifficulty: 20.5 }, lookup)).toEqual({
      gradeBonus: 2,
      gradeSource: 'catalogue',
    });
  });

  it('falls back to a real MoonBoard benchmark only; NaN, 0 and negative are not real (D11)', () => {
    expect(trustedDifficulty({ ...moon, benchmarkDifficulty: 22 })).toEqual({ difficulty: 22, source: 'catalogue' });
    for (const benchmarkDifficulty of [Number.NaN, 0, -3, null]) {
      expect(trustedDifficulty({ ...moon, benchmarkDifficulty })).toBeNull();
    }
  });

  it('maps V grades to floor(V / 2) capped at 5', () => {
    expect(vGradeOf('6a/V3')).toBe(3);
    expect(vGradeOf('8B+/V14')).toBe(14);
    expect(vGradeOf('6a')).toBeNull();
    expect([
      gradeBonusForV(null),
      gradeBonusForV(1),
      gradeBonusForV(3),
      gradeBonusForV(10),
      gradeBonusForV(14),
    ]).toEqual([0, 0, 1, 5, 5]);
  });

  it('looks the grade up at round(difficulty); a NaN MoonBoard stats row gives bonus 0, never an error', () => {
    const boulderNames = new Map([[22, '7B/V8']]);
    const lookup = (_board: string, difficulty: number) => boulderNames.get(difficulty) ?? null;
    expect(strengthGradeFor({ ...moon, benchmarkDifficulty: 21.6 }, lookup)).toEqual({
      gradeBonus: 4,
      gradeSource: 'catalogue',
    });
    expect(strengthGradeFor({ ...moon, benchmarkDifficulty: Number.NaN }, lookup)).toEqual({
      gradeBonus: 0,
      gradeSource: 'none',
    });
    expect(strengthGradeFor({ ...moon, benchmarkDifficulty: 30 }, lookup)).toEqual({
      gradeBonus: 0,
      gradeSource: 'none',
    });
  });
});

describe('beta helpers', () => {
  it('parses ISO and Aurora timestamps to the microsecond', () => {
    expect(parseBetaTimestamp('2026-06-10T12:00:00.123456Z')?.epochMicros).toBe(
      Date.UTC(2026, 5, 10, 12) * 1000 + 123_456,
    );
    expect(parseBetaTimestamp('2026-06-10 12:00:00.000001')?.epochMicros).toBe(Date.UTC(2026, 5, 10, 12) * 1000 + 1);
    expect(parseBetaTimestamp('2026-06-10T14:00:00+02:00')?.at.toISOString()).toBe('2026-06-10T12:00:00.000Z');
    expect(parseBetaTimestamp('')).toBeNull();
    expect(parseBetaTimestamp('last week')).toBeNull();
  });

  it('verifies Aurora rows and validated Instagram rows only', () => {
    const link = { origin: 'user' as const, videoIdentity: 'instagram:A', thumbnail: null, foreignUsername: null };
    expect(isVerifiedBetaLink({ ...link, origin: 'aurora', videoIdentity: 'raw:x' })).toBe(true);
    expect(isVerifiedBetaLink({ ...link, thumbnail: 'https://t' })).toBe(true);
    expect(isVerifiedBetaLink(link)).toBe(false);
    expect(isVerifiedBetaLink({ ...link, videoIdentity: 'tiktok:A', thumbnail: 'https://t' })).toBe(false);
  });
});
