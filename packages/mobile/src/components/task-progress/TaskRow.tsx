import { memo, useEffect, useMemo, useRef } from 'react';
import { AccessibilityInfo } from 'react-native';
import { useTranslation } from 'react-i18next';
import { taskAnnouncementKey, type TaskRecord } from '@boardsesh/long-tasks';
import { useTask, useTaskActions } from '../../lib/long-tasks/hooks';
import { taskOpenTarget } from '../../lib/long-tasks/task-surfaces';
import { useConfirm } from '../../providers/dialog-provider';
import { TaskRowView } from './TaskRowView';
import { useTaskWords } from './task-words';

export type TaskRowProps = {
  id: string;
  /** Stable between renders: it is handed what opens the task's screen. */
  onOpen?: (open: () => void) => void;
};

/** Speaks a row's new state or next quarter, and nothing on a plain tick. */
function useTaskAnnouncements(record: TaskRecord | undefined) {
  const words = useTaskWords();
  const heard = useRef<{ id: string; key: string } | null>(null);
  useEffect(() => {
    if (!record) {
      return;
    }
    const next = { id: record.id, key: taskAnnouncementKey(record) };
    const before = heard.current;
    heard.current = next;
    // A row that just appeared, or that a list reused for another task, says nothing.
    if (before && before.id === next.id && before.key !== next.key) {
      AccessibilityInfo.announceForAccessibility(`${words.title(record)}. ${words.status(record)}`);
    }
  }, [record, words]);
}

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
