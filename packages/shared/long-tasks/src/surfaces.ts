// What the places outside one task show: the Home tab's ring, the "Running now" row and the activity sheet's list.
import type { TaskSection } from './sections';
import type { TaskSummary } from './summary';

export type RingStep = 0 | 25 | 50 | 75 | 100;

export type HomeTabIndicator =
  | { readonly kind: 'none' }
  /** Null while nothing at work can say how far it is. */
  | { readonly kind: 'ring'; readonly step: RingStep | null }
  | { readonly kind: 'attention' };

const NONE: HomeTabIndicator = { kind: 'none' };
const ATTENTION: HomeTabIndicator = { kind: 'attention' };

/** The quarter at or below a percent: the ring never claims more than is done. */
export function ringStep(percent: number): RingStep {
  const quarter = Math.floor(Math.min(100, Math.max(0, percent)) / 25) * 25;
  return quarter as RingStep;
}

/** Something that needs a look wins over progress. Finished tasks alone draw nothing. */
export function homeTabIndicator(summary: TaskSummary): HomeTabIndicator {
  if (summary.needsLookCount > 0) {
    return ATTENTION;
  }
  if (summary.runningCount + summary.waitingCount === 0) {
    return NONE;
  }
  return { kind: 'ring', step: summary.percent === null ? null : ringStep(summary.percent) };
}

export type HomeRow =
  | { readonly kind: 'hidden' }
  /** `others` are the other tasks at work; `needsLook` those that wait for the climber. */
  | { readonly kind: 'active'; readonly others: number; readonly needsLook: number; readonly isRunning: boolean }
  | { readonly kind: 'needs-look'; readonly count: number }
  | { readonly kind: 'finished' };

/** The Home and Settings row. Hidden only with no task at all. */
export function homeRow(summary: TaskSummary): HomeRow {
  const atWork = summary.runningCount + summary.waitingCount;
  if (atWork > 0) {
    return {
      kind: 'active',
      others: atWork - 1,
      needsLook: summary.needsLookCount,
      isRunning: summary.runningCount > 0,
    };
  }
  if (summary.needsLookCount > 0) {
    return { kind: 'needs-look', count: summary.needsLookCount };
  }
  return summary.worst === null ? { kind: 'hidden' } : { kind: 'finished' };
}

export type TaskListItem =
  | { readonly type: 'header'; readonly key: string; readonly section: TaskSection }
  | {
      readonly type: 'task';
      readonly key: string;
      readonly id: string;
      readonly section: TaskSection;
      readonly isFirst: boolean;
      readonly isLast: boolean;
    };

const SECTIONS: readonly TaskSection[] = ['running', 'waiting', 'needs-look', 'finished'];

/** A flat list for a virtualised sheet: each section's header, then its tasks in the order given. */
export function taskListItems(
  ids: readonly string[],
  sectionOfId: (id: string) => TaskSection | undefined,
): readonly TaskListItem[] {
  return SECTIONS.flatMap((section) => {
    const inSection = ids.filter((id) => sectionOfId(id) === section);
    if (inSection.length === 0) {
      return [];
    }
    const rows = inSection.map((id, index): TaskListItem => ({
      type: 'task',
      key: id,
      id,
      section,
      isFirst: index === 0,
      isLast: index === inSection.length - 1,
    }));
    return [{ type: 'header' as const, key: `section:${section}`, section }, ...rows];
  });
}
