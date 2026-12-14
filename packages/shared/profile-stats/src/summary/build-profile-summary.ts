import type { ProfilePerspective, ProfileSummaryScopeInput, ProfileTickFact } from './facts';
import { buildGradePyramid, type GradePyramidRow } from './grade-pyramid';
import { buildHeroSentence, type HeroSentence } from './hero-sentence';
import { buildMonthSeries, type ProfileMonthEntry } from './month-series';
import { createLocalCalendar, monthOfDate, yearOf } from './month-bucket';
import { prepareTicks } from './prepared-tick';
import { buildRecap, type ProfileRecap } from './recap';
import {
  filterByBoard,
  filterByPeriod,
  resolveProfileScope,
  seriesMonthRange,
  type ResolvedProfileScope,
} from './scope';
import { buildTopSends, type ProfileTopSend } from './top-sends';
import { buildYearRecap, type ProfileYearRecapResult } from './year-recap';
import {
  buildAngleCounts,
  buildBoardCounts,
  buildTotals,
  type ProfileAngleCount,
  type ProfileBoardCount,
  type ProfileTotals,
} from './totals';
import {
  buildConsistency,
  buildWeekSeries,
  weekSeriesEndDate,
  type ProfileConsistency,
  type ProfileWeekEntry,
} from './week-series';

export type BuildProfileSummaryInput = {
  facts: readonly ProfileTickFact[];
  scope: ProfileSummaryScopeInput;
  /** The viewer's IANA time zone. Missing or unknown reads as UTC. */
  timeZone?: string | null;
  /** The current instant, epoch milliseconds. Decides the default month and year, and where the weekly series ends. */
  now: number;
  perspective: ProfilePerspective;
};

/** Everything the Profile tab draws, for one scope. */
export type ProfileSummary = {
  scope: ResolvedProfileScope;
  hero: HeroSentence;
  /** Numbers for the scope: chosen board, resolved period. */
  totals: ProfileTotals;
  /** The scope menu's boards: every board and layout in the resolved period, whichever is chosen. */
  boards: ProfileBoardCount[];
  angles: ProfileAngleCount[];
  gradePyramid: GradePyramidRow[];
  topSends: ProfileTopSend[];
  /** Chosen board, months in `seriesMonthRange(scope)`, only months with a tick. */
  monthSeries: ProfileMonthEntry[];
  /**
   * Chosen board, the 12 local ISO weeks ending with the week of
   * `weekSeriesEndDate(scope, today)`, every week present. Not filtered by period.
   */
  weekSeries: ProfileWeekEntry[];
  /** How many of `weekSeries`' weeks had any tick. */
  consistency: ProfileConsistency;
  /**
   * The month the calendar and the recap describe: the requested month for a
   * month view (even after a fall-back), else the latest month with a send in
   * the resolved period. Null when there is none.
   */
  focusMonth: string | null;
  recap: ProfileRecap | null;
  /**
   * The yearly recap of the requested year on the chosen board, whenever a year
   * was asked for (even one that fell back to all time, which reads as a year
   * with no sends): ready from RECAP_MIN_SENDS sends, else the year's count.
   * Null for a month or all-time request.
   */
  yearRecap: ProfileYearRecapResult | null;
};

function focusMonthOf(scope: ResolvedProfileScope): string | null {
  if (scope.requestedPeriod === 'month') {
    return scope.requestedMonth;
  }
  const { year } = scope;
  const monthsInPeriod =
    year === null ? scope.availableMonths : scope.availableMonths.filter((month) => yearOf(month) === year);
  return monthsInPeriod[0] ?? null;
}

/**
 * Composes every Profile builder over one set of facts. Each tick is parsed
 * and bucketed once, then filtered by board and period, so the hero, totals,
 * pyramid, shelf, series and recap all read the same ticks the same way.
 */
export function buildProfileSummary({
  facts,
  scope: scopeInput,
  timeZone,
  now,
  perspective,
}: BuildProfileSummaryInput): ProfileSummary {
  const calendar = createLocalCalendar(timeZone);
  const ticks = prepareTicks(facts, calendar);
  const today = calendar.dateOf(now);
  const scope = resolveProfileScope({
    ticks,
    input: scopeInput,
    currentMonth: monthOfDate(today),
    timeZone: calendar.timeZone,
  });

  const boardTicks = filterByBoard(ticks, scope.boardType, scope.layoutId);
  const scopeTicks = filterByPeriod(boardTicks, scope);
  const totals = buildTotals(scopeTicks);

  const range = seriesMonthRange(scope);
  const seriesTicks = range
    ? boardTicks.filter((tick) => tick.month >= range.fromMonth && tick.month <= range.toMonth)
    : boardTicks;

  const focusMonth = focusMonthOf(scope);
  const recap = focusMonth
    ? buildRecap({
        month: focusMonth,
        monthTicks: boardTicks.filter((tick) => tick.month === focusMonth),
        allTimeTicks: boardTicks,
      })
    : null;
  const recapYear = scope.requestedYear;
  const yearRecap =
    recapYear === null
      ? null
      : buildYearRecap({ year: recapYear, yearTicks: boardTicks.filter((tick) => yearOf(tick.month) === recapYear) });
  const weekSeries = buildWeekSeries(boardTicks, weekSeriesEndDate(scope, today));

  return {
    scope,
    hero: buildHeroSentence({ scope, totals, perspective }),
    totals,
    boards: buildBoardCounts(filterByPeriod(ticks, scope)),
    angles: buildAngleCounts(scopeTicks),
    gradePyramid: buildGradePyramid(scopeTicks),
    topSends: buildTopSends(scopeTicks),
    monthSeries: buildMonthSeries(seriesTicks),
    weekSeries,
    consistency: buildConsistency(weekSeries),
    focusMonth,
    recap,
    yearRecap,
  };
}
