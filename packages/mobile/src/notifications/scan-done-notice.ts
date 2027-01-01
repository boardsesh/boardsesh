import * as Notifications from 'expo-notifications';

/** The type of the message on this phone, never of a push. A tap only opens the app (`handlers.ts`). */
export const SCAN_DONE_NOTICE = 'video_scan_done';

export type ScanNoticeWords = { title: string; body?: string };

type SpokenFor = () => Promise<void> | null;
let spokenFor: SpokenFor | null = null;
/**
 * For work that has a check as one of its steps and says itself when all of it is over (`lib/long-tasks/end-notices.ts`),
 * so that nobody hears it twice. The answer settles once that is said: the system's card waits for it, or iOS could
 * suspend the app first. Null when this check is not part of anything.
 */
export function speakForScan(speaker: SpokenFor): () => void {
  spokenFor = speaker;
  return () => {
    if (spokenFor === speaker) {
      spokenFor = null;
    }
  };
}

/**
 * Tells a climber who is in another app, or has the phone locked, that their phone has checked their videos. Only with
 * notifications already on: this never asks for them. Counts only: never a climb, a video or a time.
 */
export async function showScanDoneNotice(words: ScanNoticeWords): Promise<void> {
  const said = spokenFor?.();
  if (said) {
    return said;
  }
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
