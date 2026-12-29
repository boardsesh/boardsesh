import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { settingsAttentionRow } from '@boardsesh/long-tasks';
import { useTaskIds, useTaskSummary } from '../../lib/long-tasks/hooks';
import { describeSettingsRow, type RunningNow } from './running-now';
import { useRunningNow } from './use-running-now';

/** Null with no task at all. */
export function useSettingsActivity(): Pick<RunningNow, 'label' | 'count'> | null {
  const summary = useTaskSummary();
  const taskCount = useTaskIds().length;
  const running = useRunningNow(settingsAttentionRow);
  const { t } = useTranslation('common');
  return useMemo(() => describeSettingsRow(summary, taskCount, running, t), [summary, taskCount, running, t]);
}
