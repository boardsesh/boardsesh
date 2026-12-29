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
 * Which notification a task that ended gets, if any. Both need the climber away and permission given. `never`
 * silences both, `failure-only` just the success: another notice says that one. A failure has no floor. A task the
 * climber stopped says nothing.
 */
export function shouldNotify({
  record,
  wasAway,
  hasPermission,
  durationMs,
}: NotifyQuestion): 'success' | 'failure' | null {
  if (!wasAway || !hasPermission || record.origin === 'automatic' || record.notifyOnDone === 'never') {
    return null;
  }
  if (record.state.is === 'failed') {
    return 'failure';
  }
  const isNews = record.notifyOnDone === 'when-away' && durationMs >= SUCCESS_NOTICE_FLOOR_MS;
  return record.state.is === 'done' && isNews ? 'success' : null;
}
