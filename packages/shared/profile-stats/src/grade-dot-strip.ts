// The grade chart for a short logbook: under GRADE_DOT_STRIP_SEND_LIMIT sends a
// stacked bar chart is mostly empty axis, so Progress and the Profile's Grades
// card draw one dot per send instead. Progress builds it from the same
// `RawStackedBars` the bar chart reads, so the two never disagree on what a send
// is (a distinct climb per grade, the page-wide rule) or on which sends the
// current filter keeps; the Profile from its pyramid rows, which count the same way.

import type { RawStackedBars } from './types';

/** At this many sends and above, the regular grade chart draws unchanged. */
export const GRADE_DOT_STRIP_SEND_LIMIT = 12;

export type RawGradeDotColumn = {
  /** Grade label, the same key the bar chart uses (e.g. "V3", "6A+"). */
  grade: string;
  /** Sends at this grade, every board and layout merged. */
  count: number;
};

export type RawGradeDotStrip = {
  /** Easiest grade first, the bar chart's order. Grades with no sends are left out. */
  columns: RawGradeDotColumn[];
  totalSends: number;
  /** The rightmost column's grade. */
  hardestGrade: string;
};

/**
 * The strip for grade columns already counted, easiest first. Grades with no
 * sends are left out. `null` when there is nothing to draw or when the climber
 * has enough sends for the regular chart.
 */
export function gradeDotStripOf(columns: readonly RawGradeDotColumn[]): RawGradeDotStrip | null {
  const kept = columns.filter((column) => column.count > 0);
  const totalSends = kept.reduce((sum, column) => sum + column.count, 0);
  const hardest = kept.at(-1);
  if (!hardest || totalSends >= GRADE_DOT_STRIP_SEND_LIMIT) {
    return null;
  }
  return { columns: kept, totalSends, hardestGrade: hardest.grade };
}

/**
 * One column per grade with at least one send, layouts merged, in the bar
 * chart's grade order. `null` when there is nothing to draw or when the climber
 * has enough sends for the regular chart.
 */
export function buildGradeDotStrip(stackedBars: RawStackedBars | null): RawGradeDotStrip | null {
  if (!stackedBars) {
    return null;
  }
  return gradeDotStripOf(
    stackedBars.bars.map((bar) => ({
      grade: bar.label,
      count: bar.segments.reduce((sum, segment) => sum + segment.value, 0),
    })),
  );
}
