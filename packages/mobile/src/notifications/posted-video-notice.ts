import * as Notifications from 'expo-notifications';
import type { PostedNotice } from '../lib/video-post/background-card';
import { markNoticed } from '../lib/video-post/noticed-posts';

/** The type of the message on this phone, never of a push. A tap opens Your videos (`handlers.ts`). */
export const POSTED_VIDEO_NOTICE = 'video_post_done';

/**
 * Tells a climber who is in another app, or has the phone locked, that the last video is up or that one didn't go up.
 * Only with notifications already on: this never asks for them.
 */
export async function showPostedNotice(notice: PostedNotice, words: (notice: PostedNotice) => string): Promise<void> {
  try {
    const { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') {
      return;
    }
    await Notifications.scheduleNotificationAsync({
      content: { title: words(notice), data: { type: POSTED_VIDEO_NOTICE } },
      trigger: null,
    });
    if (notice.kind === 'live') {
      // So the toast doesn't say it again once they are back.
      markNoticed(notice.ids);
    }
  } catch {
    // Saying it is a courtesy. Your videos has it either way.
  }
}
