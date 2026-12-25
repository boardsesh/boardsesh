// When Climbs shows the Climb later shelf (#6002): once a day, for one visit, and
// never again once hidden. Pure, with the clock passed in, so every case is a row
// in the tests. `use-climbs-climb-later.ts` asks it when Climbs gains focus, when
// the app returns and when the board changes, and at no other time.

import { localDayKey } from '../onboarding/first-connect-decision';

const MINUTE_MS = 60_000;

/** Coming back to Climbs within this long is the same visit. A guess: long enough for a few tries and a rest. */
export const CLIMB_LATER_VISIT_MS = 30 * MINUTE_MS;

/**
 * A climb must have been saved this long ago to bring the shelf up. Without it,
 * saving from Climbs and coming back from the player would push the list down.
 */
export const CLIMB_LATER_SETTLE_MS = 30 * MINUTE_MS;

/** What one account's phone remembers of the shelf. */
export type ClimbLaterShelfRecord = {
  /** The climber hid it, for good, on every board. */
  hidden: boolean;
  /** The local day (`YYYY-MM-DD`) a showing last started; null before the first. */
  shownDay: string | null;
  /** When the shelf was last on screen with Climbs in front, in ms; null before the first. */
  lastSeenAt: number | null;
};

export const NEW_CLIMB_LATER_SHELF_RECORD: ClimbLaterShelfRecord = { hidden: false, shownDay: null, lastSeenAt: null };

/** `new` uses up the day when the shelf is seen; `continuing` is the same visit going on. */
export type ClimbLaterShelfTurn = 'new' | 'continuing';

/**
 * Whether the shelf may show now, going by the clock alone. A visit that is still
 * going wins over a new day, so one that runs past midnight does not use up the
 * day after. A last sight in the future means the phone's clock was moved back,
 * which is no visit.
 */
export function climbLaterShelfTurn(record: ClimbLaterShelfRecord, now: number): ClimbLaterShelfTurn | null {
  if (record.hidden) {
    return null;
  }
  const sinceSeen = record.lastSeenAt === null ? null : now - record.lastSeenAt;
  if (sinceSeen !== null && sinceSeen >= 0 && sinceSeen < CLIMB_LATER_VISIT_MS) {
    return 'continuing';
  }
  return record.shownDay === localDayKey(now) ? null : 'new';
}

/**
 * Whether one of the climbs that fit the board was saved more than half an hour
 * ago, which the shelf needs to come up. The newer ones come along then. Asked
 * only to bring it up: a shelf that is up keeps whatever still fits.
 */
export function hasSettledClimbLaterSave(savedAt: readonly string[], now: number): boolean {
  return savedAt.some((time) => now - Date.parse(time) > CLIMB_LATER_SETTLE_MS);
}

/** The record once the shelf has been on screen. Only a new showing uses up a day. */
export function climbLaterShelfSeen(
  record: ClimbLaterShelfRecord,
  turn: ClimbLaterShelfTurn,
  now: number,
): ClimbLaterShelfRecord {
  return turn === 'new' ? { ...record, shownDay: localDayKey(now), lastSeenAt: now } : { ...record, lastSeenAt: now };
}
