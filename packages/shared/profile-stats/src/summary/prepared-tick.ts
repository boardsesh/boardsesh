import { tickTimeMs } from '../format-tick-time';
import { compareCodePoints, type ProfileTickFact } from './facts';
import { monthOfDate, tickLocalDate, type LocalCalendar } from './month-bucket';
import { sessionKeyOf } from './session-key';

/**
 * A fact with its time read once: the instant, the local day and month, and its
 * session key. Every summary builder takes these, so a heavy logbook is parsed
 * and bucketed in one pass and every builder agrees on each tick's day.
 */
export type PreparedTick = {
  fact: ProfileTickFact;
  climbedMs: number;
  /** Local calendar date, `YYYY-MM-DD`. */
  date: string;
  /** Local month, `YYYY-MM`. */
  month: string;
  /** `sessionKeyOf(fact, date)`. */
  sessionKey: string;
};

function parseClimbedMs(climbedAt: string): number {
  try {
    return tickTimeMs(climbedAt);
  } catch {
    return Number.NaN;
  }
}

/** Stable order: oldest first, the tick uuid breaking a tie. */
export function compareTicks(left: PreparedTick, right: PreparedTick): number {
  return left.climbedMs - right.climbedMs || compareCodePoints(left.fact.uuid, right.fact.uuid);
}

/**
 * Prepares facts for the builders, oldest first. A fact whose `climbedAt`
 * cannot be read is left out: it has no day to bucket into.
 */
export function prepareTicks(facts: readonly ProfileTickFact[], calendar: LocalCalendar): PreparedTick[] {
  const prepared: PreparedTick[] = [];
  for (const fact of facts) {
    const climbedMs = parseClimbedMs(fact.climbedAt);
    if (Number.isNaN(climbedMs)) {
      continue;
    }
    const date = tickLocalDate(fact, climbedMs, calendar);
    prepared.push({ fact, climbedMs, date, month: monthOfDate(date), sessionKey: sessionKeyOf(fact, date) });
  }
  return prepared.sort(compareTicks);
}
