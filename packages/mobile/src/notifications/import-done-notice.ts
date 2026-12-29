import * as Notifications from 'expo-notifications';
import { importSteps, type ImportStep } from '../components/attempts/open-review';

/** The type of the message on this phone, never of a push. A tap opens the import (`handlers.ts`). */
export const IMPORT_DONE_NOTICE = 'video_import_done';

/** Whether anything may be shown. It never asks the climber. */
export const mayShowNotices = (): Promise<boolean> =>
  Notifications.getPermissionsAsync().then(
    ({ status }) => status === 'granted',
    () => false,
  );

/** Counts only: never a climb, a video or a time. False when the phone refused it. */
export const showImportDoneNotice = (words: { title: string; body?: string }, step: ImportStep): Promise<boolean> =>
  Notifications.scheduleNotificationAsync({
    content: { ...words, data: { type: IMPORT_DONE_NOTICE, step } },
    trigger: null,
  }).then(
    () => true,
    () => false,
  );

/** Where a tap on it leads. Null for every other notification. */
export function importNoticeStep(notification: Notifications.Notification): ImportStep | null {
  const { type, step } = notification.request.content.data ?? {};
  return type === IMPORT_DONE_NOTICE ? (importSteps.find((known) => known === step) ?? 'check') : null;
}
