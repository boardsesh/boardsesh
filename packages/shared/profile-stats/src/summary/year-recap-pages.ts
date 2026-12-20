import { SUPPORTED_BOARDS } from '@boardsesh/shared-schema';
import type { ProfileGradeRef } from './facts';
import type { GradePyramidRow } from './grade-pyramid';
import { addDays, isoWeekStartOf, yearOf } from './month-bucket';
import { buildRecapBenchmarks, type RecapBenchmarksInput } from './recap-benchmarks';
import type { RecapBenchmarksPage } from './recap-pages';
import type { RecapBusiestDay } from './recap-weeks';
import type { ResolvedProfileScope } from './scope';
import type { ProfileTopSend } from './top-sends';
import type { ProfileYearRecap, ProfileYearRecapResult, YearRecapBoard, YearRecapMonth } from './year-recap';
import type { YearRecapTopBoard } from './year-top-board';

// The yearly recap as story pages, for the in-app player and the share card.
// Every page reads one recap, so they cannot disagree. Days and months after
// the viewer's today, in a year still running, are still to come: never a
// month off. The label rule lives here too, so no view words it on its own.

/** A month of the year with whether it is still to come. An upcoming month's counts are zero. */
export type YearRecapMonthBar = YearRecapMonth & { upcoming: boolean };

/** The year's days for a calendar: which were climbed, and where today is. */
export type YearRecapDays = {
  year: number;
  /** The year's local dates with any tick, ascending. */
  climbedDates: string[];
  /** The viewer's local date while the year is the current one, else null: later days are still to come. */
  today: string | null;
};

/** The month with the most climbs first sent, the earliest on a tie. */
export type YearRecapBusiestMonth = { month: string; sends: number };

export type YearRecapPage =
  /** The title: the year, sends and days, and the twelve months as a strip, months climbed lit. */
  | {
      kind: 'yearSends';
      year: number;
      soFar: boolean;
      sends: number;
      climbingDays: number;
      months: YearRecapMonthBar[];
    }
  /** Consistency: the year as a calendar, days, sessions and the weeks with a climb. */
  | {
      kind: 'yearDays';
      year: number;
      soFar: boolean;
      climbingDays: number;
      sessions: number;
      /** Weeks with any tick. */
      activeWeeks: number;
      /** The year's weeks so far: all of them once the year is over. */
      totalWeeks: number;
      days: YearRecapDays;
    }
  /** Volume: twelve bars of sends, the busiest month and day. */
  | {
      kind: 'yearMonths';
      year: number;
      months: YearRecapMonthBar[];
      busiestMonth: YearRecapBusiestMonth | null;
      busiestDay: RecapBusiestDay | null;
    }
  /**
   * The board the year was mostly on, for a year read on every board: its sends, days and angle,
   * and every other board, which the view draws as a ring (`buildYearBoardRing`). `sends` is the
   * year's, which the boards add up to.
   */
  | { kind: 'yearTopBoard'; year: number; sends: number; board: YearRecapTopBoard }
  /**
   * Sends per board type, only for a year on more than one, and only when there is no top-board
   * page: an answer from a server before `topBoard` existed.
   */
  | { kind: 'yearBoards'; year: number; boards: YearRecapBoard[] }
  /** Up to three climbs, each its own board render. */
  | { kind: 'yearTopClimbs'; year: number; climbs: ProfileTopSend[] }
  /** Where the sends sit: the pyramid, the flashes and the hardest send as a plain fact. */
  | { kind: 'yearGrades'; year: number; rows: GradePyramidRow[]; flashes: number; hardest: ProfileGradeRef | null }
  /** The benchmarks first sent in the year: the month story's page, read over the year. */
  | RecapBenchmarksPage
  /**
   * The closing page: the numbers the share card draws. Not shareable when the
   * recap is narrowed to one layout: the card reads one board type, never a layout.
   */
  | {
      kind: 'yearShare';
      year: number;
      soFar: boolean;
      sends: number;
      climbingDays: number;
      sessions: number;
      flashes: number;
      hardest: ProfileGradeRef | null;
      months: YearRecapMonthBar[];
      boardType: string | null;
      layoutId: number | null;
      shareable: boolean;
    };

export type YearRecapPageKind = YearRecapPage['kind'];

/**
 * Whether `year` reads as "2026 so far": the current year before December. From
 * 1 December the year is labelled as itself, with its last weeks still to come.
 * A finished year never reads "so far".
 */
export function isYearRecapSoFar(year: number, today: string): boolean {
  return yearOf(today) === year && today.slice(5, 7) !== '12';
}

/** Twelve months with the ones that start after `today` marked upcoming. */
export function yearRecapMonthBars(months: readonly YearRecapMonth[], today: string): YearRecapMonthBar[] {
  return months.map((entry) => ({ ...entry, upcoming: `${entry.month}-01` > today }));
}

/** The most weeks a year recap counts: "48 of 52", never "of 53". */
export const YEAR_RECAP_WEEKS = 52;

/**
 * The year's ISO weeks (Monday to Sunday, the weeks the Profile uses), each
 * clipped to the year so every day of it is in exactly one week. `total` counts
 * the weeks that have started by `today`, `active` the weeks with any climbed
 * date. A year reads as 52 weeks: the clipped weeks at its two ends make 53 or
 * 54, so `total` stops at YEAR_RECAP_WEEKS and `active` never passes `total`.
 */
export function yearRecapWeeks(
  year: number,
  climbedDates: readonly string[],
  today: string,
): { active: number; total: number } {
  const yearKey = String(year).padStart(4, '0');
  const first = `${yearKey}-01-01`;
  const last = `${yearKey}-12-31`;
  const activeWeekStarts = new Set(climbedDates.map((date) => isoWeekStartOf(date)));
  let active = 0;
  let total = 0;
  for (let weekStart = isoWeekStartOf(first); weekStart <= last; weekStart = addDays(weekStart, 7)) {
    const climbed = activeWeekStarts.has(weekStart);
    const started = (weekStart < first ? first : weekStart) <= today;
    active += climbed ? 1 : 0;
    // A week with a climb has started, whatever a device clock says.
    total += started || climbed ? 1 : 0;
  }
  const shown = Math.min(total, YEAR_RECAP_WEEKS);
  return { active: Math.min(active, shown), total: shown };
}

function busiestMonthOf(months: readonly YearRecapMonth[]): YearRecapBusiestMonth | null {
  let busiest: YearRecapBusiestMonth | null = null;
  for (const { month, sends } of months) {
    if (sends > 0 && (busiest === null || sends > busiest.sends)) {
      busiest = { month, sends };
    }
  }
  return busiest;
}

type YearRecapPagesScope = Pick<ResolvedProfileScope, 'boardType' | 'layoutId'>;

/**
 * The top-board page for a year read on every board, when its top board is one this build can
 * name. A year narrowed to a board type or layout has none: the scope already names the board.
 */
function topBoardPageOf(recap: ProfileYearRecap, scope: YearRecapPagesScope): YearRecapPage | null {
  const board = recap.topBoard;
  if (scope.boardType !== null || !board || !(SUPPORTED_BOARDS as readonly string[]).includes(board.boardType)) {
    return null;
  }
  return { kind: 'yearTopBoard', year: recap.year, sends: recap.totals.sends, board };
}

/**
 * Title, top board, days, months, boards, top climbs, grades, benchmarks, share. A page with
 * nothing to show is dropped: the top board for a year narrowed to one board, boards for a year on
 * one board type or with a top-board page, top climbs and grades when every send is ungraded,
 * benchmarks without one first sent in the year (`benchmarks` is the year's `profileBenchmarks`
 * answer, null when it never came). No ready recap, no pages. `today` is the viewer's local date
 * (`YYYY-MM-DD`).
 */
export function buildYearRecapPages(
  result: ProfileYearRecapResult | null,
  scope: YearRecapPagesScope,
  today: string,
  benchmarks: RecapBenchmarksInput | null = null,
): YearRecapPage[] {
  if (result?.status !== 'ready') {
    return [];
  }
  return pagesOf(result.recap, scope, today, benchmarks);
}

function pagesOf(
  recap: ProfileYearRecap,
  scope: YearRecapPagesScope,
  today: string,
  benchmarks: RecapBenchmarksInput | null,
): YearRecapPage[] {
  const { year, totals } = recap;
  const soFar = isYearRecapSoFar(year, today);
  const months = yearRecapMonthBars(recap.months, today);
  const weeks = yearRecapWeeks(year, recap.climbedDates, today);
  const topBoardPage = topBoardPageOf(recap, scope);
  const pages: YearRecapPage[] = [
    { kind: 'yearSends', year, soFar, sends: totals.sends, climbingDays: totals.climbingDays, months },
    ...(topBoardPage ? [topBoardPage] : []),
    {
      kind: 'yearDays',
      year,
      soFar,
      climbingDays: totals.climbingDays,
      sessions: totals.sessions,
      activeWeeks: weeks.active,
      totalWeeks: weeks.total,
      days: { year, climbedDates: [...recap.climbedDates], today: yearOf(today) === year ? today : null },
    },
    { kind: 'yearMonths', year, months, busiestMonth: busiestMonthOf(recap.months), busiestDay: recap.busiestDay },
  ];
  if (!topBoardPage && recap.boards.length > 1) {
    pages.push({ kind: 'yearBoards', year, boards: recap.boards });
  }
  if (recap.topSends.length > 0) {
    pages.push({ kind: 'yearTopClimbs', year, climbs: recap.topSends });
  }
  if (recap.grades.length > 0) {
    pages.push({ kind: 'yearGrades', year, rows: recap.grades, flashes: totals.flashes, hardest: totals.hardest });
  }
  const benchmarksPage = buildRecapBenchmarks(benchmarks, { kind: 'year', year });
  if (benchmarksPage) {
    pages.push({ kind: 'benchmarks', ...benchmarksPage });
  }
  pages.push({
    kind: 'yearShare',
    year,
    soFar,
    sends: totals.sends,
    climbingDays: totals.climbingDays,
    sessions: totals.sessions,
    flashes: totals.flashes,
    hardest: totals.hardest,
    months,
    boardType: scope.boardType,
    layoutId: scope.layoutId,
    shareable: scope.layoutId === null,
  });
  return pages;
}
