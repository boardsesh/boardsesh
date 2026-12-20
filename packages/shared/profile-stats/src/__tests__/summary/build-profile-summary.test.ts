import { describe, expect, it } from 'vitest';
import { buildProfileSummary, type BuildProfileSummaryInput } from '../../summary/build-profile-summary';
import type { ProfileTickFact } from '../../summary/facts';
import { establishedClimber, fact, NOW, SYDNEY, typicalClimber, utc } from './fixtures';

function summaryOf(facts: readonly ProfileTickFact[], overrides: Partial<BuildProfileSummaryInput> = {}) {
  return buildProfileSummary({
    facts,
    scope: { period: 'month' },
    timeZone: SYDNEY,
    now: NOW,
    perspective: 'self',
    ...overrides,
  });
}

describe('buildProfileSummary', () => {
  it('summarises the typical climber’s December', () => {
    const summary = summaryOf(typicalClimber());
    expect(summary.scope).toMatchObject({ period: 'month', month: '2026-12', fellBackToAllTime: false });
    expect(summary.hero).toEqual({
      key: 'hero.self.month',
      params: {
        sends: 6,
        sessions: 2,
        climbingDays: 2,
        month: '2026-12',
        year: null,
        hardest: { difficulty: 20, boardType: 'kilter' },
      },
    });
    expect(summary.totals).toMatchObject({ ticks: 11, sends: 6, flashes: 2, sessions: 2 });
    expect(summary.gradePyramid.map((row) => row.difficulty)).toEqual([20, 18, 16]);
    expect(summary.topSends).toHaveLength(6);
    expect(summary.angles).toEqual([{ angle: 40, sends: 6, ticks: 11 }]);
    expect(summary.boards).toEqual([{ boardType: 'kilter', layoutId: 1, sends: 6, ticks: 11 }]);
    expect(summary.monthSeries.map((entry) => entry.month)).toEqual(['2026-12']);
    expect(summary.focusMonth).toBe('2026-12');
    // Six sends is under the threshold: a short recap of December's own sends.
    expect(summary.recap).toMatchObject({ kind: 'soFar', month: '2026-12', totals: { sends: 6 } });
  });

  describe('the established climber', () => {
    const facts = establishedClimber();

    it('gets a full December recap and a series of the twelve months to December', () => {
      const summary = summaryOf(facts);
      expect(summary.totals).toMatchObject({ ticks: 20, sends: 14, flashes: 2, sessions: 2 });
      expect(summary.recap).toMatchObject({ kind: 'full', month: '2026-12', totals: { sends: 14 } });
      // January has nothing logged, so the series starts in February.
      expect(summary.monthSeries).toHaveLength(11);
      expect(summary.monthSeries[0].month).toBe('2026-02');
    });

    it('covers everything all time', () => {
      const summary = summaryOf(facts, { scope: { period: 'allTime' } });
      expect(summary.hero.key).toBe('hero.self.allTime');
      expect(summary.totals).toMatchObject({ ticks: 220, sends: 154, flashes: 22, sessions: 22 });
      expect(summary.gradePyramid).toHaveLength(8);
      expect(summary.topSends).toHaveLength(12);
      expect(summary.angles.map((angle) => angle.angle)).toEqual([40, 45]);
      expect(summary.focusMonth).toBe('2026-12');
      expect(summary.scope.availableMonths).toHaveLength(11);
    });

    it('covers one year and focuses on its latest month', () => {
      const summary = summaryOf(facts, { scope: { period: 'year', year: 2026 } });
      expect(summary.hero).toMatchObject({ key: 'hero.self.year', params: { sends: 154, year: 2026 } });
      expect(summary.focusMonth).toBe('2026-12');
    });

    it('recaps a short month with that month alone, on its own scope and as the latest month of all time', () => {
      // November cut down to three sends of grade 12, under 140 harder sends in the other months.
      const shortNovember = [
        ...facts.filter((tick) => !tick.climbedAt.startsWith('2026-11')),
        fact({ climbUuid: 'nov-a', difficulty: 12, climbedAt: utc(2026, 11, 20, 7) }),
        fact({ climbUuid: 'nov-b', difficulty: 12, climbedAt: utc(2026, 11, 20, 8) }),
        fact({ climbUuid: 'nov-c', difficulty: 12, climbedAt: utc(2026, 11, 27, 7) }),
      ];
      const onlyNovember = {
        month: '2026-11',
        kind: 'soFar',
        totals: { sends: 3, sessions: 2, climbingDays: 2, hardest: { difficulty: 12 } },
        grades: [{ difficulty: 12, sends: 3 }],
        topSend: { climbUuid: 'nov-c', difficulty: 12 },
      };
      const november = summaryOf(shortNovember, { scope: { period: 'month', month: '2026-11' } });
      expect(november.recap).toMatchObject(onlyNovember);
      expect(november.recap?.sessions.every((session) => session.date.startsWith('2026-11-'))).toBe(true);

      const withoutDecember = shortNovember.filter((tick) => !tick.climbedAt.startsWith('2026-12'));
      expect(summaryOf(withoutDecember, { scope: { period: 'allTime' } }).recap).toMatchObject(onlyNovember);
    });
  });

  it('reads as empty with no ticks', () => {
    const summary = summaryOf([]);
    expect(summary).toEqual({
      scope: {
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
        timeZone: SYDNEY,
      },
      hero: {
        key: 'hero.self.none',
        params: { sends: 0, sessions: 0, climbingDays: 0, month: '2026-12', year: null, hardest: null },
      },
      totals: { ticks: 0, sends: 0, flashes: 0, sessions: 0, climbingDays: 0, hardest: null, hasImportedTicks: false },
      boards: [],
      angles: [],
      gradePyramid: [],
      topSends: [],
      monthSeries: [],
      // Twelve empty weeks ending with this week (Monday 14 December in Sydney).
      weekSeries: Array.from({ length: 12 }, (_, index) => ({
        weekStart: new Date(Date.UTC(2026, 11, 14 - (11 - index) * 7)).toISOString().slice(0, 10),
        sends: 0,
        ticks: 0,
        sessions: 0,
        climbingDays: 0,
      })),
      consistency: { activeWeeks: 0, totalWeeks: 12 },
      focusMonth: '2026-12',
      recap: null,
      yearRecap: null,
    });
  });

  it('reads attempts only as no sends, but still counts the sessions and days', () => {
    const facts = [
      fact({ status: 'attempt', climbedAt: utc(2026, 12, 3, 7) }),
      fact({ status: 'attempt', climbedAt: utc(2026, 12, 5, 7) }),
    ];
    const summary = summaryOf(facts);
    expect(summary.hero.key).toBe('hero.self.none');
    expect(summary.scope.fellBackToAllTime).toBe(false);
    expect(summary.totals).toMatchObject({ ticks: 2, sends: 0, sessions: 2 });
    expect(summary.monthSeries).toEqual([
      { month: '2026-12', sends: 0, flashes: 0, ticks: 2, hardest: null, climbingDays: ['2026-12-03', '2026-12-05'] },
    ]);
    expect(summary.recap).toBeNull();
  });

  it('falls back to all time when this month has no send, and says so', () => {
    const novemberClimber = [
      fact({ climbUuid: 'old', difficulty: 18, climbedAt: utc(2026, 6, 2, 7) }),
      fact({ climbUuid: 'nov', difficulty: 22, climbedAt: utc(2026, 11, 20, 7) }),
      fact({ climbUuid: 'dec-try', status: 'attempt', climbedAt: utc(2026, 12, 3, 7) }),
    ];
    const summary = summaryOf(novemberClimber, { perspective: 'other' });
    expect(summary.scope).toMatchObject({ period: 'allTime', fellBackToAllTime: true, requestedMonth: '2026-12' });
    expect(summary.hero).toEqual({
      key: 'hero.other.soFar',
      params: {
        sends: 2,
        sessions: 3,
        climbingDays: 3,
        month: '2026-12',
        year: null,
        hardest: { difficulty: 22, boardType: 'kilter' },
      },
    });
    expect(summary.totals).toMatchObject({ ticks: 3, sends: 2 });
    expect(summary.monthSeries.map((entry) => entry.month)).toEqual(['2026-06', '2026-11', '2026-12']);
    expect(summary.focusMonth).toBe('2026-12');
    // December has no send of its own, so there is no recap: never an all-time one under its name.
    expect(summary.recap).toBeNull();
  });

  it('scopes to one board, while the board menu still lists the others', () => {
    const facts = [
      ...typicalClimber(),
      fact({ boardType: 'tension', layoutId: 10, climbUuid: 't', difficulty: 24, climbedAt: utc(2026, 12, 4, 7) }),
    ];
    const summary = summaryOf(facts, { scope: { period: 'month', boardType: 'tension', layoutId: 10 } });
    expect(summary.totals).toMatchObject({ ticks: 1, sends: 1, hardest: { difficulty: 24, boardType: 'tension' } });
    expect(summary.boards).toEqual([
      { boardType: 'kilter', layoutId: 1, sends: 6, ticks: 11 },
      { boardType: 'tension', layoutId: 10, sends: 1, ticks: 1 },
    ]);
  });

  it('flags imported ticks in scope', () => {
    const facts = [fact({ origin: 'moonboard_import', dayPrecision: true, climbedAt: '2026-12-02 12:00:00' })];
    expect(summaryOf(facts).totals.hasImportedTicks).toBe(true);
  });

  it('reads days in UTC when the zone is unknown, and picks the month from now in that zone', () => {
    // 1 December 2026 05:00 UTC is still 30 November in Los Angeles.
    const now = Date.parse('2026-12-01T05:00:00Z');
    expect(summaryOf([], { timeZone: 'Atlantis/Lost', now }).scope).toMatchObject({
      timeZone: 'UTC',
      month: '2026-12',
    });
    expect(summaryOf([], { timeZone: 'America/Los_Angeles', now }).scope.month).toBe('2026-11');
  });
});
