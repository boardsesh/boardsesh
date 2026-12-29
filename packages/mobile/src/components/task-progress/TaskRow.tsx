import { memo, useEffect, useMemo, useRef } from 'react';
import { AccessibilityInfo } from 'react-native';
import { useTranslation } from 'react-i18next';
import { taskAnnouncementKey, type TaskRecord } from '@boardsesh/long-tasks';
import { useTask, useTaskActions } from '../../lib/long-tasks/hooks';
import { useConfirm } from '../../providers/dialog-provider';
import { TaskRowView } from './TaskRowView';
import { useTaskWords } from './task-words';

export type TaskRowProps = {
  id: string;
  /** Stable between renders: it is told which screen to open. */
  onOpen?: (home: TaskRecord['home']) => void;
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
  useTaskAnnouncements(record);

  // Work would be lost: ask first.
  const actions = useMemo(() => {
    const { stop } = offered;
    if (!stop || !record?.confirmStop) {
      return offered;
    }
    const label = words.action(record, 'stop');
    return {
      ...offered,
      stop: () => {
        void confirm({
          title: t('mobile.longTasks.confirmStop.title', { action: label }),
          message: t('mobile.longTasks.confirmStop.message'),
          confirmLabel: label,
          cancelLabel: t('mobile.longTasks.confirmStop.keep'),
          destructive: true,
        }).then((agreed) => {
          if (agreed) {
            stop();
          }
        });
      },
    };
  }, [offered, record, words, confirm, t]);

  const open = useMemo(() => (record && onOpen ? () => onOpen(record.home) : undefined), [record, onOpen]);

  if (!record) {
    return null;
  }
  return <TaskRowView record={record} actions={actions} onOpen={open} testID={`task-row-${id}`} />;
});
