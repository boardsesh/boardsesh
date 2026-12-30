import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { homeRow, type TaskRecord, type TaskSummary } from '@boardsesh/long-tasks';
import { useTask, useTaskSummary } from '../../lib/long-tasks/hooks';
import { isLongTasksOn } from '../../lib/long-tasks/long-tasks-flag';
import { useLeadTaskId } from '../../lib/long-tasks/task-surfaces';
import { describeRunningNow, type RunningNow } from './running-now';
import { useTaskWords } from './task-words';

/**
 * Null with the flag off or with nothing to show: the row hides. The adapters fill the registry either way. Settings
 * passes `settingsAttentionRow`, which also has automatic work that needs a look.
 */
export function useRunningNow(rowOf: typeof homeRow = homeRow): RunningNow | null {
  return useRunningNowOf(useTaskSummary(), useTask(useLeadTaskId()), rowOf);
}

/** The row for these tasks, whichever they are. */
export function useRunningNowOf(
  summary: TaskSummary,
  lead: TaskRecord | undefined,
  rowOf: typeof homeRow,
): RunningNow | null {
  const words = useTaskWords();
  const { t } = useTranslation('common');
  const isOn = isLongTasksOn();
  return useMemo(
    () => (isOn ? describeRunningNow(summary, lead, words, t, rowOf) : null),
    [isOn, summary, lead, words, t, rowOf],
  );
}
