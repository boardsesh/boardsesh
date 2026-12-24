import type { ClimbTimeline } from './climb-timeline';

/** One day's marks: a dot per try, with a tick in place of one of them on a day with a send. */
export type TimelineChartColumn = {
  dayKey: string;
  /** Dots under the tick, or all of them on a day without one. */
  dots: number;
  sent: boolean;
  hasNote: boolean;
  /** The day had more tries than the column can hold. */
  capped: boolean;
};

/** Days in a row at one angle, under one bracket. */
export type TimelineChartGroup = { angle: number; columns: TimelineChartColumn[] };

export type TimelineChart = {
  /** Oldest first, left to right. */
  groups: TimelineChartGroup[];
  shownDays: number;
  totalDays: number;
  /** How many of the days on show have a note. */
  notedDays: number;
};

/** Below this there is no shape to see, whether the climb or the screen is what is short of days. */
const MIN_CHART_DAYS = 3;

/**
 * The tries on each day, for the chart over the list. When the days do not all
 * fit, the newest ones are kept. Null when there are too few days for a chart,
 * or room for too few.
 */
export function buildTimelineChart(
  { days }: Pick<ClimbTimeline<unknown>, 'days'>,
  { maxDays, maxMarks }: { maxDays: number; maxMarks: number },
): TimelineChart | null {
  if (Math.min(days.length, maxDays) < MIN_CHART_DAYS) {
    return null;
  }
  const shown = days.slice(0, maxDays).reverse();
  const groups: TimelineChartGroup[] = [];
  for (const { dayKey, angle, totalTries, sent, hasNote } of shown) {
    const marks = Math.min(totalTries, maxMarks);
    const column: TimelineChartColumn = {
      dayKey,
      dots: sent ? marks - 1 : marks,
      sent,
      hasNote,
      capped: totalTries > maxMarks,
    };
    const current = groups.at(-1);
    if (current?.angle === angle) {
      current.columns.push(column);
    } else {
      groups.push({ angle, columns: [column] });
    }
  }
  return {
    groups,
    shownDays: shown.length,
    totalDays: days.length,
    notedDays: shown.filter((day) => day.hasNote).length,
  };
}
