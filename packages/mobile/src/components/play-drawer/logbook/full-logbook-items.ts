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

function dayItem(day: TimelineDay<LogbookEntry>): FullLogbookItem {
  return { kind: 'day', key: `day:${day.dayKey}`, day };
}

/** With one log at each angle, a line per angle would only repeat the rows above it. */
function anglesAddUp(angles: readonly LedgerAngleSection<LogbookEntry>[]): boolean {
  return angles.length > 1 && angles.some(({ days }) => days.length > 1 || days.some((day) => day.entries.length > 1));
}

/**
 * The climb's days, newest first, then how each angle went when there is more
 * than one and it says something the days do not. No caps here; the list only mounts what is on screen. A run is keyed
 * by its newest day, so a day beside it opening or closing does not remount it.
 *
 * Until the whole history is here nothing folds and no angle is summed up: a run
 * is named by its day numbers, and both would change when the rest lands.
 */
export function buildFullLogbookItems(
  timeline: ClimbTimeline<LogbookEntry>,
  openedDays: ReadonlySet<string>,
  angles: readonly LedgerAngleSection<LogbookEntry>[],
  complete: boolean,
): FullLogbookItem[] {
  if (!complete) {
    return timeline.days.map(dayItem);
  }
  const items: FullLogbookItem[] = foldTimeline(timeline, openedDays).map((row) =>
    row.kind === 'day' ? dayItem(row.day) : { kind: 'run', key: `run:${row.dayKeys[0]}`, run: row },
  );
  if (anglesAddUp(angles)) {
    items.push({ kind: 'anglesHeading', key: 'angles' });
    for (const section of angles) {
      items.push({ kind: 'angle', key: `angle:${section.angle}`, section });
    }
  }
  return items;
}

/** The days that stand open: those the climber opened, and those with a video, which a folded day would hide. */
export function withVideoDays(
  days: readonly TimelineDay<LogbookEntry>[],
  openedDays: ReadonlySet<string>,
  hasVideo: (entry: LogbookEntry) => boolean,
): ReadonlySet<string> {
  const withVideo = days.filter(({ entries }) => entries.some(hasVideo)).map(({ dayKey }) => dayKey);
  return withVideo.length > 0 ? new Set([...openedDays, ...withVideo]) : openedDays;
}
