import * as Notifications from 'expo-notifications';

/** The type of the message on this phone, never of a push. A tap opens My boards (`handlers.ts`). */
export const DOWNLOAD_DONE_NOTICE = 'board_download_done';

export type DownloadNoticeWords = { title: string; body?: string };

/**
 * Tells a climber who is in another app, or has the phone locked, that a board they made available offline is on the
 * phone. Only with notifications already on: this never asks for them.
 */
export async function showDownloadDoneNotice(words: DownloadNoticeWords): Promise<void> {
  try {
    const { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') {
      return;
    }
    await Notifications.scheduleNotificationAsync({
      content: { ...words, data: { type: DOWNLOAD_DONE_NOTICE } },
      trigger: null,
    });
  } catch {
    // Saying it is a courtesy. My boards has it either way.
  }
}
