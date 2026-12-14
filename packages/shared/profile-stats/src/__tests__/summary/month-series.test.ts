import { describe, expect, it } from 'vitest';
import { buildMonthSeries } from '../../summary/month-series';
import { establishedClimber, fact, LOS_ANGELES, prepare, SYDNEY, typicalClimber, utc } from './fixtures';

describe('buildMonthSeries', () => {
  it('gives the typical climber one month with its two climbing days', () => {
    expect(buildMonthSeries(prepare(typicalClimber()))).toEqual([
      {
        month: '2026-12',
        sends: 6,
        flashes: 2,
        ticks: 11,
        hardest: { difficulty: 20, boardType: 'kilter' },
        climbingDays: ['2026-12-03', '2026-12-10'],
      },
    ]);
  });

  it('gives the established climber eleven months, oldest first, each with its hardest send', () => {
    const series = buildMonthSeries(prepare(establishedClimber()));
    expect(series.map((entry) => entry.month)).toEqual([
      '2026-02',
      '2026-03',
      '2026-04',
      '2026-05',
      '2026-06',
      '2026-07',
      '2026-08',
      '2026-09',
      '2026-10',
      '2026-11',
      '2026-12',
    ]);
    for (const entry of series) {
      expect(entry).toMatchObject({ sends: 14, flashes: 2, ticks: 20 });
      expect(entry.climbingDays).toEqual([`${entry.month}-05`, `${entry.month}-12`]);
      expect(entry.hardest?.difficulty).toBe(26);
    }
  });

  it('leaves a month with nothing logged out instead of drawing a zero', () => {
    const facts = [fact({ climbedAt: utc(2026, 2, 10, 7) }), fact({ climbedAt: utc(2026, 5, 10, 7) })];
    expect(buildMonthSeries(prepare(facts)).map((entry) => entry.month)).toEqual(['2026-02', '2026-05']);
  });

  it('keeps a month of attempts only, with zero sends and its climbing days', () => {
    const facts = [fact({ status: 'attempt', climbedAt: utc(2026, 3, 10, 7) })];
    expect(buildMonthSeries(prepare(facts))).toEqual([
      { month: '2026-03', sends: 0, flashes: 0, ticks: 1, hardest: null, climbingDays: ['2026-03-10'] },
    ]);
  });

  it('is empty without ticks', () => {
    expect(buildMonthSeries([])).toEqual([]);
  });

  it.each([
    // 00:30 on 1 December in Sydney is still 30 November in UTC and Los Angeles.
    [SYDNEY, '2026-11-30T13:30:00Z', '2026-12'],
    [LOS_ANGELES, '2026-11-30T13:30:00Z', '2026-11'],
    // 23:30 on 30 November in Los Angeles is already 1 December in UTC and Sydney.
    [LOS_ANGELES, '2026-12-01T07:30:00Z', '2026-11'],
    [SYDNEY, '2026-12-01T07:30:00Z', '2026-12'],
  ])('puts a send in %s at %s in %s', (timeZone, climbedAt, expectedMonth) => {
    expect(buildMonthSeries(prepare([fact({ climbedAt })], timeZone)).map((entry) => entry.month)).toEqual([
      expectedMonth,
    ]);
  });

  it('files a day-precision import under its reported month in every zone', () => {
    const imported = fact({ climbedAt: '2026-11-30 12:00:00', dayPrecision: true, origin: 'moonboard_import' });
    for (const timeZone of ['Pacific/Kiritimati', SYDNEY, 'UTC', LOS_ANGELES, 'Pacific/Pago_Pago']) {
      expect(buildMonthSeries(prepare([imported], timeZone))[0]).toMatchObject({
        month: '2026-11',
        climbingDays: ['2026-11-30'],
      });
    }
  });
});
