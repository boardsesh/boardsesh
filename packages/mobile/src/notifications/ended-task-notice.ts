import type { TaskRecord } from '@boardsesh/long-tasks';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { DONE_CHANNEL_ID, ensureDoneChannel } from '../../modules/background-work/src/index';
import { ENDED_TASK_NOTICE } from './ended-task-tap';

export type EndedTaskWords = { title: string; body?: string; channel: string };

/** Whether this phone lets the app say something now. Never asks for it. */
export async function maySayNotices(): Promise<boolean> {
  try {
    const { status } = await Notifications.getPermissionsAsync();
    return status === 'granted';
  } catch {
    return false;
  }
}

/** Has the Activity row, which leads to every task. */
const EVERY_TASK = { path: '/settings' };

/** One task leads to its own screen. Several lead to theirs when it is the same one. */
function leadsTo(records: readonly TaskRecord[]) {
  const [first, ...others] = records;
  if (first && others.length === 0) {
    return { taskId: first.id, ...(first.home.path && { home: first.home }) };
  }
  const home = JSON.stringify(first?.home);
  return {
    home: first?.home.path && others.every((other) => JSON.stringify(other.home) === home) ? first.home : EVERY_TASK,
  };
}

/**
 * Tells a climber who is in another app, or has the phone locked, how their tasks ended. It takes the place of the
 * message with the same identifier. The phone is asked before the first wait, so a suspended app can't send it late.
 */
export async function showEndedTaskNotice(
  identifier: string,
  records: readonly TaskRecord[],
  words: EndedTaskWords,
): Promise<void> {
  const { title, body, channel } = words;
  try {
    ensureDoneChannel(channel);
    await Notifications.scheduleNotificationAsync({
      identifier,
      content: {
        title,
        ...(body && { body }),
        data: { type: ENDED_TASK_NOTICE, ...leadsTo(records) },
      },
      // The channel is Android's. Without one of that name it uses its default.
      trigger: Platform.OS === 'android' ? { channelId: DONE_CHANNEL_ID } : null,
    });
  } catch {
    // Saying it is a courtesy. The row has it either way.
  }
}

/** What it says is no longer so. */
export async function dismissEndedTaskNotice(identifier: string): Promise<void> {
  try {
    await Notifications.dismissNotificationAsync(identifier);
  } catch {
    // Gone already, or it stays until they swipe it away.
  }
}
