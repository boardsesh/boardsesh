import { describe, expect, it } from 'vitest';
import { buildProfileSummary } from '../../summary/build-profile-summary';
import type { ProfileTickFact } from '../../summary/facts';
import { RECAP_MIN_SENDS } from '../../summary/recap';
import { buildYearRecap, buildYearTopSends } from '../../summary/year-recap';
import { establishedClimber, fact, NOW, prepare, SYDNEY, utc } from './fixtures';

/** `count` different climbs sent in Sydney on `isoDay` (`YYYY-MM-DD`), one a minute from 18:00 local. */
function sendsOn(isoDay: string, count: number, overrides: Partial<ProfileTickFact> = {}): ProfileTickFact[] {
  const [year, month, day] = isoDay.split('-').map(Number);
  return Array.from({ length: count }, (_, index) =>
    fact({
      climbUuid: `${overrides.boardType ?? 'kilter'}-${isoDay}-${index}`,
      difficulty: 16 + (index % 3) * 2,
      // 18:00 in Sydney (AEDT, UTC+11) is 07:00 UTC the same day.
      climbedAt: utc(year, month, day, 7, index),
      ...overrides,
    }),
  );
}

function yearOf(facts: readonly ProfileTickFact[], year: number, timeZone = SYDNEY) {
  const ticks = prepare(facts, timeZone).filter((tick) => tick.month.startsWith(`${year}-`));
  return buildYearRecap({ year, yearTicks: ticks });
}

describe('buildYearRecap', () => {
  it('says how many sends a thin year has instead of a story', () => {
    const facts = sendsOn('2026-03-14', RECAP_MIN_SENDS - 1);
    expect(yearOf(facts, 2026)).toEqual({ status: 'belowThreshold', year: 2026, sends: 9 });
    expect(yearOf([], 2026)).toEqual({ status: 'belowThreshold', year: 2026, sends: 0 });
  });

  it('counts repeats once, so ten ticks of five climbs are still under the line', () => {
    const facts = [...sendsOn('2026-03-14', 5), ...sendsOn('2026-03-14', 5)];
    expect(yearOf(facts, 2026)).toMatchObject({ status: 'belowThreshold', sends: 5 });
  });

  it('keeps 23:30 on 31 December and 00:15 on 1 January in their own years, in Sydney', () => {
    const facts = [
      ...sendsOn('2026-06-10', 9),
      // 23:30 on 31 December in Sydney is 12:30 UTC that day.
      fact({ climbUuid: 'last-of-2026', climbedAt: utc(2026, 12, 31, 12, 30) }),
      // 00:15 on 1 January in Sydney is 13:15 UTC on 31 December: 2027 locally, 2026 in UTC.
      fact({ climbUuid: 'first-of-2027', climbedAt: utc(2026, 12, 31, 13, 15) }),
    ];
    const year2026 = yearOf(facts, 2026);
    expect(year2026.status).toBe('ready');
    if (year2026.status !== 'ready') {
      return;
    }
    expect(year2026.sends).toBe(10);
    expect(year2026.recap.climbedDates).toEqual(['2026-06-10', '2026-12-31']);
    expect(year2026.recap.months[11]).toEqual({ month: '2026-12', sends: 1, climbingDays: 1 });
    expect(yearOf(facts, 2027)).toEqual({ status: 'belowThreshold', year: 2027, sends: 1 });

    // Read in UTC the 00:15 send is still 2026, and the year has eleven.
    expect(yearOf(facts, 2026, 'UTC')).toMatchObject({ status: 'ready', sends: 11 });
  });

  it('adds the months, the days and the boards up to the year', () => {
    const facts = [
      ...sendsOn('2026-02-03', 4),
      ...sendsOn('2026-02-20', 3, { boardType: 'tension', layoutId: 9 }),
      ...sendsOn('2026-05-09', 5),
      // A repeat in a later month counts where the climb was first sent.
      fact({ climbUuid: 'kilter-2026-02-03-0', climbedAt: utc(2026, 7, 1, 7) }),
      fact({ climbUuid: 'project', status: 'attempt', climbedAt: utc(2026, 8, 2, 7) }),
    ];
    const result = yearOf(facts, 2026);
    if (result.status !== 'ready') {
      throw new Error('expected a recap');
    }
    const { recap } = result;
    expect(recap.months).toHaveLength(12);
    expect(recap.months.map((entry) => entry.sends)).toEqual([0, 7, 0, 0, 5, 0, 0, 0, 0, 0, 0, 0]);
    expect(recap.months.reduce((sum, entry) => sum + entry.sends, 0)).toBe(recap.totals.sends);
    expect(recap.months.map((entry) => entry.climbingDays)).toEqual([0, 2, 0, 0, 1, 0, 1, 1, 0, 0, 0, 0]);
    expect(recap.climbedDates).toHaveLength(recap.totals.climbingDays);
    expect(recap.boards).toEqual([
      { boardType: 'kilter', sends: 9 },
      { boardType: 'tension', sends: 3 },
    ]);
    expect(recap.busiestDay).toEqual({ date: '2026-05-09', sends: 5 });
  });

  it('names up to three different climbs, a climb at two angles once', () => {
    const facts = [
      ...sendsOn('2026-04-01', 10),
      fact({ climbUuid: 'king', difficulty: 30, angle: 40, climbedAt: utc(2026, 4, 2, 7) }),
      fact({ climbUuid: 'king', difficulty: 29, angle: 45, climbedAt: utc(2026, 4, 2, 8) }),
      fact({ climbUuid: 'queen', difficulty: 28, climbedAt: utc(2026, 4, 3, 7) }),
      fact({ climbUuid: 'jack', difficulty: 26, climbedAt: utc(2026, 4, 4, 7) }),
      fact({ climbUuid: 'ungraded', difficulty: null, climbedAt: utc(2026, 4, 5, 7) }),
    ];
    const ticks = prepare(facts);
    expect(buildYearTopSends(ticks).map((send) => [send.climbUuid, send.angle])).toEqual([
      ['king', 40],
      ['queen', 40],
      ['jack', 40],
    ]);
  });

  it('is part of a year summary, ready or not, and absent for a month', () => {
    const established = establishedClimber();
    const year = buildProfileSummary({
      facts: established,
      scope: { period: 'year', year: 2026 },
      timeZone: SYDNEY,
      now: NOW,
      perspective: 'self',
    });
    expect(year.yearRecap).toMatchObject({ status: 'ready', year: 2026, sends: year.totals.sends });

    // 2025 has no sends: the summary falls back to all time, and the year reads as empty.
    const empty = buildProfileSummary({
      facts: established,
      scope: { period: 'year', year: 2025 },
      timeZone: SYDNEY,
      now: NOW,
      perspective: 'self',
    });
    expect(empty.scope.fellBackToAllTime).toBe(true);
    expect(empty.yearRecap).toEqual({ status: 'belowThreshold', year: 2025, sends: 0 });

    const month = buildProfileSummary({
      facts: established,
      scope: { period: 'month' },
      timeZone: SYDNEY,
      now: NOW,
      perspective: 'self',
    });
    expect(month.yearRecap).toBeNull();
  });

  it('follows the board filter', () => {
    const facts = [...sendsOn('2026-02-03', 8), ...sendsOn('2026-02-20', 4, { boardType: 'tension', layoutId: 9 })];
    const summary = (boardType: string | null) =>
      buildProfileSummary({
        facts,
        scope: { period: 'year', year: 2026, boardType },
        timeZone: SYDNEY,
        now: NOW,
        perspective: 'self',
      }).yearRecap;
    expect(summary(null)).toMatchObject({ status: 'ready', sends: 12 });
    expect(summary('kilter')).toEqual({ status: 'belowThreshold', year: 2026, sends: 8 });
  });
});
