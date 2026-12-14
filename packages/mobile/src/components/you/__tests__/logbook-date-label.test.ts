// The When label for a whole period: one calendar month reads "December 2026",
// one calendar year "2026", anything else keeps the range. The capsule and the
// token share it. Every date is a local calendar day on both sides, so the
// table reads the same in every time zone the suite runs in.
import { describe, expect, it, vi } from 'vitest';
import type { TFunction } from 'i18next';
import { DEFAULT_LOGBOOK_FILTERS, DEFAULT_LOGBOOK_SORT, type LogbookFilterState } from '@boardsesh/logbook';
import type { Capsule } from '../../filter-capsules/CapsuleRow.types';
import { buildLogbookCapsules, buildLogbookFilterTokens } from '../logbook-capsules';
import { logbookDateLabel } from '../logbook-date-label';

const mockT = ((key: string, options?: Record<string, unknown>) =>
  options == null ? key : `${key}(${Object.values(options).join(',')})`) as unknown as TFunction<'you'>;

function custom(fromDate: string, toDate: string): LogbookFilterState {
  return { ...DEFAULT_LOGBOOK_FILTERS, dateWindow: 'custom', fromDate, toDate };
}

const label = (fromDate: string, toDate: string, locale = 'en-US') =>
  logbookDateLabel(custom(fromDate, toDate), mockT, locale);

describe('logbookDateLabel: whole periods', () => {
  it.each<[string, string, string, string]>([
    ['December', '2026-12-01', '2026-12-31', 'December 2026'],
    ['a 30-day month', '2026-06-01', '2026-06-30', 'June 2026'],
    ['February in a leap year', '2028-02-01', '2028-02-29', 'February 2028'],
    ['February in a common year', '2026-02-01', '2026-02-28', 'February 2026'],
    ['a month with a DST change in most zones', '2026-03-01', '2026-03-31', 'March 2026'],
    ['a whole year', '2026-01-01', '2026-12-31', '2026'],
  ])('%s', (_case, fromDate, toDate, expected) => {
    expect(label(fromDate, toDate)).toBe(expected);
  });

  it.each<[string, string, string, string]>([
    ['a month missing its last day', '2026-12-01', '2026-12-30', 'Dec 1 – Dec 30'],
    ['a month missing its first day', '2026-12-02', '2026-12-31', 'Dec 2 – Dec 31'],
    ['two whole months', '2026-11-01', '2026-12-31', 'Nov 1 – Dec 31'],
    ['the 29th of a common February', '2026-02-01', '2026-03-01', 'Feb 1 – Mar 1'],
    ['a year missing its last day', '2026-01-01', '2026-12-30', 'Jan 1 – Dec 30'],
    ['two whole years', '2025-01-01', '2026-12-31', 'Jan 1 – Dec 31'],
    ['a range ending before it starts', '2026-12-01', '2026-11-30', 'Dec 1 – Nov 30'],
  ])('keeps the range for %s', (_case, fromDate, toDate, expected) => {
    expect(label(fromDate, toDate)).toBe(expected);
  });

  it('keeps Since and Until for an open range', () => {
    expect(label('2026-12-01', '')).toBe('mobile.logbook.dateSince(Dec 1)');
    expect(label('', '2026-12-31')).toBe('mobile.logbook.dateUntil(Dec 31)');
  });

  it('names a rolling window, not its dates', () => {
    const thisMonth = { ...DEFAULT_LOGBOOK_FILTERS, dateWindow: 'month' as const };
    expect(logbookDateLabel(thisMonth, mockT, 'en-US')).toBe('mobile.logbook.dateWindow.month');
  });

  it.each<[string, string, string]>([
    ['es', 'diciembre de 2026', '2026'],
    ['fr', 'décembre 2026', '2026'],
    ['de', 'Dezember 2026', '2026'],
    ['it', 'dicembre 2026', '2026'],
    ['zh-CN', '2026年12月', '2026年'],
  ])('names the month in %s', (locale, month, year) => {
    expect(label('2026-12-01', '2026-12-31', locale)).toBe(month);
    expect(label('2026-01-01', '2026-12-31', locale)).toBe(year);
  });
});

describe('the When capsule and token', () => {
  const handlers = {
    onOpenFilters: vi.fn(),
    onOpenCustomDates: vi.fn(),
    onToggleRail: vi.fn(),
    onChangeFilters: vi.fn(),
    onChangeSort: vi.fn(),
    onOpenSetters: vi.fn(),
    onClearName: vi.fn(),
  };
  const input = {
    filters: custom('2026-12-01', '2026-12-31'),
    sort: DEFAULT_LOGBOOK_SORT,
    name: '',
    viewerIsOwner: true,
    gradeStops: [],
    boardOptions: [],
    openRail: null,
    locale: 'en-US',
    ...handlers,
  };

  it('reads December 2026 on the capsule when When is pinned', () => {
    const capsules: Capsule[] = buildLogbookCapsules({ ...input, pinned: ['date'] }, mockT);
    expect(capsules.find((capsule) => capsule.key === 'date')).toMatchObject({ label: 'December 2026', active: true });
  });

  it('reads December 2026 on the token when When is not pinned', () => {
    const tokens = buildLogbookFilterTokens({ ...input, pinned: [] }, mockT);
    expect(tokens.map((token) => token.label)).toEqual(['December 2026']);
  });
});
