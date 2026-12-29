import type { TaskRecord } from './types';

/** A task that took less than this is no news when it goes well. */
export const SUCCESS_NOTICE_FLOOR_MS = 30_000;

export type NotifyQuestion = {
  readonly record: TaskRecord;
  /** The app was not in front when the task ended. */
  readonly wasAway: boolean;
  readonly hasPermission: boolean;
  readonly durationMs: number;
};

/**
 * Which notification a task that ended gets, if any. Both need the climber away and permission given. A failure has no
 * floor and doesn't ask `notifyOnDone`, which is about good news only. A task the climber stopped says nothing.
 */
export function shouldNotify({
  record,
  wasAway,
  hasPermission,
  durationMs,
}: NotifyQuestion): 'success' | 'failure' | null {
  if (!wasAway || !hasPermission || record.origin === 'automatic') {
    return null;
  }
  if (record.state.is === 'failed') {
    return 'failure';
  }
  const isWorthTelling = record.notifyOnDone === 'when-away' && durationMs >= SUCCESS_NOTICE_FLOOR_MS;
  return record.state.is === 'done' && isWorthTelling ? 'success' : null;
}
