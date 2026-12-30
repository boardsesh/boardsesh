import type { TFunction } from 'i18next';
import {
  homeRow,
  settingsRow,
  taskLook,
  type HomeRow,
  type TaskLook,
  type TaskRecord,
  type TaskSummary,
  type WaitingReason,
} from '@boardsesh/long-tasks';
import { taskWaitingReason } from './task-state-look';
import type { TaskWords } from './task-words';
import type { TaskProgress } from './types';

/** What the Home row says, and the Settings row for the same tasks. */
export type RunningNow = {
  kind: Exclude<HomeRow['kind'], 'hidden'>;
  /** "Posting 3 videos and 2 more". */
  title: string;
  detail?: string;
  /** The Settings row: a short label and how many. */
  label: string;
  count?: number;
  look: TaskLook;
  /** What a `waiting` look waits on, for the ring's glyph. */
  waitingFor?: WaitingReason;
  progress: TaskProgress;
};

/** `lead` is the first task in list order that the climber asked for (`leadTaskId`). `rowOf` is whose row it is. */
export function describeRunningNow(
  summary: TaskSummary,
  lead: TaskRecord | undefined,
  words: TaskWords,
  t: TFunction,
  rowOf: typeof homeRow = homeRow,
): RunningNow | null {
  const row = rowOf(summary);
  switch (row.kind) {
    case 'hidden':
      return null;
    case 'finished':
      return {
        kind: row.kind,
        title: t('mobile.longTasks.row.finished'),
        label: t('mobile.longTasks.row.finished'),
        look: 'done',
        progress: 1,
      };
    case 'needs-look':
      return {
        kind: row.kind,
        title: t('mobile.longTasks.row.needsLook', { count: row.count }),
        detail: t('mobile.longTasks.row.needsLookDetail'),
        label: t('mobile.longTasks.sections.needs-look'),
        count: row.count,
        look: 'failed',
        progress: null,
      };
    case 'stopped':
      return {
        kind: row.kind,
        title: t('mobile.longTasks.row.stopped', { count: row.count }),
        label: t('mobile.longTasks.status.stopped'),
        count: row.count,
        look: 'stopped',
        progress: null,
      };
    case 'active': {
      if (!lead) {
        return null;
      }
      const title = words.title(lead);
      const second =
        row.needsLook > 0 ? t('mobile.longTasks.row.needsLook', { count: row.needsLook }) : words.capability(lead);
      return {
        kind: row.kind,
        title: row.others > 0 ? t('mobile.longTasks.row.andMore', { title, count: row.others }) : title,
        detail: `${words.status(lead)} · ${second}`,
        label: t('mobile.longTasks.row.runningNow'),
        count: row.others + 1,
        look: row.isRunning ? 'running' : taskLook(lead.state),
        waitingFor: row.isRunning ? undefined : taskWaitingReason(lead.state),
        progress: summary.percent === null ? null : summary.percent / 100,
      };
    }
  }
}

/** The Settings row. `taskCount` is every task there is, automatic ones too: those alone say only "Activity". */
export function describeSettingsRow(
  summary: TaskSummary,
  taskCount: number,
  running: RunningNow | null,
  t: TFunction,
): Pick<RunningNow, 'label' | 'count'> | null {
  return settingsRow(summary, taskCount).kind === 'activity' ? { label: t('mobile.longTasks.sheet.title') } : running;
}
