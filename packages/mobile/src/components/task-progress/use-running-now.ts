import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useTask, useTaskSummary } from '../../lib/long-tasks/hooks';
import { useLeadTaskId } from '../../lib/long-tasks/task-surfaces';
import { describeRunningNow, type RunningNow } from './running-now';
import { useTaskWords } from './task-words';

/** Null with no tasks: both rows hide. */
export function useRunningNow(): RunningNow | null {
  const summary = useTaskSummary();
  const lead = useTask(useLeadTaskId());
  const words = useTaskWords();
  const { t } = useTranslation('common');
  return useMemo(() => describeRunningNow(summary, lead, words, t), [summary, lead, words, t]);
}
