import { afterEach, describe, expect, it } from 'vitest';
import {
  climbLaterShelfSeen,
  climbLaterShelfTurn,
  hasSettledClimbLaterSave,
  NEW_CLIMB_LATER_SHELF_RECORD,
} from '../climb-later-shelf-rule';

const MINUTE = 60_000;
/** Local time, as the phone's day is. */
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
const seen = (when: number) => climbLaterShelfSeen(NEW_CLIMB_LATER_SHELF_RECORD, 'new', when);

describe('climbLaterShelfTurn', () => {
  it('starts a new showing for a climber who has never seen the shelf', () => {
    expect(climbLaterShelfTurn(NEW_CLIMB_LATER_SHELF_RECORD, at(25, 10))).toBe('new');
  });

  it('goes on for 29 minutes away, and is used up for the day at 30 and 31', () => {
    const record = seen(at(25, 10));
    expect(climbLaterShelfTurn(record, at(25, 10) + 29 * MINUTE)).toBe('continuing');
    expect(climbLaterShelfTurn(record, at(25, 10) + 30 * MINUTE)).toBeNull();
    expect(climbLaterShelfTurn(record, at(25, 10) + 31 * MINUTE)).toBeNull();
    expect(climbLaterShelfTurn(record, at(25, 23, 59))).toBeNull();
    expect(climbLaterShelfTurn(record, at(26, 0, 1))).toBe('new');
  });

  it('does not spend the next day on a visit that runs past midnight', () => {
    const lateNight = seen(at(25, 23, 50));
    expect(climbLaterShelfTurn(lateNight, at(26, 0, 10))).toBe('continuing');
    const stillThere = climbLaterShelfSeen(lateNight, 'continuing', at(26, 0, 10));
    expect(stillThere).toEqual({ hidden: false, shownDay: '2026-12-25', lastSeenAt: at(26, 0, 10) });
    expect(climbLaterShelfTurn(stillThere, at(26, 18))).toBe('new');
  });

  it('does not take a clock moved back for a visit', () => {
    const record = seen(at(25, 10));
    // An hour back on the same day: the day is used.
    expect(climbLaterShelfTurn(record, at(25, 9))).toBeNull();
    // Back to the day before: another day, so a new showing, never an endless visit.
    expect(climbLaterShelfTurn(record, at(24, 10))).toBe('new');
  });

  it('is never due once hidden, whatever the clock says', () => {
    const hidden = { ...seen(at(25, 10)), hidden: true };
    expect(climbLaterShelfTurn(hidden, at(25, 10, 1))).toBeNull();
    expect(climbLaterShelfTurn(hidden, at(30, 10))).toBeNull();
  });

  describe('in another time zone', () => {
    const home = process.env.TZ;
    afterEach(() => {
      if (home === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = home;
      }
    });

    it('goes by the day where the phone is now', () => {
      process.env.TZ = 'Australia/Sydney';
      const sydneyEvening = Date.UTC(2026, 11, 25, 9);
      const record = seen(sydneyEvening);
      expect(record.shownDay).toBe('2026-12-25');
      // 20:00 UTC is the 26th in Sydney, and still the 25th in Los Angeles.
      const later = Date.UTC(2026, 11, 25, 20);
      expect(climbLaterShelfTurn(record, later)).toBe('new');
      process.env.TZ = 'America/Los_Angeles';
      expect(climbLaterShelfTurn(record, later)).toBeNull();
    });
  });
});

describe('climbLaterShelfSeen', () => {
  it('uses up the day only when a new showing starts', () => {
    const record = seen(at(25, 10));
    expect(record).toEqual({ hidden: false, shownDay: '2026-12-25', lastSeenAt: at(25, 10) });
    expect(climbLaterShelfSeen(record, 'new', at(26, 9)).shownDay).toBe('2026-12-26');
  });
});

describe('hasSettledClimbLaterSave', () => {
  const now = at(25, 12);
  const minutesAgo = (minutes: number) => new Date(now - minutes * MINUTE).toISOString();

  it('needs one climb saved more than half an hour ago', () => {
    expect(hasSettledClimbLaterSave([], now)).toBe(false);
    expect(hasSettledClimbLaterSave([minutesAgo(1), minutesAgo(29)], now)).toBe(false);
    expect(hasSettledClimbLaterSave([minutesAgo(30)], now)).toBe(false);
    expect(hasSettledClimbLaterSave([minutesAgo(1), minutesAgo(31)], now)).toBe(true);
  });
});
