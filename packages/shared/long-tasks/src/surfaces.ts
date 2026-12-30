// What the places outside one task show: the Home tab's ring, the "Running now" row and the activity sheet's list.
import type { TaskSection } from './sections';
import { summarizeTasks, type TaskSummary } from './summary';
import type { TaskRecord } from './types';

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

/**
 * What to warn about: what needs a look, less what the climber stopped themselves and less what nobody asked for.
 * `stoppedCount` has only their own, so a stopped automatic task is taken off once.
 */
export function warningCount({ needsLookCount, stoppedCount, automaticNeedsLookCount }: TaskSummary): number {
  return needsLookCount - stoppedCount - automaticNeedsLookCount;
}

/** The work the Home tab counts: what this phone is doing. A server job would hold the ring for days. */
export function tabCounts(summary: TaskSummary): { readonly running: number; readonly waiting: number } {
  return {
    running: summary.runningCount - summary.serverRunningCount,
    waiting: summary.waitingCount - summary.serverWaitingCount,
  };
}

/** Something to warn about wins over progress. Finished and stopped tasks alone draw nothing. */
export function homeTabIndicator(summary: TaskSummary): HomeTabIndicator {
  if (warningCount(summary) > 0) {
    return ATTENTION;
  }
  const { running, waiting } = tabCounts(summary);
  if (running + waiting === 0) {
    return NONE;
  }
  return { kind: 'ring', step: summary.percent === null ? null : ringStep(summary.percent) };
}

export type HomeRow =
  | { readonly kind: 'hidden' }
  /** `others` are the other tasks at work; `needsLook` those that wait for the climber. */
  | { readonly kind: 'active'; readonly others: number; readonly needsLook: number; readonly isRunning: boolean }
  | { readonly kind: 'needs-look'; readonly count: number }
  /** Nothing to warn about, but tasks the climber stopped are still there to try again or clear. */
  | { readonly kind: 'stopped'; readonly count: number }
  | { readonly kind: 'finished' };

/** Home's row. Hidden with no task the climber asked for: automatic work never nags there. */
export function homeRow(summary: TaskSummary): HomeRow {
  const atWork = summary.runningCount + summary.waitingCount;
  if (atWork > 0) {
    return {
      kind: 'active',
      others: atWork - 1,
      needsLook: warningCount(summary),
      isRunning: summary.runningCount > 0,
    };
  }
  if (warningCount(summary) > 0) {
    return { kind: 'needs-look', count: warningCount(summary) };
  }
  if (summary.stoppedCount > 0) {
    return { kind: 'stopped', count: summary.stoppedCount };
  }
  return summary.worst === null ? { kind: 'hidden' } : { kind: 'finished' };
}

/**
 * Home's row, but with nothing at work it also counts automatic work that needs a look, so a failure nobody asked for
 * isn't out of reach.
 */
export function settingsAttentionRow(summary: TaskSummary): HomeRow {
  const row = homeRow(summary);
  return row.kind === 'active' || summary.automaticNeedsLookCount === 0
    ? row
    : { kind: 'needs-look', count: warningCount(summary) + summary.automaticNeedsLookCount };
}

export type SettingsRow = HomeRow | { readonly kind: 'activity' };

/**
 * The Settings row: `settingsAttentionRow`, and a quiet way to the sheet when only automatic work is there. That is not
 * worth a row on Home, but without this one nothing would lead to it. The summary leaves automatic work out, so
 * `taskCount` counts every task there is.
 */
export function settingsRow(summary: TaskSummary, taskCount: number): SettingsRow {
  const row = settingsAttentionRow(summary);
  return row.kind === 'hidden' && taskCount > 0 ? { kind: 'activity' } : row;
}

/**
 * The task the "Running now" row names: the first in list order that the climber asked for. Never an automatic one,
 * also when it sorts before theirs by being in an earlier section.
 */
export function leadTaskId(
  ids: readonly string[],
  originOfId: (id: string) => TaskRecord['origin'] | undefined,
): string | undefined {
  return ids.find((id) => originOfId(id) === 'user');
}

/**
 * What Home's row speaks for while one task has a card of its own on Home: every other task, counted anew, because the
 * counts of the whole summary don't say whose they are. `records` in list order. The tab's ring keeps counting them all.
 */
export function tasksBesideCard(
  records: readonly TaskRecord[],
  cardTaskId: string,
): { readonly summary: TaskSummary; readonly leadId: string | undefined } {
  const others = records.filter(({ id }) => id !== cardTaskId);
  return {
    summary: summarizeTasks(others),
    leadId: others.find(({ origin }) => origin === 'user')?.id,
  };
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
