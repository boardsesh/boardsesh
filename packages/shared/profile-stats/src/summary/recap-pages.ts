import type { ProfileGradeRef } from './facts';
import type { GradePyramidRow } from './grade-pyramid';
import { monthOfDate } from './month-bucket';
import type { ProfileMonthEntry } from './month-series';
import type { ProfileRecap } from './recap';
import { buildRecapBenchmarks, type RecapBenchmarks, type RecapBenchmarksInput } from './recap-benchmarks';
import { buildRecapWeeks, busiestRecapDay, type RecapBusiestDay, type RecapWeek } from './recap-weeks';
import type { ResolvedProfileScope } from './scope';
import type { ProfileTopSend } from './top-sends';

// The monthly recap as story pages, for the in-app player. Every page reads one
// recap, so the pages can never disagree with each other. Volume and
// consistency lead; the grade is one page, a fact about where the sends sit,
// never progress. There is no page of one tile per send.

/**
 * The benchmarks the climber first sent in the story's month or year, in both
 * stories: the count, the grades finished, three of the climbs.
 */
export type RecapBenchmarksPage = { kind: 'benchmarks' } & RecapBenchmarks;

/** The month's days for a calendar or a strip of days: which were climbed, and where today is. */
export type RecapMonthDays = {
  /** `YYYY-MM`. */
  month: string;
  /** The month's local dates with any tick, ascending: as many as its climbing days. */
  climbedDates: string[];
  /** The viewer's local date while the month is the current one, else null: later days are still to come. */
  today: string | null;
};

export type RecapPage =
  /** The title: the month, its sends and climbing days, over the month as a strip of days. */
  | { kind: 'sends'; month: string; sends: number; climbingDays: number; days: RecapMonthDays }
  /** Consistency: the month's calendar with the days climbed. */
  | { kind: 'sessions'; month: string; sessions: number; climbingDays: number; days: RecapMonthDays }
  /** Volume, full recaps only: the month's weeks as bars and its busiest day. */
  | { kind: 'weeks'; month: string; weeks: RecapWeek[]; busiestDay: RecapBusiestDay | null }
  | { kind: 'topClimb'; climb: ProfileTopSend }
  /** Where the sends sit: the pyramid, the flashes and the hardest send as a plain fact. */
  | { kind: 'grades'; rows: GradePyramidRow[]; flashes: number; hardest: ProfileGradeRef | null }
  | RecapBenchmarksPage
  /**
   * The closing page: the numbers the share card draws, short month or full.
   * The card filters by board type only, so a recap narrowed to one layout is
   * not shareable.
   */
  | {
      kind: 'share';
      month: string;
      sends: number;
      climbingDays: number;
      sessions: number;
      flashes: number;
      hardest: ProfileGradeRef | null;
      /** The month's calendar for the closing card, as the share image draws it. */
      days: RecapMonthDays;
      boardType: string | null;
      layoutId: number | null;
      shareable: boolean;
    };

export type RecapPageKind = RecapPage['kind'];

type RecapPagesSummary = {
  scope: Pick<ResolvedProfileScope, 'boardType' | 'layoutId'>;
  /** The summary's month series: it holds the recap month's exact climbing days. */
  monthSeries: readonly Pick<ProfileMonthEntry, 'month' | 'climbingDays'>[];
};

/** The month's local dates with any tick, from the month series, else the dates its sessions started. */
function climbedDatesOf(recap: ProfileRecap, summary: RecapPagesSummary): string[] {
  const entry = summary.monthSeries.find((candidate) => candidate.month === recap.month);
  if (entry) {
    return [...entry.climbingDays];
  }
  return [...new Set(recap.sessions.map((session) => session.date))].sort();
}

function monthDaysOf(recap: ProfileRecap, summary: RecapPagesSummary, today: string): RecapMonthDays {
  return {
    month: recap.month,
    climbedDates: climbedDatesOf(recap, summary),
    // The share card's rule, so the closing card and the image draw the same days.
    today: monthOfDate(today) === recap.month ? today : null,
  };
}

/**
 * A full recap: sends, sessions, weeks, top climb, grades, benchmarks, share. A
 * short one (under RECAP_MIN_SENDS sends) is the same month without the weeks,
 * whose bars say little about a handful of sends. A page with nothing to show is
 * dropped: no grades page when every send is ungraded, nor for a single graded
 * send, where "most of your sends" would describe one climb the top climb page
 * already shows; no benchmarks page without a benchmark first sent in the month
 * (`benchmarks` is the month's `profileBenchmarks` answer, null when it never
 * came). No recap, no pages. `today` is the viewer's local date (`YYYY-MM-DD`):
 * in a month still running, the weeks and days after it are drawn as still to come.
 */
export function buildRecapPages(
  recap: ProfileRecap | null,
  summary: RecapPagesSummary,
  today: string,
  benchmarks: RecapBenchmarksInput | null = null,
): RecapPage[] {
  if (!recap || recap.totals.sends === 0) {
    return [];
  }
  const { totals, month } = recap;
  const days = monthDaysOf(recap, summary, today);
  const pages: RecapPage[] = [
    { kind: 'sends', month, sends: totals.sends, climbingDays: totals.climbingDays, days },
    { kind: 'sessions', month, sessions: totals.sessions, climbingDays: totals.climbingDays, days },
  ];
  if (recap.kind === 'full') {
    pages.push({
      kind: 'weeks',
      month,
      weeks: buildRecapWeeks(month, recap.sessions, today),
      busiestDay: busiestRecapDay(recap.sessions),
    });
  }
  if (recap.topSend) {
    pages.push({ kind: 'topClimb', climb: recap.topSend });
  }
  if (recap.grades.reduce((graded, row) => graded + row.sends, 0) > 1) {
    pages.push({ kind: 'grades', rows: recap.grades, flashes: totals.flashes, hardest: totals.hardest });
  }
  const benchmarksPage = buildRecapBenchmarks(benchmarks, { kind: 'month', month });
  if (benchmarksPage) {
    pages.push({ kind: 'benchmarks', ...benchmarksPage });
  }
  pages.push({
    kind: 'share',
    month,
    sends: totals.sends,
    climbingDays: totals.climbingDays,
    sessions: totals.sessions,
    flashes: totals.flashes,
    hardest: totals.hardest,
    days,
    boardType: summary.scope.boardType,
    layoutId: summary.scope.layoutId,
    // The share card reads one board type, never a layout: a layout's numbers would not match it.
    shareable: summary.scope.layoutId === null,
  });
  return pages;
}
