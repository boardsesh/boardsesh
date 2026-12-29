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

/** Tells a climber who is in another app, or has the phone locked, how their task ended. `shouldNotify` decides. */
export async function showEndedTaskNotice({ id, home }: TaskRecord, words: EndedTaskWords): Promise<void> {
  const { title, body, channel } = words;
  try {
    ensureDoneChannel(channel);
    await Notifications.scheduleNotificationAsync({
      content: {
        title,
        ...(body && { body }),
        data: { type: ENDED_TASK_NOTICE, taskId: id, ...(home.path && { home }) },
      },
      // The channel is Android's. Without one of that name it uses its default.
      trigger: Platform.OS === 'android' ? { channelId: DONE_CHANNEL_ID } : null,
    });
  } catch {
    // Saying it is a courtesy. The row has it either way.
  }
}
