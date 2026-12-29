import { useEffect, useRef } from 'react';
import { AccessibilityInfo } from 'react-native';
import { taskAnnouncementKey, type TaskRecord } from '@boardsesh/long-tasks';
import { useTaskWords } from './task-words';

/** Speaks a task's new state or next quarter, and nothing on a plain tick. */
export function useTaskAnnouncements(record: TaskRecord | undefined) {
  const words = useTaskWords();
  const heard = useRef<{ id: string; key: string } | null>(null);
  useEffect(() => {
    if (!record) {
      return;
    }
    const next = { id: record.id, key: taskAnnouncementKey(record) };
    const before = heard.current;
    heard.current = next;
    // One that just appeared, or that a list reused for another task, says nothing.
    if (before && before.id === next.id && before.key !== next.key) {
      AccessibilityInfo.announceForAccessibility(`${words.title(record)}. ${words.status(record)}`);
    }
  }, [record, words]);
}
