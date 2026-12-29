import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useTask, useTaskActions } from '../../lib/long-tasks/hooks';
import { taskOpenTarget } from '../../lib/long-tasks/task-surfaces';
import { useConfirm } from '../../providers/dialog-provider';
import { TaskRowView } from './TaskRowView';
import { useTaskWords } from './task-words';
import { useTaskAnnouncements } from './use-task-announcements';

export type TaskRowProps = {
  id: string;
  /** Stable between renders: it is handed what opens the task's screen. */
  onOpen?: (open: () => void) => void;
};

/** One row of the registry. It reads its own task, so a tick draws this row alone. */
export const TaskRow = memo(function TaskRow({ id, onOpen }: TaskRowProps) {
  const record = useTask(id);
  const offered = useTaskActions(id);
  const words = useTaskWords();
  const confirm = useConfirm();
  const { t } = useTranslation('common');
  const { t: tVideo } = useTranslation('video');
  useTaskAnnouncements(record);

  // Work would be lost: ask first.
  const actions = useMemo(() => {
    const { stop, clear, askBeforeClear } = offered;
    const asked = { ...offered };
    const askThen = (options: Omit<Parameters<typeof confirm>[0], 'destructive'>, run: () => void) => () => {
      void confirm({ ...options, destructive: true }).then((agreed) => {
        if (agreed) {
          run();
        }
      });
    };
    if (stop && record?.confirmStop) {
      const label = words.action(record, 'stop');
      const title = t('mobile.longTasks.confirmStop.title', { action: label });
      asked.stop = askThen(
        {
          title,
          message: t('mobile.longTasks.confirmStop.message'),
          confirmLabel: label,
          cancelLabel: t('mobile.longTasks.confirmStop.keep'),
        },
        stop,
      );
    }
    if (clear && askBeforeClear && record) {
      // The question is the engine's ("Remove 2 videos?"), so the yes says what it does.
      asked.clear = askThen(
        {
          title: words.say(askBeforeClear()),
          confirmLabel: tVideo('storage.remove'),
          cancelLabel: t('actions.cancel'),
        },
        clear,
      );
    }
    return asked;
  }, [offered, record, words, confirm, t, tVideo]);

  const open = useMemo(() => {
    const target = record ? taskOpenTarget(record, offered) : null;
    return target && onOpen ? () => onOpen(target) : undefined;
  }, [record, offered, onOpen]);

  if (!record) {
    return null;
  }
  return <TaskRowView record={record} actions={actions} onOpen={open} testID={`task-row-${id}`} />;
});
