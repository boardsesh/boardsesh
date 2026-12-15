import { beforeAll, describe, expect, it } from 'vite-plus/test';
import { insertClimb, insertTick, insertUsers, profileSummaryFor } from './helpers/profile-summary-fixture';

/**
 * Which month a tick lands in is read in the viewer's zone, on the server, from
 * the stored UTC instant — except for a tick whose climber reported a day,
 * which keeps that day everywhere.
 */

const CLIMBER = 'profile-scope-climber';
const NEWCOMER = 'profile-scope-newcomer';
const WEEKLY = 'profile-scope-weekly';
const SYDNEY = 'Australia/Sydney';
const AUCKLAND = 'Pacific/Auckland';

beforeAll(async () => {
  await insertUsers(CLIMBER, NEWCOMER, WEEKLY);
  await insertClimb('scope-late', { name: 'Late send' });
  await insertClimb('scope-early', { name: 'Early send' });
  await insertClimb('scope-moon', { boardType: 'moonboard', layoutId: 2 });
  await insertClimb('scope-day', { boardType: 'tension', layoutId: 9 });
  await insertClimb('scope-stale-day', { boardType: 'tension', layoutId: 9 });

  // 23:30 on 31 March in Sydney (AEDT, UTC+11) is still March there.
  await insertTick('scope-t-late', CLIMBER, 'scope-late', { climbedAt: '2026-03-31 12:30:00' });
  // 00:30 on 1 April in Sydney, though UTC still calls it 31 March.
  await insertTick('scope-t-early', CLIMBER, 'scope-early', { climbedAt: '2026-03-31 13:30:00' });
  // MoonBoard CSV rows carry a date, stored at noon UTC: 01:00 on 1 April in
  // Auckland, but the climber said 31 March.
  await insertTick('scope-t-moon', CLIMBER, 'scope-moon', {
    boardType: 'moonboard',
    origin: 'moonboard_import',
    climbedAt: '2026-03-31 12:00:00',
  });
  // A native tick logged for a day, not an instant, while the stored instant is
  // still the one the writer accepted.
  await insertTick('scope-t-day', CLIMBER, 'scope-day', {
    boardType: 'tension',
    climbedAt: '2026-03-31 12:00:00',
    reportingTimePrecision: 'day',
    reportingClimbedAt: '2026-03-31 12:00:00',
    reportingDate: '2026-03-31',
    reportingDateTimeZone: AUCKLAND,
  });
  // Same day precision, but a sync rewrote climbed_at since: the day no longer
  // describes it, so it reads as the instant it now holds.
  await insertTick('scope-t-stale-day', CLIMBER, 'scope-stale-day', {
    boardType: 'tension',
    climbedAt: '2026-03-31 12:00:00',
    reportingTimePrecision: 'day',
    reportingClimbedAt: '2026-03-30 12:00:00',
    reportingDate: '2026-03-30',
    reportingDateTimeZone: AUCKLAND,
  });
  await insertTick('scope-t-newcomer-try', NEWCOMER, 'scope-late', { status: 'attempt', difficulty: null });

  // Kilter ticks in two ISO weeks of early 2026, one Tension send between them,
  // and one Kilter send long before the 12-week window.
  await insertTick('scope-w-feb-send', WEEKLY, 'scope-late', { climbedAt: '2026-02-17 18:00:00' });
  await insertTick('scope-w-feb-try', WEEKLY, 'scope-early', {
    status: 'attempt',
    difficulty: null,
    climbedAt: '2026-02-18 18:00:00',
  });
  await insertTick('scope-w-mar-send', WEEKLY, 'scope-early', { climbedAt: '2026-03-10 18:00:00' });
  await insertTick('scope-w-tension', WEEKLY, 'scope-day', { boardType: 'tension', climbedAt: '2026-03-03 18:00:00' });
  await insertTick('scope-w-old', WEEKLY, 'scope-late', { climbedAt: '2025-06-01 18:00:00' });
});

describe('profileSummary months in the viewer’s zone', () => {
  it('keeps a 23:30 send on the last day of the month in that month, in Sydney', async () => {
    const march = await profileSummaryFor(
      CLIMBER,
      { period: 'month', month: '2026-03', boardType: 'kilter', timeZone: SYDNEY },
      CLIMBER,
    );
    expect(march.scope).toMatchObject({
      period: 'month',
      month: '2026-03',
      fellBackToAllTime: false,
      timeZone: SYDNEY,
    });
    expect(march.totals.sends).toBe(1);
    expect(march.topSends.map((send) => send.climbUuid)).toEqual(['scope-late']);
    expect(march.topSends[0].date).toBe('2026-03-31');
    expect(march.monthSeries.find((entry) => entry.month === '2026-03')?.climbingDays).toEqual(['2026-03-31']);

    const april = await profileSummaryFor(
      CLIMBER,
      { period: 'month', month: '2026-04', boardType: 'kilter', timeZone: SYDNEY },
      CLIMBER,
    );
    expect(april.topSends.map((send) => send.climbUuid)).toEqual(['scope-early']);
    expect(april.topSends[0].date).toBe('2026-04-01');
  });

  it('reads the month in UTC without a zone, and in UTC for one it does not know', async () => {
    for (const timeZone of [undefined, 'Mars/Olympus_Mons']) {
      const summary = await profileSummaryFor(
        CLIMBER,
        { period: 'month', month: '2026-03', boardType: 'kilter', timeZone },
        CLIMBER,
      );
      expect(summary.scope.timeZone).toBe('UTC');
      expect(summary.totals.sends).toBe(2);
    }
  });

  it('keeps a reported day on that day in every zone', async () => {
    const moon = await profileSummaryFor(
      CLIMBER,
      { period: 'month', month: '2026-03', boardType: 'moonboard', timeZone: AUCKLAND },
      CLIMBER,
    );
    expect(moon.scope.fellBackToAllTime).toBe(false);
    expect(moon.topSends[0]).toMatchObject({ climbUuid: 'scope-moon', date: '2026-03-31' });

    const tension = await profileSummaryFor(
      CLIMBER,
      { period: 'month', month: '2026-03', boardType: 'tension', timeZone: AUCKLAND },
      CLIMBER,
    );
    expect(tension.topSends.map((send) => [send.climbUuid, send.date])).toEqual([['scope-day', '2026-03-31']]);
    expect(tension.scope.availableMonths).toEqual(['2026-04', '2026-03']);
  });
});

describe('profileSummary weekly series', () => {
  it('returns 12 weeks ending with the month in scope, ticks in two of them', async () => {
    const summary = await profileSummaryFor(WEEKLY, { period: 'month', month: '2026-03', boardType: 'kilter' }, null);

    // 31 March 2026 is a Tuesday, so the last week starts Monday 30 March.
    expect(summary.weekSeries).toHaveLength(12);
    expect(summary.weekSeries[0].weekStart).toBe('2026-01-12');
    expect(summary.weekSeries[11].weekStart).toBe('2026-03-30');
    const active = summary.weekSeries.filter((week) => week.ticks > 0);
    // February is outside the month but inside the window: the period filter
    // does not apply. The Tension send is off the chosen board.
    expect(active).toEqual([
      { weekStart: '2026-02-16', sends: 1, ticks: 2, sessions: 2, climbingDays: 2 },
      { weekStart: '2026-03-09', sends: 1, ticks: 1, sessions: 1, climbingDays: 1 },
    ]);
    expect(summary.consistency).toEqual({ activeWeeks: 2, totalWeeks: 12 });
    expect(summary.hero.params).toMatchObject({ sends: 1, sessions: 1, climbingDays: 1 });
  });
});

describe('profileSummary short month recap', () => {
  it('recaps a month under ten sends with that month alone', async () => {
    // One Kilter send in March, two Kilter ticks in February and one in 2025 around it.
    const march = await profileSummaryFor(WEEKLY, { period: 'month', month: '2026-03', boardType: 'kilter' }, WEEKLY);
    expect(march.recap).toMatchObject({
      month: '2026-03',
      kind: 'soFar',
      totals: { ticks: 1, sends: 1, sessions: 1, climbingDays: 1 },
      topSend: { climbUuid: 'scope-early', date: '2026-03-10' },
    });
    expect(march.recap?.sessions.map((session) => session.date)).toEqual(['2026-03-10']);
  });
});

describe('profileSummary fall-back', () => {
  it('covers all time when the requested month has no send, and says so', async () => {
    const summary = await profileSummaryFor(CLIMBER, { period: 'month', month: '2025-01' }, CLIMBER);
    expect(summary.scope).toMatchObject({
      period: 'allTime',
      month: null,
      requestedPeriod: 'month',
      requestedMonth: '2025-01',
      fellBackToAllTime: true,
    });
    expect(summary.totals.sends).toBe(5);
    expect(summary.hero).toMatchObject({ key: 'hero.self.soFar', params: { sends: 5, month: '2025-01' } });
    expect(summary.focusMonth).toBe('2025-01');
    // Nothing was sent in January 2025, so it has no recap: never one of all time under its name.
    expect(summary.recap).toBeNull();
  });

  it('stays on the requested month for a climber who never sent anything', async () => {
    const summary = await profileSummaryFor(NEWCOMER, { period: 'month', month: '2026-03' }, null);
    expect(summary.scope).toMatchObject({ period: 'month', fellBackToAllTime: false, availableMonths: [] });
    expect(summary.totals).toMatchObject({ ticks: 1, sends: 0, hardest: null });
    expect(summary.hero.key).toBe('hero.other.none');
    expect(summary.recap).toBeNull();
    expect(summary.topSends).toEqual([]);
  });
});
