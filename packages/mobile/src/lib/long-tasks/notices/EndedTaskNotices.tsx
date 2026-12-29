import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTaskWords } from '../../../components/task-progress/task-words';
import { dismissEndedTaskNotice, maySayNotices, showEndedTaskNotice } from '../../../notifications/ended-task-notice';
import { cardKinds } from '../background/card-kinds';
import { isLongTasksOn } from '../long-tasks-flag';
import { longTasks } from '../registry';
import { createEndedNotices } from './ended-notices';
import { followNoticePermission } from './notice-permission';
import { noticeWords } from './notice-words';
import { watchEndedTasks } from './watch-ended-tasks';

/**
 * Tells a climber who is away how a task ended, for every kind without a message of its own (`notifyOnDone`). Mounted
 * once. Only in a launch with the `long-tasks` flag on, and it never asks for permission: `TellMeRow` does.
 */
export function EndedTaskNotices() {
  const { t } = useTranslation('common');
  const words = useTaskWords();
  const latest = useRef({ t, words });
  latest.current = { t, words };
  useEffect(() => {
    if (!isLongTasksOn()) {
      return;
    }
    const permission = followNoticePermission(maySayNotices, (listener) => {
      const subscription = AppState.addEventListener('change', listener);
      return () => subscription.remove();
    });
    const notices = createEndedNotices({
      show(identifier, notice) {
        const said = noticeWords(latest.current.t, latest.current.words, notice);
        if (said) {
          void showEndedTaskNotice(identifier, notice.records, said);
        }
      },
      dismiss: (identifier) => void dismissEndedTaskNotice(identifier),
      now: Date.now,
    });
    const leave = watchEndedTasks({
      tasks: longTasks,
      isAway: () => AppState.currentState === 'background',
      hasPermission: permission.isAllowed,
      isOnCard: cardKinds.has,
      say: notices.tell,
      takeBack: notices.takeBack,
    });
    return () => {
      leave();
      permission.stop();
    };
  }, []);
  return null;
}
