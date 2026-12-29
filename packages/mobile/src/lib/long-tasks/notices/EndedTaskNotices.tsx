import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { taskActionObject, type TaskRecord } from '@boardsesh/long-tasks';
import { useTaskWords, type TaskWords } from '../../../components/task-progress/task-words';
import { maySayNotices, showEndedTaskNotice, type EndedTaskWords } from '../../../notifications/ended-task-notice';
import { isLongTasksOn } from '../long-tasks-flag';
import { longTasks } from '../registry';
import { watchEndedTasks } from './watch-ended-tasks';

/** What ended, and under it the row's own result or reason. */
function noticeWords(
  t: TFunction<'common'>,
  words: TaskWords,
  { kind, state }: TaskRecord,
  how: 'success' | 'failure',
): EndedTaskWords {
  const object = taskActionObject(kind);
  const title =
    how === 'success' ? t(`mobile.longTasks.notice.done.${object}`) : t(`mobile.longTasks.notice.failed.${object}`);
  const channel = t('mobile.longTasks.notice.channel');
  if (state.is === 'failed') {
    return { title, body: words.say(state.reason), channel };
  }
  return { title, ...(state.is === 'done' && state.result && { body: words.say(state.result) }), channel };
}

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
    return watchEndedTasks({
      tasks: longTasks,
      isAway: () => AppState.currentState === 'background',
      hasPermission: maySayNotices,
      say: (record, how) =>
        void showEndedTaskNotice(record, noticeWords(latest.current.t, latest.current.words, record, how)),
    });
  }, []);
  return null;
}
