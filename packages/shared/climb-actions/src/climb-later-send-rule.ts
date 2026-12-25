// The rule for when a send takes a saved climb off Climb later (#6002).
//
// The server has a twin in SQL: `sendTakesClimbOff` in
// packages/backend/src/graphql/resolvers/climb-later/open-list.ts. Change both
// together, or a climb leaves the list on one side and stays on the other.

export type ClimbLaterSaveTime = {
  boardType: string;
  savedAt: string;
};

/** The parts of a tick the rule reads. The caller matches the climb. */
export type ClimbLaterTick = {
  status: string;
  climbedAt: string;
  createdAt: string | null;
};

/** The server refuses an older `savedAt`: no save was made before Boardsesh had climbs to save. */
const EARLIEST_SAVED_AT = '2016-01-01T00:00:00.000Z';

const MICROS_PER_DAY = 86_400_000_000;
const TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(?:Z|([+-])(\d{2}):?(\d{2})?)?$/;

/**
 * Microseconds since 1970, or null for text that is not a time. SQLite holds
 * the same moment in several forms: the server's text with up to six decimals
 * and no trailing zeros, and the phone's own milliseconds. Text order gets
 * those wrong, and `Date` drops the last three decimals. No offset means UTC,
 * which is what our timestamp columns hold.
 */
export function timestampMicros(timestamp: string | null): number | null {
  const parts = timestamp === null ? null : TIMESTAMP.exec(timestamp);
  if (!parts) {
    return null;
  }
  const [, year, month, day, hour, minute, second, fraction = '', sign, offsetHour = '0', offsetMinute = '0'] = parts;
  const offsetMinutes = (Number(offsetHour) * 60 + Number(offsetMinute)) * (sign === '-' ? -1 : 1);
  const milliseconds = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute) - offsetMinutes,
    Number(second),
  );
  return milliseconds * 1000 + Number(fraction.slice(0, 6).padEnd(6, '0'));
}

/**
 * The `savedAt` to send, or undefined when the phone's clock is years behind.
 * The server then puts its own time on a save, and takes a climb off whenever it
 * was saved. Until the next pull this phone keeps showing the time it had.
 */
export function sendableSavedAt(savedAt: string): string | undefined {
  return savedAt < EARLIEST_SAVED_AT ? undefined : savedAt;
}

/**
 * True when this tick takes the saved climb off the list: a flash or a send, at
 * any angle, that is either
 *
 *  1. climbed after the save, or
 *  2. a MoonBoard import from the day of the save. Those know the day and not
 *     the hour and are stored at 12:00 UTC, so a climb saved at three and sent
 *     at five looks sent before it was saved. It has to have reached Boardsesh
 *     after the save: one that was already there, the climber knew about.
 *
 * A try never takes a climb off, and neither does anything while the save has a
 * time from a clock years behind (`sendableSavedAt`): every send ever logged is
 * later than that. The server's own time decides, once it has been pulled.
 */
export function isClimbLaterSentBy(save: ClimbLaterSaveTime, tick: ClimbLaterTick): boolean {
  if (tick.status !== 'flash' && tick.status !== 'send') {
    return false;
  }
  const savedAt = timestampMicros(sendableSavedAt(save.savedAt) ?? null);
  const climbedAt = timestampMicros(tick.climbedAt);
  if (savedAt === null || climbedAt === null) {
    return false;
  }
  if (climbedAt > savedAt) {
    return true;
  }
  const createdAt = timestampMicros(tick.createdAt);
  return (
    save.boardType === 'moonboard' &&
    climbedAt % MICROS_PER_DAY === MICROS_PER_DAY / 2 &&
    createdAt !== null &&
    createdAt > savedAt &&
    climbedAt > savedAt - MICROS_PER_DAY
  );
}
