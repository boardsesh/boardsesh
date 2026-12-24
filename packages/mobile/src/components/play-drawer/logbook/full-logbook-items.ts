import type { LogbookEntry } from '@boardsesh/board-react';
import {
  foldTimeline,
  type ClimbTimeline,
  type LedgerAngleSection,
  type TimelineDay,
  type TimelineRow,
} from '@boardsesh/profile-stats';

export type TimelineRun = Extract<TimelineRow<LogbookEntry>, { kind: 'run' }>;

/** One row of the full logbook: a day, a stretch of folded days, or a line of the per-angle recap. */
export type FullLogbookItem =
  | { kind: 'day'; key: string; day: TimelineDay<LogbookEntry> }
  | { kind: 'run'; key: string; run: TimelineRun }
  | { kind: 'anglesHeading'; key: string }
  | { kind: 'angle'; key: string; section: LedgerAngleSection<LogbookEntry> };

/**
 * The climb's days, newest first, then how each angle went when there is more
 * than one. No caps here; the list only mounts what is on screen. A run is keyed
 * by its newest day, so a day beside it opening or closing does not remount it.
 */
export function buildFullLogbookItems(
  timeline: ClimbTimeline<LogbookEntry>,
  openedDays: ReadonlySet<string>,
  angles: readonly LedgerAngleSection<LogbookEntry>[],
): FullLogbookItem[] {
  const items: FullLogbookItem[] = foldTimeline(timeline, openedDays).map((row) =>
    row.kind === 'day'
      ? { kind: 'day', key: `day:${row.day.dayKey}`, day: row.day }
      : { kind: 'run', key: `run:${row.dayKeys[0]}`, run: row },
  );
  if (angles.length > 1) {
    items.push({ kind: 'anglesHeading', key: 'angles' });
    for (const section of angles) {
      items.push({ kind: 'angle', key: `angle:${section.angle}`, section });
    }
  }
  return items;
}
