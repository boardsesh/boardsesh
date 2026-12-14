import { isSendStatus, type ProfilePeriod, type ProfileSummaryScopeInput } from './facts';
import { isMonthKey, shiftMonth, yearOf } from './month-bucket';
import type { PreparedTick } from './prepared-tick';

/**
 * The scope a summary actually covers, and what the scope menu can offer.
 *
 * Fall-back rule: when the requested month or year has no send on the chosen
 * board but the board has sends at some other time, the summary covers all time
 * instead and says so with `fellBackToAllTime`. The default landing (this
 * month) is then never an empty page for a climber with history. With no send
 * ever, nothing falls back: the summary stays on the requested period and
 * reads as empty.
 */
export type ResolvedProfileScope = {
  /** What the numbers cover. */
  period: ProfilePeriod;
  /** `YYYY-MM` when `period` is `month`, else null. */
  month: string | null;
  /** The year when `period` is `year`, else null. */
  year: number | null;
  /** What the climber asked for, defaults filled in. */
  requestedPeriod: ProfilePeriod;
  requestedMonth: string | null;
  requestedYear: number | null;
  fellBackToAllTime: boolean;
  /** Null means every board. */
  boardType: string | null;
  /** Null means every layout of `boardType` (always null without one). */
  layoutId: number | null;
  /** Months with a send on the chosen board, newest first. A month with attempts only would always fall back, so it is not offered. */
  availableMonths: string[];
  /** Years with a send on the chosen board, newest first. */
  availableYears: number[];
  /** The IANA zone the days were read in: the requested one, or `UTC`. */
  timeZone: string;
};

export function filterByBoard(
  ticks: readonly PreparedTick[],
  boardType: string | null,
  layoutId: number | null,
): PreparedTick[] {
  if (boardType === null) {
    return [...ticks];
  }
  return ticks.filter(({ fact }) => fact.boardType === boardType && (layoutId === null || fact.layoutId === layoutId));
}

export function filterByPeriod(
  ticks: readonly PreparedTick[],
  scope: Pick<ResolvedProfileScope, 'period' | 'month' | 'year'>,
): PreparedTick[] {
  if (scope.period === 'month') {
    return ticks.filter((tick) => tick.month === scope.month);
  }
  if (scope.period === 'year') {
    return ticks.filter((tick) => yearOf(tick.month) === scope.year);
  }
  return [...ticks];
}

/** Local months with a send, newest first. */
export function monthsWithSends(ticks: readonly PreparedTick[]): string[] {
  const months = new Set<string>();
  for (const tick of ticks) {
    if (isSendStatus(tick.fact.status)) {
      months.add(tick.month);
    }
  }
  return [...months].sort((left, right) => right.localeCompare(left));
}

/**
 * The months the month-by-month series spans for a scope (inclusive), or null
 * for every month. A month view gets the twelve months ending with it, so the
 * chart has context and the chosen month is the last bar; a year view gets its
 * calendar year.
 */
export function seriesMonthRange(
  scope: Pick<ResolvedProfileScope, 'period' | 'month' | 'year'>,
): { fromMonth: string; toMonth: string } | null {
  if (scope.period === 'month' && scope.month !== null) {
    return { fromMonth: shiftMonth(scope.month, -11), toMonth: scope.month };
  }
  if (scope.period === 'year' && scope.year !== null) {
    const year = String(scope.year).padStart(4, '0');
    return { fromMonth: `${year}-01`, toMonth: `${year}-12` };
  }
  return null;
}

function requestedMonthOf(input: ProfileSummaryScopeInput, currentMonth: string): string {
  return isMonthKey(input.month) ? input.month : currentMonth;
}

/** A year every `YYYY` key can hold. */
const MIN_YEAR = 1;
const MAX_YEAR = 9999;

function requestedYearOf(input: ProfileSummaryScopeInput, currentMonth: string): number {
  const { year } = input;
  if (typeof year === 'number' && Number.isInteger(year) && year >= MIN_YEAR && year <= MAX_YEAR) {
    return year;
  }
  return yearOf(currentMonth);
}

type ResolveProfileScopeInput = {
  /** Every prepared tick, unfiltered. */
  ticks: readonly PreparedTick[];
  input: ProfileSummaryScopeInput;
  /** The viewer's current local month, `YYYY-MM`. */
  currentMonth: string;
  timeZone: string;
};

export function resolveProfileScope({
  ticks,
  input,
  currentMonth,
  timeZone,
}: ResolveProfileScopeInput): ResolvedProfileScope {
  const boardType = input.boardType || null;
  const layoutId = boardType === null ? null : (input.layoutId ?? null);
  const availableMonths = monthsWithSends(filterByBoard(ticks, boardType, layoutId));
  const availableYears = [...new Set(availableMonths.map(yearOf))];

  const requestedPeriod = input.period;
  const requestedMonth = requestedPeriod === 'month' ? requestedMonthOf(input, currentMonth) : null;
  const requestedYear = requestedPeriod === 'year' ? requestedYearOf(input, currentMonth) : null;

  let requestedHasSends = availableMonths.length > 0;
  if (requestedMonth !== null) {
    requestedHasSends = availableMonths.includes(requestedMonth);
  } else if (requestedYear !== null) {
    requestedHasSends = availableYears.includes(requestedYear);
  }
  const fellBackToAllTime = requestedPeriod !== 'allTime' && !requestedHasSends && availableMonths.length > 0;

  return {
    period: fellBackToAllTime ? 'allTime' : requestedPeriod,
    month: fellBackToAllTime ? null : requestedMonth,
    year: fellBackToAllTime ? null : requestedYear,
    requestedPeriod,
    requestedMonth,
    requestedYear,
    fellBackToAllTime,
    boardType,
    layoutId,
    availableMonths,
    availableYears,
    timeZone,
  };
}
