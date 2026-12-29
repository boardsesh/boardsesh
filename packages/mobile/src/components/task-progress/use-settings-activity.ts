import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { settingsAttentionRow } from '@boardsesh/long-tasks';
import { useTaskIds, useTaskSummary } from '../../lib/long-tasks/hooks';
import { isLongTasksOn } from '../../lib/long-tasks/long-tasks-flag';
import { describeSettingsRow, type RunningNow } from './running-now';
import { useRunningNow } from './use-running-now';

/** Null with no task at all, and with the flag off: the adapters fill the registry then too, but nothing shows it. */
export function useSettingsActivity(): Pick<RunningNow, 'label' | 'count'> | null {
  const summary = useTaskSummary();
  const taskCount = useTaskIds().length;
  const running = useRunningNow(settingsAttentionRow);
  const { t } = useTranslation('common');
  const row = useMemo(() => describeSettingsRow(summary, taskCount, running, t), [summary, taskCount, running, t]);
  return isLongTasksOn() ? row : null;
}
