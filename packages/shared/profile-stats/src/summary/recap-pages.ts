import type { ProfileGradeRef } from './facts';
import type { GradePyramidRow } from './grade-pyramid';
import { monthOfDate } from './month-bucket';
import type { ProfileMonthEntry } from './month-series';
import type { ProfileRecap, RecapKind } from './recap';
import { buildRecapWeeks, busiestRecapDay, type RecapBusiestDay, type RecapWeek } from './recap-weeks';
import type { ResolvedProfileScope } from './scope';
import type { ProfileTopSend } from './top-sends';

// The monthly recap as story pages, for the in-app player. Every page reads one
// recap, so the pages can never disagree with each other. Volume and
// consistency lead; the grade is one page, a fact about where the sends sit,
// never progress. There is no page of one tile per send.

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
  /**
   * The title: the month (or "so far"), sends and climbing days. `days` draws the month as a
   * strip of days under the count; null for a "so far" recap, which tells all time.
   */
  | {
      kind: 'sends';
      month: string;
      recapKind: RecapKind;
      sends: number;
      climbingDays: number;
      days: RecapMonthDays | null;
    }
  /** Consistency, full recaps only: the month's calendar with the days climbed. */
  | { kind: 'sessions'; month: string; sessions: number; climbingDays: number; days: RecapMonthDays }
  /** Volume, full recaps only: the month's weeks as bars and its busiest day. */
  | { kind: 'weeks'; month: string; weeks: RecapWeek[]; busiestDay: RecapBusiestDay | null }
  | { kind: 'topClimb'; recapKind: RecapKind; climb: ProfileTopSend }
  /** Where the sends sit: the pyramid, the flashes and the hardest send as a plain fact. */
  | { kind: 'grades'; recapKind: RecapKind; rows: GradePyramidRow[]; flashes: number; hardest: ProfileGradeRef | null }
  /**
   * The closing page: the numbers the share card draws. `shareable` only for a
   * full recap: the card is the month's, and a "so far" recap tells all time.
   * The card filters by board type only, so a recap narrowed to one layout is
   * not shareable either.
   */
  | {
      kind: 'share';
      month: string;
      recapKind: RecapKind;
      sends: number;
      climbingDays: number;
      sessions: number;
      flashes: number;
      hardest: ProfileGradeRef | null;
      /** The month's calendar for the closing card, as the share image draws it; null for "so far". */
      days: RecapMonthDays | null;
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
 * A full recap: sends, sessions, weeks, top climb, grades, share. A "so far"
 * recap tells all time, which has no month calendar or weeks: sends, top
 * climb, grades, share. A page with nothing to show is dropped (no grades page
 * when every send is ungraded). No recap, no pages. `today` is the viewer's
 * local date (`YYYY-MM-DD`): in a month still running, the weeks and days after
 * it are drawn as still to come.
 */
export function buildRecapPages(recap: ProfileRecap | null, summary: RecapPagesSummary, today: string): RecapPage[] {
  if (!recap || recap.totals.sends === 0) {
    return [];
  }
  const { totals, month, kind: recapKind } = recap;
  const days = recapKind === 'full' ? monthDaysOf(recap, summary, today) : null;
  const pages: RecapPage[] = [
    { kind: 'sends', month, recapKind, sends: totals.sends, climbingDays: totals.climbingDays, days },
  ];
  if (days) {
    pages.push(
      { kind: 'sessions', month, sessions: totals.sessions, climbingDays: totals.climbingDays, days },
      {
        kind: 'weeks',
        month,
        weeks: buildRecapWeeks(month, recap.sessions, today),
        busiestDay: busiestRecapDay(recap.sessions),
      },
    );
  }
  if (recap.topSend) {
    pages.push({ kind: 'topClimb', recapKind, climb: recap.topSend });
  }
  if (recap.grades.length > 0) {
    pages.push({ kind: 'grades', recapKind, rows: recap.grades, flashes: totals.flashes, hardest: totals.hardest });
  }
  pages.push({
    kind: 'share',
    month,
    recapKind,
    sends: totals.sends,
    climbingDays: totals.climbingDays,
    sessions: totals.sessions,
    flashes: totals.flashes,
    hardest: totals.hardest,
    days,
    boardType: summary.scope.boardType,
    layoutId: summary.scope.layoutId,
    // The share card reads one board type, never a layout: a layout's numbers would not match it.
    shareable: recapKind === 'full' && summary.scope.layoutId === null,
  });
  return pages;
}
