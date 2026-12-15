import { describe, expect, it } from 'vite-plus/test';
import { withinYearRecapSendHours, yearRecapCountWindow, yearRecapPushMinSends, yearRecapPushYear } from '../schedule';

describe('yearRecapPushYear', () => {
  it('names the ending year in December and the ended one in January', () => {
    expect(yearRecapPushYear(new Date('2026-12-01T00:00:00Z'))).toBe(2026);
    expect(yearRecapPushYear(new Date('2026-12-31T23:59:59Z'))).toBe(2026);
    expect(yearRecapPushYear(new Date('2027-01-01T00:00:00Z'))).toBe(2026);
    expect(yearRecapPushYear(new Date('2027-01-31T23:59:59Z'))).toBe(2026);
  });

  it('is null from February to November', () => {
    for (const instant of ['2027-02-01T00:00:00Z', '2026-06-15T20:00:00Z', '2026-11-30T23:59:59Z']) {
      expect(yearRecapPushYear(new Date(instant))).toBeNull();
    }
  });
});

describe('withinYearRecapSendHours', () => {
  it('opens at 19:00 UTC and closes at 22:00 UTC', () => {
    expect(withinYearRecapSendHours(new Date('2026-12-20T18:59:59Z'))).toBe(false);
    expect(withinYearRecapSendHours(new Date('2026-12-20T19:00:00Z'))).toBe(true);
    expect(withinYearRecapSendHours(new Date('2026-12-20T21:59:59Z'))).toBe(true);
    expect(withinYearRecapSendHours(new Date('2026-12-20T22:00:00Z'))).toBe(false);
  });
});

describe('yearRecapPushMinSends', () => {
  it('defaults to 50 and takes a whole-number override', () => {
    expect(yearRecapPushMinSends({})).toBe(50);
    expect(yearRecapPushMinSends({ YEAR_RECAP_PUSH_MIN_SENDS: ' 80 ' })).toBe(80);
  });

  it('ignores anything but a whole number, and never goes under the recap line of 10', () => {
    for (const configured of ['', 'many', '-5', '12.5']) {
      expect(yearRecapPushMinSends({ YEAR_RECAP_PUSH_MIN_SENDS: configured })).toBe(50);
    }
    expect(yearRecapPushMinSends({ YEAR_RECAP_PUSH_MIN_SENDS: '3' })).toBe(10);
  });
});

describe('yearRecapCountWindow', () => {
  it('covers only the instants inside the year in every time zone', () => {
    expect(yearRecapCountWindow(2026)).toEqual({ from: '2026-01-01 12:00:00', to: '2026-12-31 10:00:00' });
  });
});
