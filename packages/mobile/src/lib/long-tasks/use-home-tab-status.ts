import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import {
  homeTabIndicator,
  warningCount,
  tabCounts,
  type HomeTabIndicator,
  type TaskSummary,
} from '@boardsesh/long-tasks';
import { isLongTasksOn } from './long-tasks-flag';
import { longTasks } from './registry';

export type HomeTabStatus = {
  indicator: HomeTabIndicator;
  /** "Home, 2 tasks running". Undefined when the label says it all. */
  spoken?: string;
};

export const IDLE_HOME_TAB: HomeTabStatus = { indicator: { kind: 'none' } };

/** How long the full ring stays once everything at work has finished. */
const FINISHED_MS = 2000;

/** Only what the tab draws or says, so a percent inside one quarter draws nothing again. */
function snapshotOf(summary: TaskSummary): string {
  const indicator = homeTabIndicator(summary);
  const step = indicator.kind === 'ring' ? String(indicator.step) : '';
  const { running, waiting } = tabCounts(summary);
  return [indicator.kind, step, running, waiting, warningCount(summary), summary.worst === 'done' ? 'done' : ''].join(
    '|',
  );
}

const readSnapshot = () => (isLongTasksOn() ? snapshotOf(longTasks.summary()) : '');
const silent = () => () => {};

/**
 * The Home tab's ring and spoken label. `enabled` is false for the other tabs of
 * a bar that shares one item component: they hear nothing.
 */
export function useHomeTabStatus(label: string, enabled = true): HomeTabStatus {
  const { t } = useTranslation('common');
  const listening = enabled && isLongTasksOn();
  const read = listening ? readSnapshot : () => '';
  const snapshot = useSyncExternalStore(listening ? longTasks.subscribeSummary : silent, read, read);
  const [finishing, setFinishing] = useState(false);
  const [previous, setPrevious] = useState(snapshot);

  // The ring closes once, on the way from work to nothing left but finished tasks.
  if (previous !== snapshot) {
    setPrevious(snapshot);
    setFinishing(previous.startsWith('ring|') && snapshot.startsWith('none|') && snapshot.endsWith('|done'));
  }
  useEffect(() => {
    if (!finishing) {
      return;
    }
    const timer = setTimeout(() => setFinishing(false), FINISHED_MS);
    return () => clearTimeout(timer);
  }, [finishing]);

  return useMemo(() => {
    if (finishing) {
      return { indicator: { kind: 'ring', step: 100 } };
    }
    if (snapshot === '') {
      return IDLE_HOME_TAB;
    }
    const [kind, step, running, waiting, needsLook] = snapshot.split('|');
    if (kind === 'attention') {
      return {
        indicator: { kind },
        spoken: t('mobile.longTasks.tab.needsLook', { label, count: Number(needsLook) }),
      };
    }
    if (kind !== 'ring') {
      return IDLE_HOME_TAB;
    }
    const indicator = {
      kind,
      step: step === 'null' ? null : (Number(step) as 0 | 25 | 50 | 75),
    } satisfies HomeTabIndicator;
    const spoken =
      Number(running) > 0
        ? t('mobile.longTasks.tab.running', { label, count: Number(running) })
        : t('mobile.longTasks.tab.waiting', { label, count: Number(waiting) });
    return { indicator, spoken };
  }, [snapshot, finishing, label, t]);
}
