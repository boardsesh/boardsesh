import { useEffect } from 'react';
import { AppState } from 'react-native';
import { hapticSuccess } from '../haptics';
import { isLongTasksOn } from './long-tasks-flag';
import { longTasks, type LongTasks } from './registry';

/**
 * One success tap each time work the climber asked for finishes while the app is
 * in front of them. A task first seen already done says nothing, and so does one
 * whose engine taps for itself (`ownsSuccessTap`).
 *
 * It listens to each task, not the summary: the summary tells four times a
 * second, and a task can finish and be removed inside that.
 */
export function watchTaskCompletions(tasks: LongTasks, isInFront: () => boolean, tap: () => void): () => void {
  const unfinished = new Set<string>();
  const watched = new Map<string, () => void>();
  const look = (id: string) => {
    const record = tasks.get(id);
    if (record?.origin !== 'user' || record.ownsSuccessTap) {
      unfinished.delete(id);
      return;
    }
    if (record.state.is !== 'done') {
      unfinished.add(id);
    } else if (unfinished.delete(id) && isInFront()) {
      tap();
    }
  };
  const follow = () => {
    const ids = new Set(tasks.ids());
    for (const [id, leave] of watched) {
      if (!ids.has(id)) {
        leave();
        watched.delete(id);
        unfinished.delete(id);
      }
    }
    for (const id of ids) {
      if (!watched.has(id)) {
        watched.set(
          id,
          tasks.subscribeTask(id, () => look(id)),
        );
        look(id);
      }
    }
  };
  follow();
  const leaveIds = tasks.subscribeIds(follow);
  return () => {
    leaveIds();
    watched.forEach((leave) => leave());
    watched.clear();
  };
}

export function useTaskCompletionHaptic(): void {
  useEffect(() => {
    if (!isLongTasksOn()) {
      return;
    }
    return watchTaskCompletions(longTasks, () => AppState.currentState === 'active', hapticSuccess);
  }, []);
}
