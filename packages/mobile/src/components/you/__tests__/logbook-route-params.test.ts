import { describe, expect, it } from 'vitest';
import { parseLogbookRouteScope, type LogbookRouteParams } from '../logbook-route-params';

// Every expected date is a calendar day, built from local Y/M/D parts on both
// sides, so the table reads the same in every time zone the suite runs in.
const december2026 = { dateWindow: 'custom', fromDate: '2026-12-01', toDate: '2026-12-31' };
const year2026 = { dateWindow: 'custom', fromDate: '2026-01-01', toDate: '2026-12-31' };

describe('parseLogbookRouteScope: the date scope', () => {
  const cases: Array<[string, LogbookRouteParams, unknown]> = [
    ['no params', {}, null],
    ['period=allTime', { period: 'allTime' }, { dateWindow: 'any' }],
    ['period=allTime ignores a month', { period: 'allTime', month: '2026-12' }, { dateWindow: 'any' }],
    ['period=month with a month', { period: 'month', month: '2026-12' }, december2026],
    ['period=month alone is "This month"', { period: 'month' }, { dateWindow: 'month' }],
    ['period=month with a bad month is "This month"', { period: 'month', month: '2026-13' }, { dateWindow: 'month' }],
    ['period=month ignores a year', { period: 'month', year: '2026' }, { dateWindow: 'month' }],
    ['period=year with a year', { period: 'year', year: '2026' }, year2026],
    ['period=year alone is "This year"', { period: 'year' }, { dateWindow: 'year' }],
    ['period=year ignores a month', { period: 'year', month: '2026-12' }, { dateWindow: 'year' }],
    ['a month on its own', { month: '2026-12' }, december2026],
    ['a year on its own', { year: '2026' }, year2026],
    ['a month wins over a year when no period decides', { month: '2026-12', year: '2025' }, december2026],
    ['an unknown period falls back to the month', { period: 'week', month: '2026-12' }, december2026],
    ['an unknown period alone', { period: 'week' }, null],
    [
      'February in a leap year',
      { month: '2028-02' },
      { dateWindow: 'custom', fromDate: '2028-02-01', toDate: '2028-02-29' },
    ],
    [
      'February in a common year',
      { month: '2026-02' },
      { dateWindow: 'custom', fromDate: '2026-02-01', toDate: '2026-02-28' },
    ],
    ['month 00', { month: '2026-00' }, null],
    ['month 13', { month: '2026-13' }, null],
    ['a single-digit month', { month: '2026-1' }, null],
    ['a full date is not a month', { month: '2026-12-01' }, null],
    ['a year before 1970', { year: '1969' }, null],
    ['a year after 2100', { year: '2101' }, null],
    ['a two-digit year', { year: '26' }, null],
    ['a repeated month is ambiguous', { month: ['2026-12', '2026-11'] }, null],
    ['a repeated period is ambiguous', { period: ['month', 'year'], year: '2026' }, year2026],
  ];

  it.each(cases)('%s', (_label, params, expected) => {
    expect(parseLogbookRouteScope(params).preset).toEqual(expected);
  });
});

describe('parseLogbookRouteScope: the board scope', () => {
  const cases: Array<[string, LogbookRouteParams, unknown]> = [
    ['a known board', { boardType: 'kilter' }, { boardType: 'kilter', layoutIds: [] }],
    ['a board with a layout', { boardType: 'tension', layoutId: '10' }, { boardType: 'tension', layoutIds: [10] }],
    ['a board with a bad layout', { boardType: 'kilter', layoutId: 'abc' }, { boardType: 'kilter', layoutIds: [] }],
    ['a board with layout 0', { boardType: 'kilter', layoutId: '0' }, { boardType: 'kilter', layoutIds: [] }],
    ['a layout without a board', { layoutId: '1' }, null],
    ['an unknown board', { boardType: 'woodsy' }, null],
    ['a board in the wrong case', { boardType: 'Kilter' }, null],
    ['a repeated board', { boardType: ['kilter', 'tension'] }, null],
  ];

  it.each(cases)('%s', (_label, params, expected) => {
    expect(parseLogbookRouteScope(params).preset).toEqual(expected);
  });

  it('combines a date and a board into one preset', () => {
    expect(parseLogbookRouteScope({ period: 'month', month: '2026-12', boardType: 'kilter' }).preset).toEqual({
      ...december2026,
      boardType: 'kilter',
      layoutIds: [],
    });
  });
});

describe('parseLogbookRouteScope: the source', () => {
  it.each(['profile_card', 'profile_bar', 'home_tile', 'deep_link', 'other'] as const)('keeps %s', (source) => {
    expect(parseLogbookRouteScope({ source }).source).toBe(source);
  });

  it.each<[string, LogbookRouteParams]>([
    ['missing', {}],
    ['unknown', { source: 'push_notification' }],
    ['repeated', { source: ['profile_card', 'deep_link'] }],
  ])('is other when %s', (_label, params) => {
    expect(parseLogbookRouteScope(params).source).toBe('other');
  });

  it('never turns a source into a filter', () => {
    expect(parseLogbookRouteScope({ source: 'profile_card' }).preset).toBeNull();
  });
});
