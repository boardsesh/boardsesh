import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useTask, useTaskSummary } from '../../lib/long-tasks/hooks';
import { isLongTasksOn } from '../../lib/long-tasks/long-tasks-flag';
import { useLeadTaskId } from '../../lib/long-tasks/task-surfaces';
import { describeRunningNow, type RunningNow } from './running-now';
import { useTaskWords } from './task-words';

/**
 * Null with the flag off, or with nothing that the climber asked for: Home's row hides. The adapters fill the registry
 * either way.
 */
export function useRunningNow(): RunningNow | null {
  const summary = useTaskSummary();
  const lead = useTask(useLeadTaskId());
  const words = useTaskWords();
  const { t } = useTranslation('common');
  const isOn = isLongTasksOn();
  return useMemo(() => (isOn ? describeRunningNow(summary, lead, words, t) : null), [isOn, summary, lead, words, t]);
}
