import { climbKeyOf, compareCodePoints, isSendStatus } from './facts';
import { buildGradePyramid, type GradePyramidRow } from './grade-pyramid';
import type { PreparedTick } from './prepared-tick';
import { RECAP_MIN_SENDS } from './recap';
import { busiestDateOf, type RecapBusiestDay } from './recap-weeks';
import { buildTopSends, type ProfileTopSend } from './top-sends';
import { buildTotals, type ProfileTotals } from './totals';
import { buildYearTopBoard, type YearRecapTopBoard } from './year-top-board';

// The yearly recap: one local calendar year on the chosen board, read once.
// Volume and consistency lead, as in the monthly recap: sends, days, months.
// The grade is one page of facts, never progress. A year under
// RECAP_MIN_SENDS sends has no story; it says so, with its count, so a view
// can offer another way in without re-deriving the rule. There is no yearly
// "so far" kind: a running year is a full recap whose months still to come are
// marked by the pages (`buildYearRecapPages`).

/** Top climbs a year recap names, each its own board render. */
export const YEAR_RECAP_TOP_CLIMBS = 3;

export type YearRecapMonth = {
  /** `YYYY-MM`, January to December. */
  month: string;
  /** Climbs first sent that month, so the twelve months add up to the year's sends. */
  sends: number;
  /** Local days with any tick that month, attempts included. */
  climbingDays: number;
};

/** Sends on one board type. Board types never share a climb, so these add up to the year's sends. */
export type YearRecapBoard = { boardType: string; sends: number };

export type ProfileYearRecap = {
  year: number;
  /** Totals of the year's ticks on the chosen board. */
  totals: ProfileTotals;
  /** Exactly twelve, January first, empty months as zeros. */
  months: YearRecapMonth[];
  /** The year's local dates with any tick, attempts included, ascending: as many as `totals.climbingDays`. */
  climbedDates: string[];
  /** The day with the most climbs first sent, the earliest on a tie. */
  busiestDay: RecapBusiestDay | null;
  /** Sends per board type, most first. */
  boards: YearRecapBoard[];
  /**
   * The board and layout with the most sends (`buildYearTopBoard`), with every other one. Null
   * when nothing was sent, and on an answer from a server before it existed.
   */
  topBoard: YearRecapTopBoard | null;
  /** Up to YEAR_RECAP_TOP_CLIMBS different climbs, hardest first, each at the angle of its hardest send. */
  topSends: ProfileTopSend[];
  grades: GradePyramidRow[];
};

/**
 * What a year holds: a recap from RECAP_MIN_SENDS sends, else how many sends
 * it has. `sends` is the year's distinct climbs sent on the chosen board.
 */
export type ProfileYearRecapResult =
  | { status: 'ready'; year: number; sends: number; recap: ProfileYearRecap }
  | { status: 'belowThreshold'; year: number; sends: number };

/** The first send of each distinct climb, oldest first: where the climb counts as sent. */
function firstSendOfEachClimb(ticks: readonly PreparedTick[]): PreparedTick[] {
  const seen = new Set<string>();
  const firsts: PreparedTick[] = [];
  for (const tick of ticks) {
    if (!isSendStatus(tick.fact.status)) {
      continue;
    }
    const key = climbKeyOf(tick.fact);
    if (!seen.has(key)) {
      seen.add(key);
      firsts.push(tick);
    }
  }
  return firsts;
}

function countBy<Key>(items: readonly PreparedTick[], keyOf: (tick: PreparedTick) => Key): Map<Key, number> {
  const counts = new Map<Key, number>();
  for (const item of items) {
    const key = keyOf(item);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

function monthsOf(year: number, ticks: readonly PreparedTick[], firsts: readonly PreparedTick[]): YearRecapMonth[] {
  const sendsByMonth = countBy(firsts, (tick) => tick.month);
  const daysByMonth = new Map<string, Set<string>>();
  for (const tick of ticks) {
    const days = daysByMonth.get(tick.month) ?? new Set<string>();
    days.add(tick.date);
    daysByMonth.set(tick.month, days);
  }
  const yearKey = String(year).padStart(4, '0');
  return Array.from({ length: 12 }, (_, index) => {
    const month = `${yearKey}-${String(index + 1).padStart(2, '0')}`;
    return { month, sends: sendsByMonth.get(month) ?? 0, climbingDays: daysByMonth.get(month)?.size ?? 0 };
  });
}

/**
 * The hardest sends in `ticks`, one per climb: a climb sent at two angles is
 * one board's holds, so it takes one place, at the angle `buildTopSends` ranks
 * highest. Hardest first, the most recent first on a tie.
 */
export function buildYearTopSends(ticks: readonly PreparedTick[], limit = YEAR_RECAP_TOP_CLIMBS): ProfileTopSend[] {
  const picked: ProfileTopSend[] = [];
  const climbs = new Set<string>();
  for (const send of buildTopSends(ticks, Number.MAX_SAFE_INTEGER)) {
    if (picked.length >= limit) {
      break;
    }
    const key = climbKeyOf(send);
    if (!climbs.has(key)) {
      climbs.add(key);
      picked.push(send);
    }
  }
  return picked;
}

type BuildYearRecapInput = {
  year: number;
  /** The chosen board's ticks in `year`, as `prepareTicks` orders them. */
  yearTicks: readonly PreparedTick[];
};

/** The recap of `year`, or the year's send count when it is under RECAP_MIN_SENDS. */
export function buildYearRecap({ year, yearTicks }: BuildYearRecapInput): ProfileYearRecapResult {
  const totals = buildTotals(yearTicks);
  if (totals.sends < RECAP_MIN_SENDS) {
    return { status: 'belowThreshold', year, sends: totals.sends };
  }
  const firsts = firstSendOfEachClimb(yearTicks);
  const boards = [...countBy(firsts, (tick) => tick.fact.boardType)]
    .map(([boardType, sends]) => ({ boardType, sends }))
    .sort((left, right) => right.sends - left.sends || compareCodePoints(left.boardType, right.boardType));
  return {
    status: 'ready',
    year,
    sends: totals.sends,
    recap: {
      year,
      totals,
      months: monthsOf(year, yearTicks, firsts),
      climbedDates: [...new Set(yearTicks.map((tick) => tick.date))].sort(),
      busiestDay: busiestDateOf(countBy(firsts, (tick) => tick.date)),
      boards,
      topBoard: buildYearTopBoard(yearTicks),
      topSends: buildYearTopSends(yearTicks),
      grades: buildGradePyramid(yearTicks),
    },
  };
}
