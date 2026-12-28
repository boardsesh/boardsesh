import * as Notifications from 'expo-notifications';

/** The type of the message on this phone, never of a push. A tap only opens the app (`handlers.ts`). */
export const SCAN_DONE_NOTICE = 'video_scan_done';

export type ScanNoticeWords = { title: string; body?: string };

/**
 * Tells a climber who is in another app, or has the phone locked, that the iPhone has checked their videos. Only with
 * notifications already on: this never asks for them. Counts only: never a climb, a video or a time.
 */
export async function showScanDoneNotice(words: ScanNoticeWords): Promise<void> {
  try {
    const { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') {
      return;
    }
    await Notifications.scheduleNotificationAsync({
      content: { ...words, data: { type: SCAN_DONE_NOTICE } },
      trigger: null,
    });
  } catch {
    // Saying it is a courtesy. The list has it either way.
  }
}
