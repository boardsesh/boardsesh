// What a tap on this phone's own message about a task that ended leads to. The message carries the task's id and its
// screen, because the task itself may be gone by then: the app can have started again.

import type { Notification } from 'expo-notifications';

/** The type of the message on this phone, never of a push. */
export const ENDED_TASK_NOTICE = 'long_task_ended';

export type EndedTaskTap = { taskId: string; home: { path: string; params?: Record<string, string> } | null };

const isObject = (candidate: unknown): candidate is Record<string, unknown> =>
  typeof candidate === 'object' && candidate !== null && !Array.isArray(candidate);

function homeOf(stored: unknown): EndedTaskTap['home'] {
  if (!isObject(stored) || typeof stored.path !== 'string' || !/^\/(?!\/)/.test(stored.path)) {
    return null;
  }
  const { path, params } = stored;
  if (params === undefined) {
    return { path };
  }
  return isObject(params) && Object.values(params).every((param) => typeof param === 'string')
    ? { path, params: params as Record<string, string> }
    : { path };
}

/** Null for any other message. */
export function endedTaskTapOf(notification: Notification): EndedTaskTap | null {
  const payload = notification.request.content.data;
  if (payload?.type !== ENDED_TASK_NOTICE || typeof payload.taskId !== 'string') {
    return null;
  }
  return { taskId: payload.taskId, home: homeOf(payload.home) };
}
