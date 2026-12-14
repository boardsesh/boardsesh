import { describe, expect, it } from 'vitest';
import { buildProfileSummary, type BuildProfileSummaryInput } from '../../summary/build-profile-summary';
import type { ProfileTickFact } from '../../summary/facts';
import { addDays } from '../../summary/month-bucket';
import type { ResolvedProfileScope } from '../../summary/scope';
import { buildConsistency, buildWeekSeries, weekSeriesEndDate, WEEK_SERIES_WEEKS } from '../../summary/week-series';
import { establishedClimber, fact, LOS_ANGELES, NOW, prepare, SYDNEY, utc } from './fixtures';

function summaryOf(facts: readonly ProfileTickFact[], overrides: Partial<BuildProfileSummaryInput> = {}) {
  return buildProfileSummary({
    facts,
    scope: { period: 'allTime' },
    timeZone: SYDNEY,
    now: NOW,
    perspective: 'self',
    ...overrides,
  });
}

/** The week entry starting on `weekStart`. */
function weekOf(series: ReturnType<typeof buildWeekSeries>, weekStart: string) {
  return series.find((week) => week.weekStart === weekStart);
}

describe('buildWeekSeries', () => {
  it('gives a climber with no ticks twelve empty weeks ending this week', () => {
    const series = buildWeekSeries([], '2026-12-14');
    expect(series).toHaveLength(WEEK_SERIES_WEEKS);
    expect(series[0].weekStart).toBe('2026-09-28');
    expect(series[11]).toEqual({ weekStart: '2026-12-14', sends: 0, ticks: 0, sessions: 0, climbingDays: 0 });
    expect(series.map((week, index) => week.weekStart === addDays('2026-09-28', index * 7))).not.toContain(false);
    expect(buildConsistency(series)).toEqual({ activeWeeks: 0, totalWeeks: 12 });
  });

  it.each([
    // Sunday 13 December 23:30 and Monday 14 December 00:30, local time.
    [SYDNEY, '2026-12-13T12:30:00Z', '2026-12-13T13:30:00Z'],
    [LOS_ANGELES, '2026-12-14T07:30:00Z', '2026-12-14T08:30:00Z'],
    // A DST week: Sydney springs forward on Sunday 4 October...
    [SYDNEY, '2026-10-04T12:30:00Z', '2026-10-04T13:30:00Z'],
    // ...and Los Angeles falls back on Sunday 1 November, a 25-hour day.
    [LOS_ANGELES, '2026-11-02T07:30:00Z', '2026-11-02T08:30:00Z'],
  ])('splits Sunday 23:30 and Monday 00:30 into two weeks in %s (%s)', (timeZone, sundayLate, mondayEarly) => {
    // One session over local midnight: it counts once in each week.
    const facts = [
      fact({ climbUuid: 'sunday', sessionId: 'late', climbedAt: sundayLate }),
      fact({ climbUuid: 'monday', sessionId: 'late', status: 'attempt', climbedAt: mondayEarly }),
    ];
    const ticks = prepare(facts, timeZone);
    const [sunday, monday] = ticks.map((tick) => tick.date);
    expect(new Date(`${sunday}T00:00:00Z`).getUTCDay()).toBe(0);
    expect(new Date(`${monday}T00:00:00Z`).getUTCDay()).toBe(1);

    const series = buildWeekSeries(ticks, monday);
    expect(series[11]).toEqual({ weekStart: monday, sends: 0, ticks: 1, sessions: 1, climbingDays: 1 });
    expect(series[10]).toEqual({ weekStart: addDays(sunday, -6), sends: 1, ticks: 1, sessions: 1, climbingDays: 1 });
    expect(buildConsistency(series).activeWeeks).toBe(2);
  });

  it('adds up to the ticks in its window, and counts a send once a week', () => {
    const ticks = prepare(establishedClimber());
    const series = buildWeekSeries(ticks, '2026-12-14');
    const windowEnd = addDays(series[11].weekStart, 6);
    const inWindow = ticks.filter((tick) => tick.date >= series[0].weekStart && tick.date <= windowEnd);
    expect(inWindow.length).toBeGreaterThan(0);
    expect(series.reduce((sum, week) => sum + week.ticks, 0)).toBe(inWindow.length);
    // Every session sends seven new climbs, so weekly sends add up to the window's.
    const sentInWindow = new Set(
      inWindow.filter((tick) => tick.fact.status !== 'attempt').map((tick) => tick.fact.climbUuid),
    );
    expect(series.reduce((sum, week) => sum + week.sends, 0)).toBe(sentInWindow.size);
    // Sessions on the 5th and 12th of each month: October to December.
    expect(weekOf(series, '2026-10-12')).toMatchObject({ ticks: 10, sends: 7, sessions: 1, climbingDays: 1 });
    expect(buildConsistency(series)).toEqual({
      activeWeeks: series.filter((week) => week.ticks > 0).length,
      totalWeeks: 12,
    });
  });

  it('does not mutate or reorder the ticks it is given', () => {
    const ticks = prepare(establishedClimber());
    const snapshot = [...ticks];
    buildWeekSeries(ticks, '2026-12-14');
    expect(ticks).toEqual(snapshot);
  });
});

describe('weekSeriesEndDate', () => {
  const scopeOf = (period: ResolvedProfileScope['period'], month: string | null, year: number | null) => ({
    period,
    month,
    year,
  });

  it.each([
    ['this month', scopeOf('month', '2026-12', null), '2026-12-14'],
    ['a past month ending on a Wednesday', scopeOf('month', '2026-09', null), '2026-09-30'],
    ['a past February in a leap year', scopeOf('month', '2028-02', null), '2028-02-29'],
    ['this year', scopeOf('year', null, 2026), '2026-12-14'],
    ['a past year', scopeOf('year', null, 2025), '2025-12-31'],
    ['all time', scopeOf('allTime', null, null), '2026-12-14'],
  ])('ends %s on %s', (_label, scope, expected) => {
    expect(weekSeriesEndDate(scope, '2026-12-14')).toBe(expected);
  });
});

describe('buildProfileSummary weekSeries', () => {
  it('ends a past month’s series with the week holding its last day, past the month’s end', () => {
    const facts = [
      fact({ climbUuid: 'in-month', climbedAt: utc(2026, 9, 29, 2) }),
      fact({ climbUuid: 'after-month', climbedAt: utc(2026, 10, 2, 2) }),
      fact({ climbUuid: 'after-window', climbedAt: utc(2026, 10, 6, 2) }),
      fact({ climbUuid: 'before-window', climbedAt: utc(2026, 7, 12, 2) }),
      fact({ climbUuid: 'first-week', climbedAt: utc(2026, 7, 13, 2) }),
    ];
    const summary = summaryOf(facts, { scope: { period: 'month', month: '2026-09' } });
    expect(summary.scope).toMatchObject({ period: 'month', month: '2026-09', fellBackToAllTime: false });
    expect(summary.totals.ticks).toBe(1);
    expect(summary.weekSeries[0]).toMatchObject({ weekStart: '2026-07-13', ticks: 1 });
    expect(summary.weekSeries[11]).toMatchObject({ weekStart: '2026-09-28', ticks: 2, sends: 2 });
    expect(summary.weekSeries.reduce((sum, week) => sum + week.ticks, 0)).toBe(3);
    expect(summary.consistency).toEqual({ activeWeeks: 2, totalWeeks: 12 });
  });

  it('follows the board filter but not the period', () => {
    const facts = [
      fact({ boardType: 'tension', layoutId: 10, climbUuid: 'nov', climbedAt: utc(2026, 11, 20, 2) }),
      fact({ boardType: 'tension', layoutId: 10, climbUuid: 'dec', climbedAt: utc(2026, 12, 8, 2) }),
      fact({ climbUuid: 'kilter', climbedAt: utc(2026, 12, 9, 2) }),
    ];
    const summary = summaryOf(facts, { scope: { period: 'month', boardType: 'tension' } });
    expect(summary.totals.ticks).toBe(1);
    expect(summary.weekSeries.map((week) => week.ticks).filter((ticks) => ticks > 0)).toEqual([1, 1]);
    expect(weekOf(summary.weekSeries, '2026-11-16')).toMatchObject({ ticks: 1, sends: 1 });
    expect(weekOf(summary.weekSeries, '2026-12-07')).toMatchObject({ ticks: 1, sends: 1 });
    expect(summary.consistency.activeWeeks).toBe(2);
  });

  it('ends with the current week after a fall-back to all time', () => {
    const facts = [fact({ climbedAt: utc(2026, 6, 2, 2) })];
    const summary = summaryOf(facts, { scope: { period: 'month', month: '2026-12' } });
    expect(summary.scope.fellBackToAllTime).toBe(true);
    expect(summary.weekSeries[11].weekStart).toBe('2026-12-14');
    expect(summary.consistency.activeWeeks).toBe(0);
  });

  it('gives the hero the sessions and climbing days of the resolved scope', () => {
    const summary = summaryOf(establishedClimber(), { scope: { period: 'month' } });
    expect(summary.hero.params).toMatchObject({ sends: 14, sessions: 2, climbingDays: 2 });
    expect(summary.hero.params).toMatchObject({
      sessions: summary.totals.sessions,
      climbingDays: summary.totals.climbingDays,
    });
  });
});
