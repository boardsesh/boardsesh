import type { TaskRecord } from './types';

/** A task that took less than this is no news when it goes well. */
export const SUCCESS_NOTICE_FLOOR_MS = 30_000;

export type NotifyQuestion = {
  readonly record: TaskRecord;
  /** The app was not in front when the task ended. */
  readonly wasAway: boolean;
  readonly hasPermission: boolean;
  readonly durationMs: number;
  /** The phone still says that this task failed, so that it went well after all is news however quick it was. */
  readonly isFailureUp?: boolean;
};

/**
 * Which notification a task that ended gets, if any. Each needs the climber away and permission given. `never` silences
 * all: the server already sends a push for the work it watches. `failure-only` silences just the success: another notice
 * says that one. `needs-look` is for a task that went as far as it can without the climber. That and a failure have no
 * floor. A task the climber stopped says nothing.
 */
export function shouldNotify({
  record,
  wasAway,
  hasPermission,
  durationMs,
  isFailureUp = false,
}: NotifyQuestion): 'success' | 'needs-look' | 'failure' | null {
  if (!wasAway || !hasPermission || record.origin === 'automatic' || record.notifyOnDone === 'never') {
    return null;
  }
  if (record.state.is === 'failed') {
    return 'failure';
  }
  if (record.state.is === 'waiting' && record.state.reason === 'climber-answer') {
    return 'needs-look';
  }
  const isNews = record.notifyOnDone === 'when-away' && (isFailureUp || durationMs >= SUCCESS_NOTICE_FLOOR_MS);
  return record.state.is === 'done' && isNews ? 'success' : null;
}
