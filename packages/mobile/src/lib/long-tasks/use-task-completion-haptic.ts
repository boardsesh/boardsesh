import { useEffect } from 'react';
import { AppState } from 'react-native';
import { hapticSuccess } from '../haptics';
import { isLongTasksOn } from './long-tasks-flag';
import { longTasks, type LongTasks } from './registry';

/**
 * One success tap each time work the climber asked for finishes while the app is
 * in front of them. A task first seen already done says nothing.
 */
export function watchTaskCompletions(tasks: LongTasks, isInFront: () => boolean, tap: () => void): () => void {
  let unfinished = new Set<string>();
  const look = () => {
    const next = new Set<string>();
    let finished = false;
    for (const id of tasks.ids()) {
      const record = tasks.get(id);
      if (record?.origin !== 'user') {
        continue;
      }
      if (record.state.is !== 'done') {
        next.add(id);
      } else if (unfinished.has(id)) {
        finished = true;
      }
    }
    unfinished = next;
    if (finished && isInFront()) {
      tap();
    }
  };
  look();
  return tasks.subscribeSummary(look);
}

export function useTaskCompletionHaptic(): void {
  useEffect(() => {
    if (!isLongTasksOn()) {
      return;
    }
    return watchTaskCompletions(longTasks, () => AppState.currentState === 'active', hapticSuccess);
  }, []);
}
