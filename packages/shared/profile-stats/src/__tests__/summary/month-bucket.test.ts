import { describe, expect, it } from 'vitest';
import {
  addDays,
  createLocalCalendar,
  isMonthKey,
  isoWeekStartOf,
  lastDateOfMonth,
  monthOfDate,
  resolveTimeZone,
  shiftMonth,
  tickLocalDate,
} from '../../summary/month-bucket';
import { fact, LOS_ANGELES, prepare, SYDNEY } from './fixtures';

describe('resolveTimeZone', () => {
  it.each([
    [undefined, 'UTC'],
    [null, 'UTC'],
    ['', 'UTC'],
    ['Mars/Olympus_Mons', 'UTC'],
    ['not a zone', 'UTC'],
    [SYDNEY, SYDNEY],
    [LOS_ANGELES, LOS_ANGELES],
    ['UTC', 'UTC'],
  ])('%s reads as %s', (requested, expected) => {
    expect(resolveTimeZone(requested)).toBe(expected);
  });
});

describe('createLocalCalendar().dateOf', () => {
  it.each([
    // Last day of the month, 23:30 local: stays in the old month in both directions.
    [SYDNEY, '2026-11-30T12:30:00Z', '2026-11-30'],
    [LOS_ANGELES, '2026-12-01T07:30:00Z', '2026-11-30'],
    // Half an hour later it is the new month locally.
    [SYDNEY, '2026-11-30T13:30:00Z', '2026-12-01'],
    [LOS_ANGELES, '2026-12-01T08:30:00Z', '2026-12-01'],
    // UTC is behind Sydney and ahead of Los Angeles for the same instants.
    ['UTC', '2026-11-30T13:30:00Z', '2026-11-30'],
    ['UTC', '2026-12-01T07:30:00Z', '2026-12-01'],
    // Los Angeles leaves daylight time on 1 November 2026 at 02:00.
    [LOS_ANGELES, '2026-11-01T06:30:00Z', '2026-10-31'],
    [LOS_ANGELES, '2026-11-01T07:30:00Z', '2026-11-01'],
    [LOS_ANGELES, '2026-11-02T07:30:00Z', '2026-11-01'],
    // Sydney enters daylight time on 4 October 2026 at 02:00 ...
    [SYDNEY, '2026-10-03T14:30:00Z', '2026-10-04'],
    [SYDNEY, '2026-10-04T12:30:00Z', '2026-10-04'],
    // ... and leaves it on 5 April 2026 at 03:00.
    [SYDNEY, '2026-04-04T12:30:00Z', '2026-04-04'],
    [SYDNEY, '2026-04-05T13:30:00Z', '2026-04-05'],
    // Kathmandu is UTC+5:45: its midnight falls on a quarter hour, never inside one.
    ['Asia/Kathmandu', '2026-12-31T18:05:00Z', '2026-12-31'],
    ['Asia/Kathmandu', '2026-12-31T18:20:00Z', '2027-01-01'],
    // 23:30 on the last day of a month at UTC+14, UTC-11 and Chatham's UTC+13:45.
    ['Pacific/Kiritimati', '2026-11-30T09:30:00Z', '2026-11-30'],
    ['Pacific/Kiritimati', '2026-11-30T10:30:00Z', '2026-12-01'],
    ['Pacific/Pago_Pago', '2026-12-01T10:30:00Z', '2026-11-30'],
    ['Pacific/Pago_Pago', '2026-12-01T11:30:00Z', '2026-12-01'],
    ['Pacific/Chatham', '2026-11-30T09:45:00Z', '2026-11-30'],
    ['Pacific/Chatham', '2026-11-30T10:15:00Z', '2026-12-01'],
    // Newfoundland fell back at 00:01 until 2011: 02:40 UTC is 23:10 on the 6th,
    // inside a quarter hour that began on the 7th.
    ['America/St_Johns', '2010-11-07T02:30:00Z', '2010-11-07'],
    ['America/St_Johns', '2010-11-07T02:40:00Z', '2010-11-06'],
    // An offset zone Intl accepts whose midnight is not on a quarter hour (18:23 UTC).
    ['+05:37', '2026-12-31T18:20:00Z', '2026-12-31'],
    ['+05:37', '2026-12-31T18:25:00Z', '2027-01-01'],
  ])('%s %s is %s', (timeZone, instant, expectedDate) => {
    expect(createLocalCalendar(timeZone).dateOf(Date.parse(instant))).toBe(expectedDate);
  });

  it('reads an unknown zone as UTC and says so', () => {
    const calendar = createLocalCalendar('Mars/Olympus_Mons');
    expect(calendar.timeZone).toBe('UTC');
    expect(calendar.dateOf(Date.parse('2026-12-01T07:30:00Z'))).toBe('2026-12-01');
  });

  it('reads every instant of a quarter hour the date changes inside, in either order', () => {
    const calendar = createLocalCalendar('America/St_Johns');
    const instants = ['2010-11-07T02:40:00Z', '2010-11-07T02:30:30Z', '2010-11-07T02:44:59Z'];
    expect(instants.map((instant) => calendar.dateOf(Date.parse(instant)))).toEqual([
      '2010-11-06',
      '2010-11-07',
      '2010-11-06',
    ]);
  });

  it('gives the same answer from its cache as on first read', () => {
    const calendar = createLocalCalendar(LOS_ANGELES);
    const instants = ['2026-12-01T07:59:59Z', '2026-12-01T08:00:00Z', '2026-12-01T07:45:00Z', '2026-12-01T07:59:59Z'];
    expect(instants.map((instant) => calendar.dateOf(Date.parse(instant)))).toEqual([
      '2026-11-30',
      '2026-12-01',
      '2026-11-30',
      '2026-11-30',
    ]);
  });
});

describe('tickLocalDate', () => {
  it('reads the naive climbed_at column string as UTC, never as device time', () => {
    const [tick] = prepare([fact({ climbedAt: '2026-12-01 07:30:00' })], LOS_ANGELES);
    expect(tick.date).toBe('2026-11-30');
    expect(tick.month).toBe('2026-11');
  });

  it('keeps a date-only import on its reported day in a zone far ahead of UTC', () => {
    const imported = fact({ climbedAt: '2026-12-01 12:00:00', dayPrecision: true, origin: 'moonboard_import' });
    const auckland = createLocalCalendar('Pacific/Auckland');
    const climbedMs = Date.parse('2026-12-01T12:00:00Z');
    // Read as an instant it would be 2 December in Auckland.
    expect(auckland.dateOf(climbedMs)).toBe('2026-12-02');
    expect(tickLocalDate(imported, climbedMs, auckland)).toBe('2026-12-01');
    expect(tickLocalDate(imported, climbedMs, createLocalCalendar('Pacific/Honolulu'))).toBe('2026-12-01');
  });

  it('prefers the reporting date of a native day-precision tick', () => {
    // Logged in Los Angeles for 30 November; the instant is 1 December in Sydney.
    const native = fact({ climbedAt: '2026-12-01T03:00:00Z', dayPrecision: true, reportingDate: '2026-11-30' });
    const [tick] = prepare([native], SYDNEY);
    expect(tick.date).toBe('2026-11-30');
    expect(tick.month).toBe('2026-11');
  });

  it('reads the instant when a day-precision reporting date is not a calendar date', () => {
    const malformed = fact({ climbedAt: '2026-12-01T03:00:00Z', dayPrecision: true, reportingDate: '2026-13-45' });
    const [tick] = prepare([malformed], SYDNEY);
    expect(tick.date).toBe('2026-12-01');
    expect(tick.month).toBe('2026-12');
  });

  it('ignores a reporting date when the tick is not day-precision', () => {
    const [tick] = prepare([fact({ climbedAt: '2026-12-01T03:00:00Z', reportingDate: '2026-11-30' })], SYDNEY);
    expect(tick.date).toBe('2026-12-01');
  });
});

describe('prepareTicks', () => {
  it('sorts oldest first and leaves out an unreadable date', () => {
    const later = fact({ climbedAt: '2026-12-03T07:00:00Z' });
    const earlier = fact({ climbedAt: '2026-12-01T07:00:00Z' });
    const unreadable = fact({ climbedAt: 'yesterday-ish' });
    const empty = fact({ climbedAt: '' });
    expect(prepare([later, unreadable, earlier, empty]).map((tick) => tick.fact.uuid)).toEqual([
      earlier.uuid,
      later.uuid,
    ]);
  });
});

describe('month keys', () => {
  it.each([
    ['2026-12', -11, '2026-01'],
    ['2026-01', -1, '2025-12'],
    ['2026-12', 1, '2027-01'],
    ['2026-03', 0, '2026-03'],
    ['2026-05', -17, '2024-12'],
  ])('shiftMonth(%s, %i) is %s', (month, offset, expected) => {
    expect(shiftMonth(month, offset)).toBe(expected);
  });

  it.each([
    ['2026-12', true],
    ['2026-01', true],
    ['2026-13', false],
    ['2026-00', false],
    ['2026-1', false],
    ['December', false],
    [null, false],
    [202612, false],
  ])('isMonthKey(%s) is %s', (value, expected) => {
    expect(isMonthKey(value)).toBe(expected);
  });

  it('takes the month of a date', () => {
    expect(monthOfDate('2026-12-31')).toBe('2026-12');
  });
});

describe('calendar dates', () => {
  it.each([
    ['2026-12-31', 1, '2027-01-01'],
    ['2028-02-28', 1, '2028-02-29'],
    ['2028-03-01', -1, '2028-02-29'],
    ['2026-12-14', -77, '2026-09-28'],
    // Years under 100 stay as written (Date.UTC would read 99 as 1999).
    ['0099-12-31', 1, '0100-01-01'],
  ])('addDays(%s, %i) is %s', (date, days, expected) => {
    expect(addDays(date, days)).toBe(expected);
  });

  it.each([
    ['2026-12-14', '2026-12-14'],
    ['2026-12-20', '2026-12-14'],
    ['2027-01-01', '2026-12-28'],
    ['2026-11-01', '2026-10-26'],
    ['1970-01-01', '1969-12-29'],
  ])('the ISO week of %s starts on Monday %s', (date, expected) => {
    expect(isoWeekStartOf(date)).toBe(expected);
  });

  it.each([
    ['2026-12', '2026-12-31'],
    ['2026-11', '2026-11-30'],
    ['2028-02', '2028-02-29'],
    ['2100-02', '2100-02-28'],
  ])('the last date of %s is %s', (month, expected) => {
    expect(lastDateOfMonth(month)).toBe(expected);
  });
});
