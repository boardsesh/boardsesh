import type { ProfileGradeRef } from './facts';
import type { GradePyramidRow } from './grade-pyramid';
import type { ProfileMonthEntry } from './month-series';
import type { ProfileRecap, RecapKind } from './recap';
import { buildRecapWeeks, busiestRecapDay, type RecapBusiestDay, type RecapWeek } from './recap-weeks';
import type { ResolvedProfileScope } from './scope';
import type { ProfileTopSend } from './top-sends';

// The monthly recap as story pages, for the in-app player. Every page reads one
// recap, so the pages can never disagree with each other. Volume and
// consistency lead; the grade is one page, a fact about where the sends sit,
// never progress. There is no page of one tile per send.

export type RecapPage =
  /** The title: the month (or "so far"), sends and climbing days. */
  | { kind: 'sends'; month: string; recapKind: RecapKind; sends: number; climbingDays: number }
  /** Consistency, full recaps only: the month's calendar with the days climbed. */
  | { kind: 'sessions'; month: string; sessions: number; climbingDays: number; climbedDates: string[] }
  /** Volume, full recaps only: the month's weeks as bars and its busiest day. */
  | { kind: 'weeks'; month: string; weeks: RecapWeek[]; busiestDay: RecapBusiestDay | null }
  | { kind: 'topClimb'; recapKind: RecapKind; climb: ProfileTopSend }
  /** Where the sends sit: the pyramid, the flashes and the hardest send as a plain fact. */
  | { kind: 'grades'; recapKind: RecapKind; rows: GradePyramidRow[]; flashes: number; hardest: ProfileGradeRef | null }
  /**
   * The closing page: the numbers the share card draws. `shareable` only for a
   * full recap: the card is the month's, and a "so far" recap tells all time.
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

/**
 * A full recap: sends, sessions, weeks, top climb, grades, share. A "so far"
 * recap tells all time, which has no month calendar or weeks: sends, top
 * climb, grades, share. A page with nothing to show is dropped (no grades page
 * when every send is ungraded). No recap, no pages. `today` is the viewer's
 * local date (`YYYY-MM-DD`): the weeks page of a month in progress stops there.
 */
export function buildRecapPages(recap: ProfileRecap | null, summary: RecapPagesSummary, today: string): RecapPage[] {
  if (!recap || recap.totals.sends === 0) {
    return [];
  }
  const { totals, month, kind: recapKind } = recap;
  const pages: RecapPage[] = [
    { kind: 'sends', month, recapKind, sends: totals.sends, climbingDays: totals.climbingDays },
  ];
  if (recapKind === 'full') {
    pages.push(
      {
        kind: 'sessions',
        month,
        sessions: totals.sessions,
        climbingDays: totals.climbingDays,
        climbedDates: climbedDatesOf(recap, summary),
      },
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
    boardType: summary.scope.boardType,
    layoutId: summary.scope.layoutId,
    shareable: recapKind === 'full',
  });
  return pages;
}
