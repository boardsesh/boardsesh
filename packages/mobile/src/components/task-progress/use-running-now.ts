import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { homeRow } from '@boardsesh/long-tasks';
import { useTask, useTaskSummary } from '../../lib/long-tasks/hooks';
import { useLeadTaskId } from '../../lib/long-tasks/task-surfaces';
import { describeRunningNow, type RunningNow } from './running-now';
import { useTaskWords } from './task-words';

/**
 * Null with nothing to show: the row hides. Settings passes `settingsAttentionRow`, which also has automatic work that
 * needs a look.
 */
export function useRunningNow(rowOf: typeof homeRow = homeRow): RunningNow | null {
  const summary = useTaskSummary();
  const lead = useTask(useLeadTaskId());
  const words = useTaskWords();
  const { t } = useTranslation('common');
  return useMemo(() => describeRunningNow(summary, lead, words, t, rowOf), [summary, lead, words, t, rowOf]);
}
